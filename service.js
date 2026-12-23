"use strict";

const crypto = require("node:crypto");
const emailService = require("./email");
const { rateLimit } = require("express-rate-limit");

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const statuses = ["Open", "Assigned", "In progress", "Resolved", "Closed"];
const transitions = {
  Open: ["Open", "Assigned", "Closed"],
  Assigned: ["Assigned", "Open", "In progress", "Resolved", "Closed"],
  "In progress": ["In progress", "Assigned", "Resolved", "Closed"],
  Resolved: ["Resolved", "In progress", "Closed"],
  Closed: ["Closed", "Open"]
};
const priorities = ["Normal", "High", "Urgent"];
const categories = ["Repair", "Maintenance", "Installation", "Warranty", "Other"];

const schema = [
  `CREATE TABLE IF NOT EXISTS v51_technicians (
    id INT AUTO_INCREMENT PRIMARY KEY, display_name VARCHAR(150) NOT NULL,
    email_address VARCHAR(254) NOT NULL UNIQUE, phone_number VARCHAR(40) NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_assets (
    id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, product_id INT NOT NULL,
    order_id INT NULL, serial_number VARCHAR(120) NOT NULL UNIQUE, installation_site VARCHAR(250) NOT NULL DEFAULT '',
    purchase_on DATE NOT NULL, warranty_start DATE NULL, warranty_end DATE NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES v4_customers(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (order_id) REFERENCES v4_orders(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_amc (
    id INT AUTO_INCREMENT PRIMARY KEY, asset_id INT NOT NULL, contract_reference VARCHAR(120) NOT NULL UNIQUE,
    coverage_start DATE NOT NULL, coverage_end DATE NOT NULL, coverage_note VARCHAR(1000) NOT NULL DEFAULT '',
    is_cancelled BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES v51_assets(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_tickets (
    id INT AUTO_INCREMENT PRIMARY KEY, asset_id INT NOT NULL, technician_id INT NULL,
    subject_line VARCHAR(200) NOT NULL, description_text VARCHAR(2000) NOT NULL,
    category_name VARCHAR(30) NOT NULL, priority_name VARCHAR(20) NOT NULL DEFAULT 'Normal',
    service_status VARCHAR(30) NOT NULL DEFAULT 'Open', resolved_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES v51_assets(id),
    FOREIGN KEY (technician_id) REFERENCES v51_technicians(id),
    INDEX (service_status)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_ticket_events (
    id INT AUTO_INCREMENT PRIMARY KEY, ticket_id INT NOT NULL, user_id INT NULL,
    service_status VARCHAR(30) NOT NULL, public_note VARCHAR(1000) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES v51_tickets(id),
    FOREIGN KEY (user_id) REFERENCES v3_users(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_maintenance (
    id INT AUTO_INCREMENT PRIMARY KEY, asset_id INT NOT NULL, amc_id INT NULL, technician_id INT NULL,
    scheduled_for DATE NOT NULL, task_description VARCHAR(500) NOT NULL,
    service_status VARCHAR(20) NOT NULL DEFAULT 'Scheduled', completion_note VARCHAR(1000) NOT NULL DEFAULT '',
    completed_at DATETIME NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES v51_assets(id),
    FOREIGN KEY (amc_id) REFERENCES v51_amc(id),
    FOREIGN KEY (technician_id) REFERENCES v51_technicians(id),
    INDEX (service_status,scheduled_for)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v51_notifications (
    id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, event_key VARCHAR(160) NOT NULL UNIQUE,
    source_kind VARCHAR(20) NOT NULL, source_id INT NOT NULL, due_on DATE NULL,
    subject_line VARCHAR(200) NOT NULL, message_text TEXT NOT NULL,
    queue_status VARCHAR(20) NOT NULL DEFAULT 'Queued', attempt_count INT NOT NULL DEFAULT 0,
    available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, lease_token CHAR(32) NULL,
    lease_until DATETIME NULL, error_code VARCHAR(100) NOT NULL DEFAULT '', accepted_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES v4_customers(id),
    INDEX (queue_status,available_at)
  ) ENGINE=InnoDB`
];
const backupTables = schema.map(sql => sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]);

