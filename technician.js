"use strict";

const crypto=require("node:crypto");
const {promisify}=require("node:util");
const {rateLimit}=require("express-rate-limit");
const report=require("./service-report");
const scrypt=promisify(crypto.scrypt);
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const random=()=>crypto.randomBytes(32).toString("hex");
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(next);
const id=value=>{
  if(!["string","number"].includes(typeof value)||!/^[1-9]\d*$/.test(String(value))||Number(value)>2147483647)throw fail("Invalid ID");
  return Number(value);
};
const passwordValid=p=>typeof p==="string"&&p.length>=16&&p.length<=256;
const validToken=t=>typeof t==="string"&&/^[a-f0-9]{64}$/.test(t);
const email=v=>typeof v==="string"?v.trim().toLowerCase():"";
const publicNote=v=>{
  if(typeof v!=="string"||!v.trim()||v.trim().length>1000)throw fail("A customer-visible update is required (maximum 1000 characters)");
  return v.trim();
};
async function passwordHash(password){
  const salt=crypto.randomBytes(16).toString("hex");
  return salt+":"+(await scrypt(password,salt,64)).toString("hex");
}
async function verifyPassword(password,stored) {
  const valid=typeof stored==="string"&&/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored);
  const [salt,key]=(valid?stored:"0".repeat(32)+":"+"0".repeat(128)).split(":");
  const candidate=await scrypt(password,salt,64);
  const match=crypto.timingSafeEqual(candidate,Buffer.from(key,"hex"));
  return valid&&match;
}
const schema=[
  `CREATE TABLE IF NOT EXISTS v52_technician_accounts (
    technician_id INT PRIMARY KEY, password_hash VARCHAR(200) NULL,
    invite_hash CHAR(64) NULL UNIQUE, invite_expires DATETIME NULL,
    activated_at DATETIME NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (technician_id) REFERENCES v51_technicians(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v52_technician_sessions (
    token_hash CHAR(64) PRIMARY KEY, technician_id INT NOT NULL, expires_at DATETIME NOT NULL,
    FOREIGN KEY (technician_id) REFERENCES v52_technician_accounts(technician_id),
    INDEX (technician_id,expires_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v52_service_reports (
    id INT AUTO_INCREMENT PRIMARY KEY, asset_id INT NOT NULL, technician_id INT NOT NULL,
    ticket_id INT NULL, maintenance_id INT NULL, snapshot JSON NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (asset_id) REFERENCES v51_assets(id),
    FOREIGN KEY (technician_id) REFERENCES v51_technicians(id),
    FOREIGN KEY (ticket_id) REFERENCES v51_tickets(id),
    FOREIGN KEY (maintenance_id) REFERENCES v51_maintenance(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v52_field_activity (
    id INT AUTO_INCREMENT PRIMARY KEY, technician_id INT NOT NULL, ticket_id INT NULL,
    maintenance_id INT NULL, report_id INT NULL, action_name VARCHAR(60) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (technician_id) REFERENCES v51_technicians(id),
    FOREIGN KEY (ticket_id) REFERENCES v51_tickets(id),
    FOREIGN KEY (maintenance_id) REFERENCES v51_maintenance(id),
    FOREIGN KEY (report_id) REFERENCES v52_service_reports(id)
  ) ENGINE=InnoDB`
];
const tableNames=schema.map(sql=>sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]);
const backupTables=tableNames.filter(t=>t!=="v52_technician_sessions");

