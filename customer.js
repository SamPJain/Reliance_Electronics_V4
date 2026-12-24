const emailService = require("./email");
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);
const { rateLimit } = require("express-rate-limit");
const stages = ["Confirmed","Payment received","Processing","Dispatched","Delivered","Installation completed"];
const hash = t => crypto.createHash("sha256").update(t).digest("hex");
const fail = (message,status=400) => Object.assign(new Error(message),{status});
const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const email = v => String(v||"").trim().toLowerCase();
const text = (v,n=500) => String(v||"").trim().slice(0,n);
const schema = [
`CREATE TABLE IF NOT EXISTS v4_customers(id INT AUTO_INCREMENT PRIMARY KEY,email VARCHAR(254) UNIQUE NOT NULL,name VARCHAR(150) NOT NULL,password_hash VARCHAR(200) NULL,invite_hash CHAR(64) NULL,invite_expires DATETIME NULL,active BOOLEAN DEFAULT TRUE)`,
`CREATE TABLE IF NOT EXISTS v4_password_resets(customer_id INT PRIMARY KEY,token_hash CHAR(64) UNIQUE NOT NULL,expires_at DATETIME NOT NULL,FOREIGN KEY(customer_id) REFERENCES v4_customers(id))`,
`CREATE TABLE IF NOT EXISTS v4_customer_sessions(token_hash CHAR(64) PRIMARY KEY,customer_id INT NOT NULL,expires_at DATETIME NOT NULL,FOREIGN KEY(customer_id) REFERENCES v4_customers(id))`,
`CREATE TABLE IF NOT EXISTS v4_customer_quotes(quote_id INT PRIMARY KEY,customer_id INT NOT NULL,FOREIGN KEY(quote_id) REFERENCES v3_quotes(id),FOREIGN KEY(customer_id) REFERENCES v4_customers(id))`,
`CREATE TABLE IF NOT EXISTS v4_orders(id INT AUTO_INCREMENT PRIMARY KEY,quote_id INT UNIQUE NOT NULL,customer_id INT NOT NULL,status VARCHAR(40) NOT NULL DEFAULT 'Confirmed',tracking VARCHAR(250) NOT NULL DEFAULT '',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(quote_id) REFERENCES v3_quotes(id),FOREIGN KEY(customer_id) REFERENCES v4_customers(id))`,
`CREATE TABLE IF NOT EXISTS v4_order_events(id INT AUTO_INCREMENT PRIMARY KEY,order_id INT NOT NULL,status VARCHAR(40) NOT NULL,note VARCHAR(500) NOT NULL DEFAULT '',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(order_id) REFERENCES v4_orders(id))`
];
module.exports = (app,db,business,commerce) => {
 const query = async (sql,p=[]) => (await db.execute(sql,p))[0];
 const audit = (c,u,a) => c.execute("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[u,a]);
 const transaction = async fn => {const c=await db.getConnection();try{await c.beginTransaction();const result=await fn(c);await c.commit();return result;}catch(e){await c.rollback();throw e;}finally{c.release();}};
 const auth = wrap(async(req,res,next)=>{
  const token=req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token) throw fail("Customer login required",401);
  const [u]=await query("SELECT c.id,c.name,c.email FROM v4_customer_sessions s JOIN v4_customers c ON c.id=s.customer_id WHERE s.token_hash=? AND s.expires_at>NOW() AND c.active=1",[hash(token)]);
  if(!u) throw fail("Session expired",401);
  req.customer=u;req.customerToken=token;next();
 });
 const limit=rateLimit({windowMs:900000,limit:15});

 const resetLimit=rateLimit({windowMs:900000,limit:5});
 app.post("/api/customer/forgot-password",resetLimit,wrap(async(req,res)=>{
  const origin=new URL(process.env.PUBLIC_SITE_URL || "https://reliance-india.com");
  if(origin.protocol!=="https:" && !(origin.protocol==="http:" && ["localhost","127.0.0.1"].includes(origin.hostname))) throw fail("Invalid public site configuration",503);
  if(!emailService.configured())throw fail("Password reset email is not configured",503);
  const e=email(req.body?.email);
  if(e.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))throw fail("Enter a valid email");
  const token=crypto.randomBytes(32).toString("hex");
  const [u]=await query("SELECT id,email FROM v4_customers WHERE email=? AND active=1 AND password_hash IS NOT NULL",[e]);
  if(u){
   await query("INSERT INTO v4_password_resets(customer_id,token_hash,expires_at) VALUES (?,?,DATE_ADD(NOW(),INTERVAL 30 MINUTE)) ON DUPLICATE KEY UPDATE token_hash=VALUES(token_hash),expires_at=VALUES(expires_at)",[u.id,hash(token)]);
   const link=new URL("/customer",origin);link.hash="reset="+token;
   try{await emailService.sendMail({to:u.email,subject:"Reliance Electronics - Password reset",text:"Reset your password using this link:\n"+link.href+"\n\nThis link expires in 30 minutes and can only be used once. If you did not request this, ignore this email."});}
   catch(err){await query("DELETE FROM v4_password_resets WHERE customer_id=? AND token_hash=?",[u.id,hash(token)]);console.error("[PASSWORD RESET] Email delivery failed",err.code||"EMAIL_ERROR",err.status||null);}
  }
  res.json({ok:true,message:"If an active account exists, a reset link will be sent to its email."});
 }));
 app.post("/api/customer/reset-password",resetLimit,wrap(async(req,res)=>{
  const token=req.body?.token,password=req.body?.password;
  if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token)||typeof password!=="string"||password.length<16||password.length>256)throw fail("Use a valid reset link and a password of 16–256 characters");
  const salt=crypto.randomBytes(16).toString("hex"),key=(await scrypt(password,salt,64)).toString("hex");
  await transaction(async c=>{
   const [[r]]=await c.execute("SELECT customer_id FROM v4_password_resets WHERE token_hash=? AND expires_at>NOW() FOR UPDATE",[hash(token)]);
   if(!r)throw fail("Invalid or expired reset link");
   const [updated]=await c.execute("UPDATE v4_customers SET password_hash=? WHERE id=? AND active=1 AND password_hash IS NOT NULL",[salt+":"+key,r.customer_id]);
   if(!updated.affectedRows)throw fail("Invalid or expired reset link");
   await c.execute("DELETE FROM v4_password_resets WHERE customer_id=?",[r.customer_id]);
   await c.execute("DELETE FROM v4_customer_sessions WHERE customer_id=?",[r.customer_id]);
  });
  res.json({ok:true});
 }));
 app.post("/api/customer/activate",limit,wrap(async(req,res)=>{
  const token=text(req.body.token,128), password=req.body.password;
  if(!/^[a-f0-9]{64}$/.test(token)||typeof password!=="string"||password.length<16||password.length>256) throw fail("Use a valid invitation and a password of 16–256 characters");
  const salt=crypto.randomBytes(16).toString("hex"), key=(await scrypt(password,salt,64)).toString("hex");
  const result=await query("UPDATE v4_customers SET password_hash=?,invite_hash=NULL,invite_expires=NULL WHERE invite_hash=? AND invite_expires>NOW() AND active=1 AND password_hash IS NULL",[salt+":"+key,hash(token)]);
  if(!result.affectedRows) throw fail("Invalid or expired invitation");
  res.json({ok:true});
 }));
 app.post("/api/customer/login",limit,wrap(async(req,res)=>{
  const p=req.body.password;
  if(typeof p!=="string"||p.length>256) throw fail("Invalid credentials");
  const [u]=await query("SELECT * FROM v4_customers WHERE email=? AND active=1",[email(req.body.email)]);
  const [salt,key]=(u?.password_hash||"00000000000000000000000000000000:"+ "0".repeat(128)).split(":");
  const valid=crypto.timingSafeEqual(Buffer.from(key,"hex"),await scrypt(p,salt,64));
  if(!u?.password_hash||!valid) throw fail("Invalid credentials");
  const token=crypto.randomBytes(32).toString("hex");
  await query("DELETE FROM v4_customer_sessions WHERE expires_at<=NOW()");
  const session=await query("INSERT INTO v4_customer_sessions(token_hash,customer_id,expires_at) SELECT ?,id,DATE_ADD(NOW(),INTERVAL 8 HOUR) FROM v4_customers WHERE id=? AND password_hash=? AND active=1",[hash(token),u.id,u.password_hash]);
  if(!session.affectedRows)throw fail("Invalid credentials");
  res.json({token});
 }));
 app.post("/api/customer/logout",auth,wrap(async(req,res)=>{await query("DELETE FROM v4_customer_sessions WHERE token_hash=?",[hash(req.customerToken)]);res.json({ok:true});}));
 app.get("/api/customer/dashboard",auth,wrap(async(req,res)=>{
  const id=req.customer.id;
  const quotes=await query("SELECT q.id,q.items,q.total,q.status,q.valid_until FROM v4_customer_quotes x JOIN v3_quotes q ON q.id=x.quote_id WHERE x.customer_id=? AND q.deleted_at IS NULL ORDER BY q.id DESC",[id]);
  const orders=await query("SELECT o.*,d.total-d.paid partner_due,q.items,q.total,i.id invoice_id FROM v4_orders o JOIN v3_quotes q ON q.id=o.quote_id LEFT JOIN v54_requests d ON d.order_id=o.id LEFT JOIN v5_invoices i ON i.order_id=o.id WHERE o.customer_id=? ORDER BY o.id DESC",[id]);
  const events=await query("SELECT e.* FROM v4_order_events e JOIN v4_orders o ON o.id=e.order_id WHERE o.customer_id=? ORDER BY e.id",[id]);
  res.json({customer:req.customer,quotes,orders,events});
 }));
 app.get("/api/customer/quotes/:id/pdf",auth,wrap(async(req,res)=>{
 const [q]=await query("SELECT q.* FROM v3_quotes q JOIN v4_customer_quotes x ON x.quote_id=q.id WHERE q.id=? AND x.customer_id=? AND q.deleted_at IS NULL",[req.params.id,req.customer.id]);
 if(!q)throw fail("Quotation not found",404);res.type("application/pdf").attachment("RE-"+q.id+".pdf").send(business.pdf(q));
 }));
 app.get("/api/customer/invoices/:id/pdf",auth,wrap(async(req,res)=>{
  const [r]=await query("SELECT i.*,DATE_FORMAT(i.created_at,'%Y-%m-%d') issued_date FROM v5_invoices i JOIN v4_orders o ON o.id=i.order_id WHERE i.id=? AND o.customer_id=?",[req.params.id,req.customer.id]);
  if(!r)throw fail("Invoice not found",404);
  const {invoiceNumber,invoicePdf}=require("./invoice");
  res.set("Cache-Control","private, no-store").type("application/pdf").attachment(invoiceNumber(r.id)+".pdf").send(invoicePdf(r));
 }));
 app.patch("/api/customer/quotes/:id",auth,wrap(async(req,res)=>{
  const status=req.body.status;
  if(!["Accepted","Rejected"].includes(status))throw fail("Invalid decision");
  const result=await query("UPDATE v3_quotes q JOIN v4_customer_quotes x ON x.quote_id=q.id SET q.status=? WHERE q.id=? AND x.customer_id=? AND q.deleted_at IS NULL AND q.status='Sent' AND q.valid_until>=CURRENT_DATE",[status,req.params.id,req.customer.id]);
  if(!result.affectedRows)throw fail("Quotation unavailable or no longer open");
  res.json({ok:true});
 }));
 const staff=[business.auth,business.managers];
 app.get("/api/v4/manage",...staff,wrap(async(req,res)=>{
  const customers=await query("SELECT id,email,name,active,password_hash IS NOT NULL AS activated FROM v4_customers ORDER BY id DESC");
  const quotes=await query("SELECT q.id,q.customer,q.total,q.status,q.valid_until,x.customer_id FROM v3_quotes q LEFT JOIN v4_customer_quotes x ON x.quote_id=q.id WHERE q.deleted_at IS NULL ORDER BY q.id DESC");
  const orders=await query("SELECT o.*,d.total-d.paid partner_due,c.name,c.email,a.status allocation_status,i.id invoice_id FROM v4_orders o JOIN v4_customers c ON c.id=o.customer_id LEFT JOIN v5_order_allocations a ON a.order_id=o.id LEFT JOIN v54_requests d ON d.order_id=o.id LEFT JOIN v5_invoices i ON i.order_id=o.id ORDER BY o.id DESC");
  res.json({customers,quotes,orders});
 }));
 app.post("/api/v4/customers",...staff,wrap(async(req,res)=>{
  const e=email(req.body.email),name=text(req.body.name,150);
  if(!name||e.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))throw fail("Valid name and email required");
  const token=crypto.randomBytes(32).toString("hex");
  await transaction(async c=>{
   const [rows]=await c.execute("SELECT id,password_hash,active FROM v4_customers WHERE email=? FOR UPDATE",[e]);
   if(rows.length){if(rows[0].password_hash||!rows[0].active)throw fail("Account already exists or is disabled");await c.execute("UPDATE v4_customers SET invite_hash=?,invite_expires=DATE_ADD(NOW(),INTERVAL 24 HOUR) WHERE id=?",[hash(token),rows[0].id]);}
   else await c.execute("INSERT INTO v4_customers(email,name,invite_hash,invite_expires) VALUES (?,?,?,DATE_ADD(NOW(),INTERVAL 24 HOUR))",[e,name,hash(token)]);
   await audit(c,req.user.id,"Issued customer invitation");
  });
  res.json({token});
 }));
 app.delete("/api/v4/customers/:id",...staff,wrap(async(req,res)=>{
  if(req.user.role!=="admin")throw fail("Only administrators can delete customers",403);
  const id=Number(req.params.id);
  if(!/^[1-9][0-9]*$/.test(req.params.id)||!Number.isSafeInteger(id)||id>2147483647)throw fail("Invalid customer ID");
  try{
   await transaction(async c=>{
    const [[customer]]=await c.execute("SELECT id FROM v4_customers WHERE id=? FOR UPDATE",[id]);
    if(!customer)throw fail("Customer not found",404);
    const [orders]=await c.execute("SELECT id FROM v4_orders WHERE customer_id=? LIMIT 1",[id]);
    const [quotes]=await c.execute("SELECT quote_id FROM v4_customer_quotes WHERE customer_id=? LIMIT 1",[id]);
    if(orders.length||quotes.length)throw fail("Cannot delete a customer with linked quotations or orders. Business history is protected.",409);
    await c.execute("DELETE FROM v4_password_resets WHERE customer_id=?",[id]);
    await c.execute("DELETE FROM v4_customer_sessions WHERE customer_id=?",[id]);
    await c.execute("DELETE FROM v4_customers WHERE id=?",[id]);
    await audit(c,req.user.id,"Deleted customer #"+id);
   });
  }catch(err){
   if(err.code==="ER_ROW_IS_REFERENCED_2")throw fail("Customer has linked business records and cannot be deleted.",409);
   throw err;
  }
  res.json({ok:true,id});
 }));
 app.post("/api/v4/quotes/:id/share",...staff,wrap(async(req,res)=>{
  await transaction(async c=>{
   const [[q]]=await c.execute("SELECT id,customer,status FROM v3_quotes WHERE id=? AND deleted_at IS NULL FOR UPDATE",[req.params.id]);
   const [[u]]=await c.execute("SELECT id,email FROM v4_customers WHERE id=? AND active=1",[req.body.customer_id]);
   const info=q&&(typeof q.customer==="string"?JSON.parse(q.customer):q.customer);
   if(!q||!u||email(info.email)!==u.email||!["Draft","Sent"].includes(q.status))throw fail("Select an open quotation and matching customer email");
   await c.execute("INSERT INTO v4_customer_quotes(quote_id,customer_id) VALUES (?,?)",[q.id,u.id]);
   await c.execute("UPDATE v3_quotes SET status='Sent' WHERE id=?",[q.id]);
   await audit(c,req.user.id,"Shared quotation RE-"+q.id);
  });res.json({ok:true});
 }));
 app.post("/api/v4/orders",...staff,wrap(async(req,res)=>{
  const id=await transaction(async c=>{
   const [[q]]=await c.execute("SELECT q.id,x.customer_id FROM v3_quotes q JOIN v4_customer_quotes x ON x.quote_id=q.id WHERE q.id=? AND q.status='Accepted' AND q.deleted_at IS NULL FOR UPDATE",[req.body.quote_id]);
   if(!q)throw fail("An accepted, shared quotation is required");
   const [r]=await c.execute("INSERT INTO v4_orders(quote_id,customer_id) VALUES (?,?)",[q.id,q.customer_id]);
   await c.execute("INSERT INTO v4_order_events(order_id,status,note) VALUES (?,'Confirmed','Order created')",[r.insertId]);
   const invoice=await commerce.issueInvoice(c,r.insertId,req.body?.billing);
   if(invoice.created)await audit(c,req.user.id,"Generated invoice "+require("./invoice").invoiceNumber(invoice.id));
   await audit(c,req.user.id,"Created order RE-ORD-"+r.insertId);return r.insertId;
  });res.status(201).json({id});
 }));
 app.patch("/api/v4/orders/:id",...staff,wrap(async(req,res)=>{
  const status=req.body.status,tracking=text(req.body.tracking,250),note=text(req.body.note);
  await transaction(async c=>{
   const [[o]]=await c.execute("SELECT * FROM v4_orders WHERE id=? FOR UPDATE",[req.params.id]);
   const [[partner]]=await c.execute("SELECT total,paid FROM v54_requests WHERE order_id=?",[req.params.id]);
   const credit=partner&&Number(partner.paid)<Number(partner.total);
   if(credit&&status==="Payment received")throw fail("Record payment in Dealers first");
   if(o?.status==="Confirmed"&&status==="Payment received"){
     const [[online]]=await c.execute("SELECT id FROM v55_payments WHERE order_id=? LIMIT 1",[o.id]);
     if(online)throw fail("Complete or reconcile online payments first",409);
   }
   const path=credit?stages.filter(s=>s!=="Payment received"):stages;
   if(!o||!path.includes(status)||path.indexOf(status)<path.indexOf(o.status)||path.indexOf(status)>path.indexOf(o.status)+1)throw fail("Choose the current or next order stage");
   if(status==="Dispatched"&&o.status!=="Dispatched")await commerce.dispatchOrder(c,o.id,req.user.id);
   await c.execute("UPDATE v4_orders SET status=?,tracking=? WHERE id=?",[status,tracking,o.id]);
   await c.execute("INSERT INTO v4_order_events(order_id,status,note) VALUES (?,?,?)",[o.id,status,note]);
   await audit(c,req.user.id,"Updated order RE-ORD-"+o.id);
  });res.json({ok:true});
 }));
 return {auth,async init(){for(const sql of schema)await db.query(sql);}};
};
