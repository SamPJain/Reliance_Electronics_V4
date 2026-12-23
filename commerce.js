"use strict";

const { rateLimit } = require("express-rate-limit");
const emailService = require("./email");
const { invoiceSnapshot, invoicePdf, invoiceNumber, parseJson } = require("./invoice");
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const text = (value,max=250) => typeof value === "string" ? value.trim().slice(0,max) : "";
const MAX_STOCK = 1000000000;
const preDispatch = new Set(["Confirmed", "Payment received", "Processing"]);

const schema = [
  `CREATE TABLE IF NOT EXISTS v5_warehouses (
    id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(120) NOT NULL UNIQUE,
    location VARCHAR(250) NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v5_stock (
    warehouse_id INT NOT NULL, product_id INT NOT NULL,
    on_hand INT NOT NULL DEFAULT 0, \`reserved\` INT NOT NULL DEFAULT 0, reorder_level INT NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id,product_id),
    FOREIGN KEY (warehouse_id) REFERENCES v5_warehouses(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v5_order_allocations (
    order_id INT PRIMARY KEY, warehouse_id INT NOT NULL, \`lines\` JSON NOT NULL,
    status VARCHAR(20) NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id) REFERENCES v4_orders(id), FOREIGN KEY (warehouse_id) REFERENCES v5_warehouses(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v5_stock_movements (
    id INT AUTO_INCREMENT PRIMARY KEY, warehouse_id INT NOT NULL, product_id INT NOT NULL,
    on_hand_delta INT NOT NULL, reserved_delta INT NOT NULL, reason VARCHAR(500) NOT NULL,
    order_id INT NULL, user_id INT NOT NULL, on_hand_after INT NOT NULL, reserved_after INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (warehouse_id,product_id) REFERENCES v5_stock(warehouse_id,product_id),
    FOREIGN KEY (order_id) REFERENCES v4_orders(id), FOREIGN KEY (user_id) REFERENCES v3_users(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v5_invoices (
    id INT AUTO_INCREMENT PRIMARY KEY, order_id INT NOT NULL UNIQUE,
    snapshot JSON NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (order_id) REFERENCES v4_orders(id)
  ) ENGINE=InnoDB`
];
const backupTables = ["v5_warehouses","v5_stock","v5_order_allocations","v5_stock_movements","v5_invoices"];

function integer(value, label, min, max) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+$/.test(value.trim()))) throw fail("Invalid " + label);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw fail("Invalid " + label);
  return n;
}
const id = (v,label="ID") => integer(v,label,1,2147483647);

function balanceAfter(stock, onHandDelta, reservedDelta) {
  const onHand = Number(stock.on_hand) + onHandDelta;
  const reserved = Number(stock.reserved) + reservedDelta;
  if (!Number.isSafeInteger(onHand) || !Number.isSafeInteger(reserved) ||
      onHand < 0 || reserved < 0 || reserved > onHand || onHand > MAX_STOCK)
    throw fail("Insufficient available stock, or invalid stock balance. Check stock and reservations.",409);
  return { onHand, reserved };
}