function ticketTransition(old,next){
  if(!((old==="Assigned"&&next==="In progress")||(old==="In progress"&&["In progress","Resolved"].includes(next))))
    throw fail("Only assigned or in-progress tickets can be updated by the technician",409);
  return next;
}
function mount(app,db,business,customerPortal,service){
  const query=async(sql,p=[])=>(await db.execute(sql,p))[0];
  const tx=async fn=>{
    const c=await db.getConnection();
    try{await c.beginTransaction();const r=await fn(async(sql,p=[])=>(await c.execute(sql,p))[0]);await c.commit();return r;}
    catch(e){await c.rollback();throw e;}finally{c.release();}
  };
  const staff=[business.auth,business.managers];
  const audit=(q,actor,action)=>q("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[actor,action]);
  const found=(r,label)=>{if(!r)throw fail(label+" not found",404);return r;};
  const noCache=res=>res.set("Cache-Control","private, no-store");
  const auth=wrap(async(req,res,next)=>{
    const token=req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!token)throw fail("Technician login required",401);
    const [t]=await query("SELECT t.id,t.display_name,t.email_address FROM v52_technician_sessions s JOIN v52_technician_accounts a ON a.technician_id=s.technician_id JOIN v51_technicians t ON t.id=s.technician_id WHERE s.token_hash=? AND s.expires_at>NOW() AND t.is_active=1 AND a.password_hash IS NOT NULL",[hash(token)]);
    if(!t)throw fail("Technician session expired",401);
    req.technician=t;req.techSessionHash=hash(token);noCache(res);next();
  });
  // Recheck authorization under the technician row lock before a job mutation.
  // A disabled account, revoked invitation or expired session cannot write.
  async function live(q,req){
    const [t]=await q("SELECT id,display_name FROM v51_technicians WHERE id=? AND is_active=1 FOR UPDATE",[req.technician.id]);
    if(!t)throw fail("Technician account disabled",401);
    const [s]=await q("SELECT s.technician_id FROM v52_technician_sessions s JOIN v52_technician_accounts a ON a.technician_id=s.technician_id WHERE s.token_hash=? AND s.technician_id=? AND s.expires_at>NOW() AND a.password_hash IS NOT NULL FOR UPDATE",[req.techSessionHash,t.id]);
    if(!s)throw fail("Technician session expired",401);
    return t;
  }
  const loginLimit=rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:true,legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({message:"Too many attempts. Try again later."})});

  app.get("/api/v52/technician-accounts",...staff,wrap(async(req,res)=>{
    noCache(res).json(await query(`SELECT t.id,t.display_name,t.email_address,t.is_active,
      CASE WHEN t.is_active=0 THEN 'Disabled' WHEN a.password_hash IS NOT NULL THEN 'Activated'
      WHEN a.invite_hash IS NOT NULL AND a.invite_expires>NOW() THEN 'Invited' ELSE 'Not activated' END portal_status,
      a.invite_expires,a.activated_at FROM v51_technicians t LEFT JOIN v52_technician_accounts a ON a.technician_id=t.id ORDER BY t.display_name,t.id`));
  }));
  app.post("/api/v52/technician-accounts/:id/invite",...staff,wrap(async(req,res)=>{
    const techId=id(req.params.id),token=random();
    await tx(async q=>{
      found((await q("SELECT id FROM v51_technicians WHERE id=? AND is_active=1 FOR UPDATE",[techId]))[0],"Active technician");
      // Reissuing an invitation is an explicit manager reset: invalidate all
      // old credentials and sessions, never send or expose a password.
      await q("INSERT INTO v52_technician_accounts(technician_id,invite_hash,invite_expires) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 24 HOUR)) ON DUPLICATE KEY UPDATE password_hash=NULL,invite_hash=VALUES(invite_hash),invite_expires=VALUES(invite_expires),activated_at=NULL",[techId,hash(token)]);
      await q("DELETE FROM v52_technician_sessions WHERE technician_id=?",[techId]);
      await audit(q,req.user.id,"Issued technician portal invitation #"+techId);
    });
    noCache(res).json({token,expires_hours:24});
  }));
  app.post("/api/v52/technician-accounts/:id/revoke",...staff,wrap(async(req,res)=>{
    const techId=id(req.params.id);
    await tx(async q=>{
      found((await q("SELECT id FROM v51_technicians WHERE id=? FOR UPDATE",[techId]))[0],"Technician");
      await q("UPDATE v52_technician_accounts SET password_hash=NULL,invite_hash=NULL,invite_expires=NULL,activated_at=NULL WHERE technician_id=?",[techId]);
      await q("DELETE FROM v52_technician_sessions WHERE technician_id=?",[techId]);
      await audit(q,req.user.id,"Revoked technician portal access #"+techId);
    });res.json({ok:true});
  }));
  app.post("/api/technician/activate",loginLimit,wrap(async(req,res)=>{
    const b=req.body||{};
    if(!validToken(b.token)||!passwordValid(b.password))throw fail("Enter a valid invitation and a password of 16–256 characters");
    const inviteHash=hash(b.token);
    const [candidate]=await query("SELECT technician_id FROM v52_technician_accounts WHERE invite_hash=? AND invite_expires>NOW() AND password_hash IS NULL",[inviteHash]);
    if(!candidate)throw fail("Invalid or expired invitation");
    const pHash=await passwordHash(b.password);
    await tx(async q=>{
      const [t]=await q("SELECT id FROM v51_technicians WHERE id=? AND is_active=1 FOR UPDATE",[candidate.technician_id]);
      if(!t)throw fail("Invalid or expired invitation");
      const updated=await q("UPDATE v52_technician_accounts SET password_hash=?,invite_hash=NULL,invite_expires=NULL,activated_at=NOW() WHERE technician_id=? AND invite_hash=? AND invite_expires>NOW() AND password_hash IS NULL",[pHash,t.id,inviteHash]);
      if(!updated.affectedRows)throw fail("Invalid or expired invitation");
      await q("DELETE FROM v52_technician_sessions WHERE technician_id=?",[t.id]);
    });noCache(res).json({ok:true});
  }));
  app.post("/api/technician/login",loginLimit,wrap(async(req,res)=>{
    const b=req.body||{},e=email(b.email),password=b.password;
    if(!e||e.length>254||typeof password!=="string"||password.length>256)throw fail("Invalid credentials",401);
    const [a]=await query("SELECT t.id,a.password_hash FROM v51_technicians t JOIN v52_technician_accounts a ON a.technician_id=t.id WHERE t.email_address=? AND t.is_active=1",[e]);
    if(!await verifyPassword(password,a?.password_hash))throw fail("Invalid credentials",401);
    const token=random();
    await tx(async q=>{
      const [t]=await q("SELECT id FROM v51_technicians WHERE id=? AND is_active=1 FOR UPDATE",[a.id]);
      if(!t)throw fail("Invalid credentials",401);
      const [current]=await q("SELECT password_hash FROM v52_technician_accounts WHERE technician_id=? FOR UPDATE",[a.id]);
      if(!current||current.password_hash!==a.password_hash)throw fail("Invalid credentials",401);
      await q("DELETE FROM v52_technician_sessions WHERE technician_id=? AND expires_at<=NOW()",[a.id]);
      await q("INSERT INTO v52_technician_sessions(token_hash,technician_id,expires_at) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 8 HOUR))",[hash(token),a.id]);
    });noCache(res).json({token});
  }));
  app.post("/api/technician/logout",auth,wrap(async(req,res)=>{
    await query("DELETE FROM v52_technician_sessions WHERE token_hash=?",[req.techSessionHash]);res.json({ok:true});
  }));

  const ticketFields=`t.*,a.customer_id,a.serial_number,a.installation_site,p.name product_name,c.name customer_name`;
  const joins=`JOIN v51_assets a ON a.id=t.asset_id JOIN products p ON p.id=a.product_id JOIN v4_customers c ON c.id=a.customer_id`;
  const visitFields=`t.id,t.asset_id,t.amc_id,t.technician_id,t.task_description,t.service_status,t.completion_note,t.completed_at,
    DATE_FORMAT(t.scheduled_for,'%Y-%m-%d') scheduled_date,
    a.customer_id,a.serial_number,a.installation_site,p.name product_name,c.name customer_name`;
  app.get("/api/technician/dashboard",auth,wrap(async(req,res)=>{
    const techId=req.technician.id;
    const tickets=await query(`SELECT ${ticketFields} FROM v51_tickets t ${joins} WHERE t.technician_id=? ORDER BY t.id DESC`,[techId]);
    const visits=await query(`SELECT ${visitFields} FROM v51_maintenance t ${joins} WHERE t.technician_id=? ORDER BY t.scheduled_for,t.id`,[techId]);
    const events=await query("SELECT e.id,e.ticket_id,e.service_status,e.public_note,e.created_at FROM v51_ticket_events e JOIN v51_tickets t ON t.id=e.ticket_id WHERE t.technician_id=? ORDER BY e.id",[techId]);
    res.json({technician:req.technician,tickets,visits,events});
  }));
  async function issue(q,job,kind,tech,details,now){
    const ticketId=kind==="ticket"?job.id:null,maintenanceId=kind==="maintenance"?job.id:null;
    const snap=report.snapshot(job,kind,tech,details,now);
    const r=await q("INSERT INTO v52_service_reports(asset_id,technician_id,ticket_id,maintenance_id,snapshot) VALUES (?,?,?,?,?)",[job.asset_id,tech.id,ticketId,maintenanceId,JSON.stringify(snap)]);
    return r.insertId;
  }
  const activity=(q,techId,kind,jobId,reportId,action)=>q("INSERT INTO v52_field_activity(technician_id,ticket_id,maintenance_id,report_id,action_name) VALUES (?,?,?,?,?)",[techId,kind==="ticket"?jobId:null,kind==="maintenance"?jobId:null,reportId,action]);

  app.patch("/api/technician/tickets/:id",auth,wrap(async(req,res)=>{
    const ticketId=id(req.params.id),b=req.body||{},note=publicNote(b.public_note);
    const reportId=await tx(async q=>{
      const job=found((await q(`SELECT ${ticketFields} FROM v51_tickets t ${joins} WHERE t.id=? AND t.technician_id=? FOR UPDATE`,[ticketId,req.technician.id]))[0],"Assigned ticket");
      const tech=await live(q,req);
      const next=ticketTransition(job.service_status,b.service_status),now=new Date();
      const details=next==="Resolved"?report.reportDetails(b.report):null;
      let reportId=null;
      if(details)reportId=await issue(q,job,"ticket",tech,details,now);
      await q("UPDATE v51_tickets SET service_status=?,resolved_at=? WHERE id=?",[next,next==="Resolved"?now:null,ticketId]);
      const evt=await q("INSERT INTO v51_ticket_events(ticket_id,user_id,service_status,public_note) VALUES (?,NULL,?,?)",[ticketId,next,note]);
      // Public service event and durable email queue stay compatible with V5.1.
      await service.notifyTicket(q,job.customer_id,ticketId,evt.insertId,next,reportId);
      await activity(q,tech.id,"ticket",ticketId,reportId,next);
      return reportId;
    });
    res.json({ok:true,report_id:reportId});
  }));
  app.post("/api/technician/maintenance/:id/complete",auth,wrap(async(req,res)=>{
    const visitId=id(req.params.id),b=req.body||{},note=publicNote(b.public_note),details=report.reportDetails(b.report);
    const reportId=await tx(async q=>{
      const job=found((await q(`SELECT ${visitFields} FROM v51_maintenance t ${joins} WHERE t.id=? AND t.technician_id=? FOR UPDATE`,[visitId,req.technician.id]))[0],"Assigned maintenance visit");
      const tech=await live(q,req);
      if(job.service_status!=="Scheduled")throw fail("Only scheduled visits can be completed",409);
      const now=new Date(),reportId=await issue(q,job,"maintenance",tech,details,now);
      await q("UPDATE v51_maintenance SET service_status='Completed',completion_note=?,completed_at=? WHERE id=?",[note,now,visitId]);
      await service.enqueue(q,job.customer_id,"visit-complete:"+reportId,"visit-complete",visitId,
        "Reliance Electronics - Maintenance completed","Your maintenance visit "+report.jobNumber("maintenance",visitId)+" is completed. Service report "+report.number(reportId)+" is available in the customer portal.");
      await activity(q,tech.id,"maintenance",visitId,reportId,"Completed");
      return reportId;
    });res.json({ok:true,report_id:reportId});
  }));

  // Use current equipment ownership/assignment for every list and PDF query.
  // No report content is sent to the public catalogue or cross-role sessions.
  const reportFrom=`FROM v52_service_reports r JOIN v51_assets a ON a.id=r.asset_id
    LEFT JOIN v51_tickets t ON t.id=r.ticket_id LEFT JOIN v51_maintenance m ON m.id=r.maintenance_id`;
  const scopes={admin:"",customer:"a.customer_id=?",technician:"r.technician_id=? AND (t.technician_id=? OR m.technician_id=?)"};
  const params=(scope,actor)=>scope==="admin"?[]:scope==="customer"?[actor]:[actor,actor,actor];
  function list(scope,actor){
    return query("SELECT r.id,r.asset_id,r.ticket_id,r.maintenance_id,r.snapshot,r.created_at "+reportFrom+(scopes[scope]?" WHERE "+scopes[scope]:"")+" ORDER BY r.id DESC",params(scope,actor));
  }
  function pdf(scope,actor,reportId){
    return query("SELECT r.id,r.snapshot,r.created_at "+reportFrom+" WHERE r.id=?"+(scopes[scope]?" AND ("+scopes[scope]+")":""),[reportId,...params(scope,actor)]);
  }
  function reportRoutes(prefix,middleware,scope,actor){
    app.get(prefix,...middleware,wrap(async(req,res)=>noCache(res).json(await list(scope,actor(req)))));
    app.get(prefix+"/:id/pdf",...middleware,wrap(async(req,res)=>{
      const row=found((await pdf(scope,actor(req),id(req.params.id)))[0],"Service report");
      noCache(res).type("application/pdf").attachment(report.number(row.id)+".pdf").send(report.reportPdf(row));
    }));
  }
  reportRoutes("/api/v52/reports",staff,"admin",()=>null);
  reportRoutes("/api/customer/service/reports",[customerPortal.auth],"customer",req=>req.customer.id);
  reportRoutes("/api/technician/reports",[auth],"technician",req=>req.technician.id);
  return {async init(){
    for(let i=0;i<schema.length;i++){
      try{await db.query(schema[i]);console.log("[V5.2 DATABASE] "+tableNames[i]+": ready");}
      catch(e){e.startupStep="V5.2 field service schema: "+tableNames[i];throw e;}
    }
  }};
}
module.exports=Object.assign(mount,{backupTables,tableNames,passwordHash,verifyPassword,ticketTransition,hash});