function id(value, label = "ID", optional = false) {
  if (optional && (value === null || value === undefined || value === "")) return null;
  if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value)) ||
      !Number.isSafeInteger(Number(value)) || Number(value) > 2147483647) throw fail("Invalid " + label);
  return Number(value);
}
function clean(value, max, label, required = false) {
  const v = typeof value === "string" ? value.trim() : "";
  if ((required && !v) || v.length > max) throw fail(label + (required ? " is required" : "") + " (maximum " + max + " characters)");
  return v;
}
function date(value, label, optional = false) {
  if (optional && !value) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1000-01-01" || value > "9999-12-31") throw fail("Invalid " + label);
  const parsed = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value) throw fail("Invalid " + label);
  return value;
}
function range(start, end, label) {
  if (Boolean(start) !== Boolean(end) || (start && end < start)) throw fail("Enter a valid " + label + " start and end date");
}
function choose(value, options, label) {
  if (!options.includes(value)) throw fail("Invalid " + label);
  return value;
}
function ticketUpdate(previous, body) {
  const status = choose(body.service_status, transitions[previous.service_status] || [], "ticket status transition");
  const technician = id(body.technician_id, "technician", true);
  if (["Assigned","In progress","Resolved"].includes(status) && !technician) throw fail("Assign a technician first");
  if (status === "Open" && technician) throw fail("Choose Assigned when a technician is selected");
  const note = clean(body.public_note, 1000, "Customer-visible update", true);
  const resolved = status === "Resolved" ? (previous.resolved_at || true) :
    status === "Closed" ? previous.resolved_at : null;
  return { status, technician, note, resolved };
}
function assetDates(body) {
  const purchased = date(body.purchase_on, "purchase date");
  const start = date(body.warranty_start, "warranty start", true);
  const end = date(body.warranty_end, "warranty end", true);
  range(start,end,"warranty");
  if (start && start < purchased) throw fail("Warranty cannot start before purchase");
  return [purchased,start,end];
}
function reminderDays(value = process.env.SERVICE_REMINDER_DAYS) {
  const n = value === undefined || value === "" ? 30 : Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : 30;
}
const featureEnabled = () => process.env.SERVICE_NOTIFICATIONS_ENABLED === "true";
const pad = value => String(value).padStart(6,"0");
const ticketNumber = value => "RE-SVC-" + pad(value);