// Each quotation line supplies its authoritative quantity. A linked catalogue
// product cannot be changed by the reservation request. Legacy/custom lines
// may be explicitly mapped by a manager or left as non-stock.
function allocationLines(rawItems, mappings) {
  const items = parseJson(rawItems);
  if (!Array.isArray(items) || !items.length || !Array.isArray(mappings) || mappings.length !== items.length)
    throw fail("Select stock mapping for each quotation line");
  const result = new Map();
  items.forEach((item,i) => {
    const supplied = mappings[i] == null || mappings[i] === "" ? null : id(mappings[i],"product");
    const linked = item.product_id == null ? null : id(item.product_id,"quotation product");
    if (linked && supplied !== linked) throw fail("Linked catalogue products cannot be remapped");
    const chosen = linked || supplied;
    if (chosen) {
      const qty = integer(item.qty,"quantity",1,10000);
      result.set(chosen,(result.get(chosen)||0)+qty);
    }
  });
  if (!result.size) throw fail("Select at least one stock item");
  return [...result].sort(([a],[b])=>a-b).map(([product_id,qty])=>({product_id,qty}));
}
function linkedStockItems(rawItems) {
  const items = parseJson(rawItems);
  return Array.isArray(items) && items.some(i => i.product_id != null);
}
function storedLines(raw) {
  const lines = parseJson(raw);
  if (!Array.isArray(lines) || !lines.length) throw fail("Invalid saved reservation",409);
  return lines.map(l=>({product_id:id(l.product_id,"product"),qty:integer(l.qty,"quantity",1,500000)}))
    .sort((a,b)=>a.product_id-b.product_id);
}
async function changeStock(c,{warehouse,product,hand=0,reserved=0,reorder,reason,order=null,user}) {
  // Lock is held until the surrounding transaction commits.
  const [[stock]] = await c.execute("SELECT on_hand,`reserved`,reorder_level FROM v5_stock WHERE warehouse_id=? AND product_id=? FOR UPDATE",[warehouse,product]);
  if (!stock) throw fail("Stock not configured for the selected product at this warehouse",409);
  const next = balanceAfter(stock,hand,reserved);
  await c.execute("UPDATE v5_stock SET on_hand=?,`reserved`=?,reorder_level=? WHERE warehouse_id=? AND product_id=?",
    [next.onHand,next.reserved,reorder ?? stock.reorder_level,warehouse,product]);
  if (hand || reserved) await c.execute(
    "INSERT INTO v5_stock_movements(warehouse_id,product_id,on_hand_delta,reserved_delta,reason,order_id,user_id,on_hand_after,reserved_after) VALUES (?,?,?,?,?,?,?,?,?)",
    [warehouse,product,hand,reserved,reason,order,user,next.onHand,next.reserved]);
  return next;
}
async function lockOrder(c, orderId) {
  const [[order]]=await c.execute("SELECT o.id,o.status,q.items FROM v4_orders o JOIN v3_quotes q ON q.id=o.quote_id WHERE o.id=? FOR UPDATE",[orderId]);
  if(!order)throw fail("Order not found",404);
  return order;
}
async function allocation(c,orderId) {
  const [[row]]=await c.execute("SELECT * FROM v5_order_allocations WHERE order_id=? FOR UPDATE",[orderId]);
  return row;
}
async function reserveOrder(c,{orderId,warehouse,mappings,user}) {
  const order=await lockOrder(c,orderId);
  if(!preDispatch.has(order.status))throw fail("Only orders awaiting dispatch can be reserved",409);
  const current=await allocation(c,orderId);
  if(current && current.status!=="Released")throw fail("Order already has an active stock reservation",409);
  const [[w]]=await c.execute("SELECT id FROM v5_warehouses WHERE id=?",[warehouse]);
  if(!w)throw fail("Warehouse not found");
  const lines=allocationLines(order.items,mappings);
  for(const line of lines) await changeStock(c,{
    warehouse,product:line.product_id,reserved:line.qty,reason:"Order stock reserved",order:orderId,user
  });
  if(current) await c.execute("UPDATE v5_order_allocations SET warehouse_id=?,`lines`=?,status='Reserved' WHERE order_id=?",
    [warehouse,JSON.stringify(lines),orderId]);
  else await c.execute("INSERT INTO v5_order_allocations(order_id,warehouse_id,`lines`,status) VALUES (?,?,?,'Reserved')",
    [orderId,warehouse,JSON.stringify(lines)]);
  return lines;
}
async function releaseOrder(c,{orderId,user}) {
  const order=await lockOrder(c,orderId);
  const row=await allocation(c,orderId);
  if(!preDispatch.has(order.status)||row?.status!=="Reserved")throw fail("No active reservation to release",409);
  for(const line of storedLines(row.lines)) await changeStock(c,{
    warehouse:row.warehouse_id,product:line.product_id,reserved:-line.qty,reason:"Order reservation released",order:orderId,user
  });
  await c.execute("UPDATE v5_order_allocations SET status='Released' WHERE order_id=?",[orderId]);
}
// Called by the existing order update transaction immediately before dispatch.
async function dispatchOrder(c,orderId,user) {
  const order=await lockOrder(c,orderId);
  const row=await allocation(c,orderId);
  if(row?.status!=="Reserved"){
    if(row?.status==="Dispatched")return;
    if(row?.status==="Released"||linkedStockItems(order.items))throw fail("Reserve catalogue stock in the Inventory tab before dispatching this order",409);
    // Legacy/manual lines are not silently matched to products or deducted.
    return;
  }
  for(const line of storedLines(row.lines)) await changeStock(c,{
    warehouse:row.warehouse_id,product:line.product_id,hand:-line.qty,reserved:-line.qty,
    reason:"Order dispatched",order:orderId,user
  });
  await c.execute("UPDATE v5_order_allocations SET status='Dispatched' WHERE order_id=?",[orderId]);
}
async function issueInvoice(c,orderId,billing={}) {
  const [[existing]]=await c.execute("SELECT id FROM v5_invoices WHERE order_id=?",[orderId]);
  if(existing)return {id:existing.id,created:false};
  const [[q]]=await c.execute(`SELECT o.id order_id,q.id quote_id,q.customer,q.items,q.subtotal,q.discount,q.tax,q.total
    FROM v4_orders o JOIN v3_quotes q ON q.id=o.quote_id WHERE o.id=?`,[orderId]);
  if(!q)throw fail("Order not found",404);
  const snapshot=invoiceSnapshot(q,billing,process.env);
  const [r]=await c.execute("INSERT INTO v5_invoices(order_id,snapshot) VALUES (?,?)",[orderId,JSON.stringify(snapshot)]);
  return {id:r.insertId,created:true};
}
function mountCommerce(app,db,business){
  const staff=[business.auth,business.managers];
  const query=async(sql,p=[]) => (await db.execute(sql,p))[0];
  const tx=async fn=>{const c=await db.getConnection();try{await c.beginTransaction();const r=await fn(c);await c.commit();return r;}catch(e){await c.rollback();throw e;}finally{c.release();}};
  const audit=(c,u,a)=>c.execute("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[u,a]);
  app.get("/api/v5/inventory",...staff,wrap(async(req,res)=>{
    const warehouses=await query("SELECT * FROM v5_warehouses ORDER BY name");
    const products=await query("SELECT id,slug,name FROM products ORDER BY name");
    const stocks=await query(`SELECT s.*,p.name product,w.name warehouse FROM v5_stock s
      JOIN products p ON p.id=s.product_id JOIN v5_warehouses w ON w.id=s.warehouse_id ORDER BY w.name,p.name`);
    const movements=await query(`SELECT m.*,p.name product,w.name warehouse,u.username FROM v5_stock_movements m
      JOIN products p ON p.id=m.product_id JOIN v5_warehouses w ON w.id=m.warehouse_id JOIN v3_users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 200`);
    const orders=await query(`SELECT o.id,o.status,q.items,c.name customer,a.status allocation_status,a.warehouse_id,a.\`lines\`
      FROM v4_orders o JOIN v3_quotes q ON q.id=o.quote_id JOIN v4_customers c ON c.id=o.customer_id
      LEFT JOIN v5_order_allocations a ON a.order_id=o.id WHERE o.status IN ('Confirmed','Payment received','Processing') ORDER BY o.id DESC`);
    res.json({warehouses,products,stocks,movements,orders});
  }));
  app.post("/api/v5/warehouses",...staff,wrap(async(req,res)=>{
    const name=text(req.body?.name,120), location=text(req.body?.location);
    if(!name)throw fail("Warehouse name required");
    try {
      const result=await tx(async c=>{
        const [r]=await c.execute("INSERT INTO v5_warehouses(name,location) VALUES (?,?)",[name,location]);
        await audit(c,req.user.id,"Created warehouse #"+r.insertId);
        return r.insertId;
      });
      res.status(201).json({id:result});
    } catch(e){if(e.code==="ER_DUP_ENTRY")throw fail("A warehouse with this name already exists",409);throw e;}
  }));
  app.post("/api/v5/stock-adjustments",...staff,wrap(async(req,res)=>{
    const b=req.body||{},warehouse=id(b.warehouse_id,"warehouse"),product=id(b.product_id,"product");
    const delta=integer(b.delta,"stock movement",-MAX_STOCK,MAX_STOCK);
    const reorder=b.reorder_level==null||b.reorder_level===""?undefined:integer(b.reorder_level,"reorder level",0,MAX_STOCK);
    const reason=text(b.reason,500);
    if(delta&&!reason)throw fail("Provide a reason for the stock movement");
    if(!delta&&reorder===undefined)throw fail("Enter a movement or reorder level");
    const r=await tx(async c=>{
      const [[w]]=await c.execute("SELECT id FROM v5_warehouses WHERE id=?",[warehouse]);
      const [[p]]=await c.execute("SELECT id FROM products WHERE id=?",[product]);
      if(!w||!p)throw fail("Select an existing warehouse and product");
      await c.execute("INSERT INTO v5_stock(warehouse_id,product_id) VALUES (?,?) ON DUPLICATE KEY UPDATE warehouse_id=VALUES(warehouse_id)",[warehouse,product]);
      const next=await changeStock(c,{warehouse,product,hand:delta,reorder,reason:reason||"Reorder level updated",user:req.user.id});
      await audit(c,req.user.id,"Adjusted inventory warehouse #"+warehouse+" product #"+product);
      return next;
    });
    res.json(r);
  }));
  app.post("/api/v5/orders/:id/reserve",...staff,wrap(async(req,res)=>{
    const orderId=id(req.params.id,"order"),warehouse=id(req.body?.warehouse_id,"warehouse");
    await tx(async c=>{
      await reserveOrder(c,{orderId,warehouse,mappings:req.body?.mappings,user:req.user.id});
      await audit(c,req.user.id,"Reserved stock for order #"+orderId);
    });
    res.json({ok:true});
  }));
  app.post("/api/v5/orders/:id/release",...staff,wrap(async(req,res)=>{
    const orderId=id(req.params.id,"order");
    await tx(async c=>{await releaseOrder(c,{orderId,user:req.user.id});await audit(c,req.user.id,"Released stock for order #"+orderId);});
    res.json({ok:true});
  }));
  app.get("/api/v5/invoices",...staff,wrap(async(req,res)=>{
    const rows=await query(`SELECT o.id order_id,o.status,c.name customer,c.email,q.total,i.id invoice_id,
      a.status allocation_status,w.name warehouse,i.snapshot,DATE_FORMAT(i.created_at,'%Y-%m-%d') issued_date
      FROM v4_orders o JOIN v3_quotes q ON q.id=o.quote_id JOIN v4_customers c ON c.id=o.customer_id
      LEFT JOIN v5_order_allocations a ON a.order_id=o.id
      LEFT JOIN v5_warehouses w ON w.id=a.warehouse_id
      LEFT JOIN v5_invoices i ON i.order_id=o.id ORDER BY o.id DESC`);
    res.json(rows.map(({snapshot,...row})=>{
      if(!snapshot)return row;
      const s=parseJson(snapshot);
      return {...row,total:s.total,customer:s.customer.name,email:s.customer.email};
    }));
  }));
  app.post("/api/v5/invoices",...staff,wrap(async(req,res)=>{
    const orderId=id(req.body?.order_id,"order");
    const r=await tx(async c=>{
      await lockOrder(c,orderId);
      const result=await issueInvoice(c,orderId,req.body?.billing);
      if(result.created)await audit(c,req.user.id,"Generated invoice "+invoiceNumber(result.id));
      return result;
    });
    res.status(r.created?201:200).json(r);
  }));
  const getInvoice=async invoiceId=>{
    const [r]=await query("SELECT *,DATE_FORMAT(created_at,'%Y-%m-%d') issued_date FROM v5_invoices WHERE id=?",[id(invoiceId,"invoice")]);
    if(!r)throw fail("Invoice not found",404);
    return r;
  };
  app.get("/api/v5/invoices/:id/pdf",...staff,wrap(async(req,res)=>{
    const r=await getInvoice(req.params.id);
    res.set("Cache-Control","private, no-store").type("application/pdf").attachment(invoiceNumber(r.id)+".pdf").send(invoicePdf(r));
  }));
  app.post("/api/v5/invoices/:id/email",...staff,rateLimit({windowMs:60000,limit:5}),wrap(async(req,res)=>{
    const r=await getInvoice(req.params.id),snapshot=parseJson(r.snapshot);
    if(!emailService.configured())throw fail("Email not configured",503);
    await emailService.sendMail({to:snapshot.customer.email,subject:"Reliance Electronics invoice "+invoiceNumber(r.id),
      text:"Please find your invoice attached.",attachments:[{filename:invoiceNumber(r.id)+".pdf",content:invoicePdf(r)}]});
    await query("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[req.user.id,"Emailed invoice "+invoiceNumber(r.id)]);
    res.json({ok:true});
  }));
  return {
    async init() {
      for (let i = 0; i < schema.length; i++) {
        const table = backupTables[i];
        try {
          await db.query(schema[i]);
          console.log(`[V5 DATABASE] ${table}: ready`);
        } catch (error) {
          error.startupStep = "V5 schema: " + table;
          throw error;
        }
      }
    },
    issueInvoice,dispatchOrder
  };
}
module.exports=Object.assign(mountCommerce,{backupTables,balanceAfter,allocationLines,linkedStockItems,changeStock,reserveOrder,releaseOrder,dispatchOrder,issueInvoice});