function mount(app, db, business, customerPortal, mail = emailService) {
  const query = async (sql, params = []) => (await db.execute(sql,params))[0];
  const tx = async fn => {
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const result = await fn(async (sql,p=[]) => (await c.execute(sql,p))[0]);
      await c.commit(); return result;
    } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
  };
  const staff = [business.auth, business.managers];
  const self = [customerPortal.auth];
  const audit = (q,user,action) => q("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[user,action]);
  const duplicate = (error,message) => { if(error.code === "ER_DUP_ENTRY") throw fail(message,409); throw error; };
  const found = (row, label) => { if (!row) throw fail(label+" not found",404); return row; };
  const asset = async (q,assetId,customerId=null,lock=false) => found((await q(
    "SELECT a.id,a.customer_id,a.product_id FROM v51_assets a WHERE a.id=?" +
      (customerId===null?"":" AND a.customer_id=?") + (lock?" FOR UPDATE":""),
    customerId===null?[assetId]:[assetId,customerId]))[0],"Registered equipment");
  const technician = async (q,techId,existing=null) => {
    if (techId && techId!==existing) found((await q("SELECT id FROM v51_technicians WHERE id=? AND is_active=1 FOR UPDATE",[techId]))[0],"Active technician");
  };
  const enqueue = (q, customerId, key, kind, sourceId, subject, message) => q(
    "INSERT INTO v51_notifications(customer_id,event_key,source_kind,source_id,subject_line,message_text) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE event_key=event_key",
    [customerId,key,kind,sourceId,subject,message]);
  const notifyTicket = (q,customerId,ticketId,eventId,status,reportId=null) => enqueue(q,customerId,"ticket:"+eventId,"ticket",ticketId,
    "Reliance Electronics - Service ticket "+ticketNumber(ticketId),
    "Your service ticket "+ticketNumber(ticketId)+" is now "+status+"."+(reportId?" Service report RE-SR-"+pad(reportId)+" is available.":"")+" Sign in to the customer portal to view the details and history.");

  // Same read model for managers and customers, with mandatory ownership filters
  // on every customer-facing query. No technician contact data or queue exposed.
  async function records(customerId = null) {
    const where = customerId===null?"":" WHERE a.customer_id=?";
    const params = customerId===null?[]:[customerId];
    const assets = await query(`SELECT a.id,a.customer_id,a.product_id,a.order_id,a.serial_number,a.installation_site,
      DATE_FORMAT(a.purchase_on,'%Y-%m-%d') purchase_on,DATE_FORMAT(a.warranty_start,'%Y-%m-%d') warranty_start,
      DATE_FORMAT(a.warranty_end,'%Y-%m-%d') warranty_end,p.name product_name,c.name customer_name,
      CASE WHEN a.warranty_end IS NULL THEN 'Not recorded' WHEN a.warranty_end<CURRENT_DATE THEN 'Expired'
      WHEN a.warranty_start>CURRENT_DATE THEN 'Upcoming' ELSE 'Active' END warranty_status
      FROM v51_assets a JOIN products p ON p.id=a.product_id JOIN v4_customers c ON c.id=a.customer_id`+where+" ORDER BY a.id DESC",params);
    const contracts = await query(`SELECT m.id,m.asset_id,m.contract_reference,m.coverage_note,m.is_cancelled,
      DATE_FORMAT(m.coverage_start,'%Y-%m-%d') coverage_start,DATE_FORMAT(m.coverage_end,'%Y-%m-%d') coverage_end,
      CASE WHEN m.is_cancelled=1 THEN 'Cancelled' WHEN m.coverage_end<CURRENT_DATE THEN 'Expired'
      WHEN m.coverage_start>CURRENT_DATE THEN 'Upcoming' ELSE 'Active' END coverage_status,
      a.serial_number,p.name product_name FROM v51_amc m JOIN v51_assets a ON a.id=m.asset_id JOIN products p ON p.id=a.product_id`+where+" ORDER BY m.coverage_end DESC,m.id DESC",params);
    const tickets = await query(`SELECT t.*,a.serial_number,p.name product_name,a.customer_id,c.name customer_name,
      tech.display_name technician_name FROM v51_tickets t JOIN v51_assets a ON a.id=t.asset_id
      JOIN products p ON p.id=a.product_id JOIN v4_customers c ON c.id=a.customer_id
      LEFT JOIN v51_technicians tech ON tech.id=t.technician_id`+where+" ORDER BY t.id DESC",params);
    const events = await query(`SELECT e.id,e.ticket_id,e.service_status,e.public_note,e.created_at FROM v51_ticket_events e
      JOIN v51_tickets t ON t.id=e.ticket_id JOIN v51_assets a ON a.id=t.asset_id`+where+" ORDER BY e.id",params);
    const maintenance = await query(`SELECT m.id,m.asset_id,m.amc_id,m.technician_id,m.task_description,m.service_status,
      DATE_FORMAT(m.scheduled_for,'%Y-%m-%d') scheduled_for,m.completion_note,m.completed_at,
      a.serial_number,p.name product_name,tech.display_name technician_name
      FROM v51_maintenance m JOIN v51_assets a ON a.id=m.asset_id JOIN products p ON p.id=a.product_id
      LEFT JOIN v51_technicians tech ON tech.id=m.technician_id`+where+" ORDER BY m.scheduled_for,m.id",params);
    return {assets,contracts,tickets,events,maintenance};
  }

  app.get("/api/customer/service",...self,wrap(async(req,res)=>{
    res.set("Cache-Control","private, no-store").json(await records(req.customer.id));
  }));

  async function createTicket(body, customerId, actor=null) {
    const assetId=id(body.asset_id,"equipment");
    const subject=clean(body.subject_line,200,"Subject",true),description=clean(body.description_text,2000,"Description",true);
    const category=choose(body.category_name,categories,"category");
    const priority=choose(body.priority_name || "Normal",priorities,"priority");
    return tx(async q=>{
      const a=await asset(q,assetId,customerId,true);
      const result=await q("INSERT INTO v51_tickets(asset_id,subject_line,description_text,category_name,priority_name) VALUES (?,?,?,?,?)",
        [assetId,subject,description,category,priority]);
      const event=await q("INSERT INTO v51_ticket_events(ticket_id,user_id,service_status,public_note) VALUES (?,?,'Open',?)",
        [result.insertId,actor,actor?"Service request registered by Reliance Electronics.":"Service request submitted."]);
      await notifyTicket(q,a.customer_id,result.insertId,event.insertId,"Open");
      if(actor) await audit(q,actor,"Created service ticket #"+result.insertId);
      return result.insertId;
    });
  }
  app.post("/api/customer/service/tickets",...self,rateLimit({windowMs:600000,limit:15}),wrap(async(req,res)=>{
    const ticketId=await createTicket(req.body||{},req.customer.id);
    res.status(201).json({id:ticketId,reference:ticketNumber(ticketId)});
  }));
  app.get("/api/v51/manage",...staff,wrap(async(req,res)=>{
    const data=await records();
    const customers=await query("SELECT id,name,email,active FROM v4_customers ORDER BY name,id");
    const products=await query("SELECT id,name FROM products ORDER BY name,id");
    const orders=await query("SELECT id,customer_id,status FROM v4_orders ORDER BY id DESC");
    const technicians=await query("SELECT * FROM v51_technicians ORDER BY display_name,id");
    const [today]=await query("SELECT DATE_FORMAT(CURRENT_DATE,'%Y-%m-%d') today,DATE_FORMAT(DATE_ADD(CURRENT_DATE,INTERVAL ? DAY),'%Y-%m-%d') reminder_until",[reminderDays()]);
    const [duration]=await query("SELECT COUNT(resolved_at) resolved_count,ROUND(AVG(TIMESTAMPDIFF(SECOND,created_at,resolved_at))/3600,1) average_hours FROM v51_tickets WHERE resolved_at IS NOT NULL");
    const queue=await query("SELECT queue_status,COUNT(*) total FROM v51_notifications GROUP BY queue_status");
    const failures=await query("SELECT id,subject_line,attempt_count,error_code,created_at FROM v51_notifications WHERE queue_status='Failed' ORDER BY id DESC LIMIT 50");
    res.set("Cache-Control","private, no-store").json({...data,customers,products,orders,technicians,...today,duration,queue,failures,
      notifications_enabled:featureEnabled(),email_configured:mail.configured(),reminder_days:reminderDays()});
  }));

  app.post("/api/v51/assets",...staff,wrap(async(req,res)=>{
    const b=req.body||{},customerId=id(b.customer_id,"customer"), productId=id(b.product_id,"product"), orderId=id(b.order_id,"order",true);
    const serial=clean(b.serial_number,120,"Serial number",true),site=clean(b.installation_site,250,"Installation site");
    const dates=assetDates(b);
    let newId;
    try {
      newId=await tx(async q=>{
        found((await q("SELECT id FROM v4_customers WHERE id=? AND active=1 FOR UPDATE",[customerId]))[0],"Active customer");
        found((await q("SELECT id FROM products WHERE id=?",[productId]))[0],"Catalogue product");
        if(orderId)found((await q("SELECT id FROM v4_orders WHERE id=? AND customer_id=?",[orderId,customerId]))[0],"Customer order");
        const r=await q("INSERT INTO v51_assets(customer_id,product_id,order_id,serial_number,installation_site,purchase_on,warranty_start,warranty_end) VALUES (?,?,?,?,?,?,?,?)",
          [customerId,productId,orderId,serial,site,...dates]);
        await audit(q,req.user.id,"Registered serviced equipment #"+r.insertId);
        return r.insertId;
      });
    } catch(error){duplicate(error,"Serial number is already registered");}
    res.status(201).json({id:newId});
  }));
  app.patch("/api/v51/assets/:id",...staff,wrap(async(req,res)=>{
    const assetId=id(req.params.id),b=req.body||{},dates=assetDates(b),site=clean(b.installation_site,250,"Installation site");
    await tx(async q=>{
      await asset(q,assetId,null,true);
      await q("UPDATE v51_assets SET installation_site=?,purchase_on=?,warranty_start=?,warranty_end=? WHERE id=?",[site,...dates,assetId]);
      await audit(q,req.user.id,"Updated warranty and installation site for equipment #"+assetId);
    });
    res.json({ok:true});
  }));
  app.post("/api/v51/technicians",...staff,wrap(async(req,res)=>{
    const b=req.body||{},name=clean(b.display_name,150,"Technician name",true),email=clean(b.email_address,254,"Email",true).toLowerCase();
    const phone=clean(b.phone_number,40,"Phone");
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw fail("Enter a valid email");
    try {
      const newId=await tx(async q=>{
        const r=await q("INSERT INTO v51_technicians(display_name,email_address,phone_number) VALUES (?,?,?)",[name,email,phone]);
        await audit(q,req.user.id,"Added service technician #"+r.insertId);return r.insertId;
      });
      res.status(201).json({id:newId});
    }catch(error){duplicate(error,"Technician email already exists");}
  }));
  app.patch("/api/v51/technicians/:id",...staff,wrap(async(req,res)=>{
    const techId=id(req.params.id),active=req.body?.is_active;
    if(typeof active!=="boolean")throw fail("Specify active or inactive");
    await tx(async q=>{
      found((await q("SELECT id FROM v51_technicians WHERE id=? FOR UPDATE",[techId]))[0],"Technician");
      await q("UPDATE v51_technicians SET is_active=? WHERE id=?",[active?1:0,techId]);
      if(!active)await q("DELETE FROM v52_technician_sessions WHERE technician_id=?",[techId]);
      await audit(q,req.user.id,(active?"Enabled":"Disabled")+" service technician #"+techId);
    });res.json({ok:true});
  }));
  app.post("/api/v51/contracts",...staff,wrap(async(req,res)=>{
    const b=req.body||{},assetId=id(b.asset_id,"equipment"),reference=clean(b.contract_reference,120,"AMC reference",true);
    const start=date(b.coverage_start,"coverage start"), end=date(b.coverage_end,"coverage end"),note=clean(b.coverage_note,1000,"Coverage");
    range(start,end,"AMC");
    try {
      const newId=await tx(async q=>{
        await asset(q,assetId,null,true);
        const conflicts=await q("SELECT id FROM v51_amc WHERE asset_id=? AND is_cancelled=0 AND coverage_start<=? AND coverage_end>=?",[assetId,end,start]);
        if(conflicts.length)throw fail("AMC coverage must not overlap an existing contract",409);
        const r=await q("INSERT INTO v51_amc(asset_id,contract_reference,coverage_start,coverage_end,coverage_note) VALUES (?,?,?,?,?)",[assetId,reference,start,end,note]);
        await audit(q,req.user.id,"Registered AMC #"+r.insertId);
        return r.insertId;
      });res.status(201).json({id:newId});
    }catch(error){duplicate(error,"AMC reference already exists");}
  }));
  app.patch("/api/v51/contracts/:id/cancel",...staff,wrap(async(req,res)=>{
    const contractId=id(req.params.id);
    await tx(async q=>{
      const c=found((await q("SELECT id,asset_id,is_cancelled FROM v51_amc WHERE id=?",[contractId]))[0],"AMC");
      await asset(q,c.asset_id,null,true);
      const r=await q("UPDATE v51_amc SET is_cancelled=1 WHERE id=? AND is_cancelled=0",[contractId]);
      if(!r.affectedRows)throw fail("AMC is already cancelled",409);
      // Scheduled visits are retained; manager may explicitly cancel or keep them.
      await audit(q,req.user.id,"Cancelled AMC #"+contractId);
    });res.json({ok:true});
  }));
  app.post("/api/v51/tickets",...staff,wrap(async(req,res)=>{
    const ticketId=await createTicket(req.body||{},null,req.user.id);
    res.status(201).json({id:ticketId,reference:ticketNumber(ticketId)});
  }));
  app.patch("/api/v51/tickets/:id",...staff,wrap(async(req,res)=>{
    const ticketId=id(req.params.id);
    await tx(async q=>{
      const t=found((await q("SELECT t.*,a.customer_id FROM v51_tickets t JOIN v51_assets a ON a.id=t.asset_id WHERE t.id=? FOR UPDATE",[ticketId]))[0],"Service ticket");
      const u=ticketUpdate(t,req.body||{});
      await technician(q,u.technician,t.technician_id);
      const priority=choose(req.body.priority_name||t.priority_name,priorities,"priority");
      // Clearing resolved_at on reopening ensures the next resolution is measured from original creation.
      await q("UPDATE v51_tickets SET service_status=?,technician_id=?,priority_name=?,resolved_at=? WHERE id=?",
        [u.status,u.technician,priority,u.resolved===true?new Date():u.resolved,ticketId]);
      const event=await q("INSERT INTO v51_ticket_events(ticket_id,user_id,service_status,public_note) VALUES (?,?,?,?)",[ticketId,req.user.id,u.status,u.note]);
      await notifyTicket(q,t.customer_id,ticketId,event.insertId,u.status);
      await audit(q,req.user.id,"Updated service ticket #"+ticketId+" to "+u.status);
    });res.json({ok:true});
  }));
  app.post("/api/v51/maintenance",...staff,wrap(async(req,res)=>{
    const b=req.body||{},assetId=id(b.asset_id,"equipment"),amcId=id(b.amc_id,"AMC",true),techId=id(b.technician_id,"technician",true);
    const scheduled=date(b.scheduled_for,"scheduled date"),task=clean(b.task_description,500,"Maintenance task",true);
    const newId=await tx(async q=>{
      await asset(q,assetId,null,true);
      if(amcId)found((await q("SELECT id FROM v51_amc WHERE id=? AND asset_id=? AND is_cancelled=0 AND coverage_start<=? AND coverage_end>=?",[amcId,assetId,scheduled,scheduled]))[0],"AMC covering this visit");
      await technician(q,techId);
      const r=await q("INSERT INTO v51_maintenance(asset_id,amc_id,technician_id,scheduled_for,task_description) VALUES (?,?,?,?,?)",[assetId,amcId,techId,scheduled,task]);
      await audit(q,req.user.id,"Scheduled maintenance visit #"+r.insertId);return r.insertId;
    });
    res.status(201).json({id:newId});
  }));
  app.patch("/api/v51/maintenance/:id",...staff,wrap(async(req,res)=>{
    const visitId=id(req.params.id),b=req.body||{},status=choose(b.service_status,["Scheduled","Completed","Cancelled"],"maintenance status");
    const techId=id(b.technician_id,"technician",true),note=clean(b.completion_note,1000,"Visit update",status!=="Scheduled");
    const scheduled=date(b.scheduled_for,"scheduled date");
    await tx(async q=>{
      const m=found((await q("SELECT *,DATE_FORMAT(scheduled_for,'%Y-%m-%d') scheduled_date FROM v51_maintenance WHERE id=? FOR UPDATE",[visitId]))[0],"Maintenance visit");
      if(m.service_status!=="Scheduled")throw fail("This visit has already been completed or cancelled",409);
      // A completed/cancelled visit can always be recorded even if its AMC
      // has since been cancelled. Only rescheduling needs current coverage.
      if(status==="Scheduled"&&m.amc_id)found((await q("SELECT id FROM v51_amc WHERE id=? AND is_cancelled=0 AND coverage_start<=? AND coverage_end>=?",[m.amc_id,scheduled,scheduled]))[0],"AMC covering this visit");
      if(status!=="Scheduled" && scheduled!==m.scheduled_date)throw fail("Reschedule the visit before marking it complete or cancelled");
      await technician(q,techId,m.technician_id);
      await q("UPDATE v51_maintenance SET technician_id=?,scheduled_for=?,service_status=?,completion_note=?,completed_at=? WHERE id=?",
        [techId,scheduled,status,note,status==="Completed"?new Date():null,visitId]);
      await audit(q,req.user.id,"Updated maintenance visit #"+visitId+" to "+status);
    });res.json({ok:true});
  }));

  // Durable reminder queue. One reminder per record and due date. All dates
  // are evaluated by the database; workers atomically lease jobs across instances.
  async function enqueueReminders() {
    const days=reminderDays();
    const definitions=[
      {kind:"warranty", table:"v51_assets r", link:"JOIN v4_customers c ON c.id=r.customer_id",
        owner:"r.customer_id",due:"r.warranty_end",label:"Warranty expiry",ref:"r.serial_number",condition:"r.warranty_end IS NOT NULL"},
      {kind:"amc",table:"v51_amc r",link:"JOIN v51_assets a ON a.id=r.asset_id JOIN v4_customers c ON c.id=a.customer_id",
        owner:"a.customer_id",due:"r.coverage_end",label:"AMC renewal",ref:"r.contract_reference",condition:"r.is_cancelled=0"},
      {kind:"maintenance",table:"v51_maintenance r",link:"JOIN v51_assets a ON a.id=r.asset_id JOIN v4_customers c ON c.id=a.customer_id",
        owner:"a.customer_id",due:"r.scheduled_for",label:"Scheduled maintenance",ref:"a.serial_number",condition:"r.service_status='Scheduled'"}
    ];
    for(const d of definitions) {
      await query(`INSERT INTO v51_notifications(customer_id,event_key,source_kind,source_id,due_on,subject_line,message_text)
        SELECT ${d.owner},CONCAT(?,':',r.id,':',DATE_FORMAT(${d.due},'%Y-%m-%d')),?,r.id,${d.due},?,
        CONCAT(?, ' for ', ${d.ref}, ' is due on ',DATE_FORMAT(${d.due},'%Y-%m-%d'),'. Sign in to the customer portal for details.')
        FROM ${d.table} ${d.link} WHERE c.active=1 AND ${d.condition}
        AND ${d.due} BETWEEN CURRENT_DATE AND DATE_ADD(CURRENT_DATE,INTERVAL ? DAY)
        AND NOT EXISTS (SELECT 1 FROM v51_notifications n WHERE n.event_key=CONCAT(?,':',r.id,':',DATE_FORMAT(${d.due},'%Y-%m-%d')))
        ON DUPLICATE KEY UPDATE event_key=v51_notifications.event_key`,[d.kind,d.kind,"Reliance Electronics - "+d.label,d.label,days,d.kind]);
    }
  }

  async function validReminder(job) {
    if(["ticket","visit-complete"].includes(job.source_kind))return true;
    const definitions={
      warranty:"SELECT id FROM v51_assets WHERE id=? AND customer_id=? AND warranty_end=? AND warranty_end>=CURRENT_DATE",
      amc:"SELECT r.id FROM v51_amc r JOIN v51_assets a ON a.id=r.asset_id WHERE r.id=? AND a.customer_id=? AND r.coverage_end=? AND r.coverage_end>=CURRENT_DATE AND r.is_cancelled=0",
      maintenance:"SELECT r.id FROM v51_maintenance r JOIN v51_assets a ON a.id=r.asset_id WHERE r.id=? AND a.customer_id=? AND r.scheduled_for=? AND r.scheduled_for>=CURRENT_DATE AND r.service_status='Scheduled'"
    };
    const sql=definitions[job.source_kind];
    return Boolean(sql && (await query(sql,[job.source_id,job.customer_id,job.due_date])).length);
  }
  let timer, running=null, stopped=false;
  async function processQueue() {
    await enqueueReminders();
    // Expired claims at max attempts are terminal; admin may retry explicitly.
    await query("UPDATE v51_notifications SET queue_status='Failed',error_code='LEASE_EXPIRED',lease_token=NULL,lease_until=NULL WHERE queue_status='Sending' AND lease_until<=NOW() AND attempt_count>=5");
    const jobs=await query("SELECT n.*,DATE_FORMAT(n.due_on,'%Y-%m-%d') due_date,c.email,c.active FROM v51_notifications n JOIN v4_customers c ON c.id=n.customer_id WHERE n.attempt_count<5 AND ((n.queue_status='Queued' AND n.available_at<=NOW()) OR (n.queue_status='Sending' AND n.lease_until<=NOW())) ORDER BY n.id LIMIT 25");
    for(const job of jobs) {
      if(stopped)break;
      const lease=crypto.randomBytes(16).toString("hex");
      const claim=await query("UPDATE v51_notifications SET queue_status='Sending',attempt_count=attempt_count+1,lease_token=?,lease_until=DATE_ADD(NOW(),INTERVAL 2 MINUTE) WHERE id=? AND attempt_count<5 AND ((queue_status='Queued' AND available_at<=NOW()) OR (queue_status='Sending' AND lease_until<=NOW()))",[lease,job.id]);
      if(!claim.affectedRows)continue;
      const finish=(status,error="")=>query("UPDATE v51_notifications SET queue_status=?,error_code=?,lease_token=NULL,lease_until=NULL,available_at=DATE_ADD(NOW(),INTERVAL 1 HOUR),accepted_at=IF(?='Accepted',NOW(),accepted_at) WHERE id=? AND lease_token=?",[status,error,status,job.id,lease]);
      // Recheck account and reminder eligibility immediately before sending.
      const [current]=await query("SELECT email,active FROM v4_customers WHERE id=?",[job.customer_id]);
      if(!current?.active||!await validReminder(job)){await finish("Skipped");continue;}
      let error;
      try {
        await mail.sendMail({to:current.email,subject:job.subject_line,text:job.message_text});
      } catch(e){error=e;}
      if(!error){await finish("Accepted");continue;}
      const safeCode=typeof error.code==="string"&&/^[A-Z0-9_]{1,80}$/.test(error.code)?error.code:"EMAIL_ERROR";
      // Use the persisted attempt count (not a potentially stale selection).
      await query("UPDATE v51_notifications SET queue_status=IF(attempt_count>=5,'Failed','Queued'),error_code=?,lease_token=NULL,lease_until=NULL,available_at=DATE_ADD(NOW(),INTERVAL 1 HOUR) WHERE id=? AND lease_token=?",[safeCode,job.id,lease]);
    }
  }
  const tick=()=>{
    if(stopped||!featureEnabled()||!mail.configured())return Promise.resolve();
    if(!running)running=processQueue().catch(error=>console.error("[SERVICE EMAIL]",error.code||error.name)).finally(()=>{running=null;});
    return running;
  };
  app.post("/api/v51/notifications/:id/retry",...staff,wrap(async(req,res)=>{
    const notificationId=id(req.params.id);
    await tx(async q=>{
      const r=await q("UPDATE v51_notifications SET queue_status='Queued',attempt_count=0,error_code='',available_at=NOW() WHERE id=? AND queue_status='Failed'",[notificationId]);
      if(!r.affectedRows)throw fail("Only failed notifications can be retried",409);
      await audit(q,req.user.id,"Retried service notification #"+notificationId);
    });void tick();res.json({ok:true});
  }));
  return {
    async init() {
      for(let i=0;i<schema.length;i++) {
        try{await db.query(schema[i]);console.log("[V5.1 DATABASE] "+backupTables[i]+": ready");}
        catch(error){error.startupStep="V5.1 service schema: "+backupTables[i];throw error;}
      }
    },
    start() {
      if(!featureEnabled()){console.log("[V5.1 SERVICE] Email worker disabled (SERVICE_NOTIFICATIONS_ENABLED)");return;}
      if(!mail.configured()){console.log("[V5.1 SERVICE] Email worker waiting for Resend configuration");return;}
      if(timer)return;
      stopped=false;
      timer=setInterval(tick,60000);timer.unref();void tick();
    },
    async stop(){stopped=true;clearInterval(timer);timer=null;if(running)await running;},
    tick,
    notifyTicket,
    enqueue
  };
}

module.exports=Object.assign(mount,{backupTables,statuses,transitions,priorities,categories,ticketUpdate,assetDates,date,range,reminderDays});
