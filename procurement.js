"use strict";
const crypto=require("node:crypto");
const {changeStock}=require("./commerce");
const {poNumber,grnNumber,orderPdf,receiptPdf}=require("./procurement-pdf");
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const wrap=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res,next)).catch(next);
const integer=(v,label,min=1,max=2147483647)=>{
  if(!["string","number"].includes(typeof v)||!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v))||Number(v)<min||Number(v)>max)throw fail("Invalid "+label);
  return Number(v);
};
const id=(v,label="ID")=>integer(v,label);
function clean(v,max,label,required=false){
  const val=typeof v==="string"?v.trim():"";
  if((required&&!val)||val.length>max)throw fail(label+(required?" is required":"")+" (maximum "+max+" characters)");
  return val;
}
function costPaise(v){
  if(typeof v!=="string"||!/^\d{1,8}(\.\d{1,2})?$/.test(v.trim()))throw fail("Enter a unit cost in INR with up to two decimal places");
  const [whole,decimal=""]=v.trim().split(".");
  const paise=Number(whole)*100+Number(decimal.padEnd(2,"0"));
  if(paise>1000000000)throw fail("Unit cost must not exceed INR 10,000,000");
  return paise;
}
function date(value){
  if(value===undefined||value===null||value==="")return null;
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<"1000-01-01"||value>"9999-12-31")throw fail("Invalid expected delivery date");
  const d=new Date(value+"T00:00:00Z");
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)throw fail("Invalid expected delivery date");
  return value;
}
const found=(row,label)=>{if(!row)throw fail(label+" not found",404);return row;};
function supplierValues(b={}){
  const company=clean(b.company_name,150,"Supplier company",true),contact=clean(b.contact_name,150,"Contact");
  const email=clean(b.email_address,254,"Email").toLowerCase();
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw fail("Enter a valid supplier email");
  return [company,contact,email,clean(b.phone_number,40,"Phone"),clean(b.address_text,500,"Address"),clean(b.tax_reference,50,"Tax reference")];
}
function draftValues(b={}){
  if(!Array.isArray(b.items)||b.items.length<1||b.items.length>50)throw fail("Choose between 1 and 50 purchase items");
  const seen=new Set();
  const items=b.items.map(row=>{
    if(!row||typeof row!=="object")throw fail("Invalid purchase item");
    const product_id=id(row.product_id,"product"),ordered_qty=integer(row.ordered_qty,"quantity",1,10000),unit_cost_paise=costPaise(row.unit_cost);
    if(seen.has(product_id))throw fail("Each product may appear only once in a purchase order");
    seen.add(product_id);return {product_id,ordered_qty,unit_cost_paise};
  }).sort((a,b)=>a.product_id-b.product_id);
  const total=items.reduce((sum,i)=>sum+i.ordered_qty*i.unit_cost_paise,0);
  if(!Number.isSafeInteger(total))throw fail("Purchase value too large");
  return {supplier_id:id(b.supplier_id,"supplier"),warehouse_id:id(b.warehouse_id,"warehouse"),expected_on:date(b.expected_on),
    terms_text:clean(b.terms_text,2000,"Delivery and commercial terms"),items,total_paise:total};
}
function receiptValues(b={}){
  const key=b.request_key;
  if(typeof key!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key))throw fail("Missing or invalid receipt request key");
  if(!Array.isArray(b.items)||!b.items.length||b.items.length>50)throw fail("Enter quantities for at least one item");
  const seen=new Set();
  const items=b.items.map(row=>{
    if(!row||typeof row!=="object")throw fail("Invalid receipt item");
    const item_id=id(row.item_id,"purchase item"),received_qty=integer(row.received_qty,"accepted quantity",1,10000);
    if(seen.has(item_id))throw fail("Duplicate purchase item in receipt");seen.add(item_id);return {item_id,received_qty};
  }).sort((a,b)=>a.item_id-b.item_id);
  const delivery_reference=clean(b.delivery_reference,120,"Delivery reference",true),receipt_note=clean(b.receipt_note,1000,"Receipt notes");
  const request_hash=crypto.createHash("sha256").update(JSON.stringify({delivery_reference,receipt_note,items})).digest("hex");
  return {request_key:key.toLowerCase(),request_hash,delivery_reference,receipt_note,items};
}
function receiptPlan(existing,requested){
  const byId=new Map(existing.map(i=>[Number(i.id),i]));
  const plan=requested.map(r=>{
    const line=found(byId.get(r.item_id),"Purchase item");
    const remaining=Number(line.ordered_qty)-Number(line.received_qty);
    if(r.received_qty>remaining)throw fail("Accepted quantity exceeds outstanding quantity for "+line.product_name,409);
    return {...line,receipt_qty:r.received_qty};
  }).sort((a,b)=>Number(a.product_id)-Number(b.product_id));
  const accepted=new Map(plan.map(i=>[Number(i.id),i.receipt_qty]));
  const complete=existing.every(i=>Number(i.received_qty)+(accepted.get(Number(i.id))||0)===Number(i.ordered_qty));
  return {plan,status:complete?"Received":"Partially received"};
}
function closeAction(status,reason){
  if(["Draft","Issued"].includes(status))return "Cancelled";
  if(status==="Partially received")return "Closed short";
  throw fail("This purchase order is already closed",409);
}

const schema=[
  `CREATE TABLE IF NOT EXISTS v53_suppliers (
    id INT AUTO_INCREMENT PRIMARY KEY, company_name VARCHAR(150) NOT NULL UNIQUE,
    contact_name VARCHAR(150) NOT NULL DEFAULT '', email_address VARCHAR(254) NOT NULL DEFAULT '',
    phone_number VARCHAR(40) NOT NULL DEFAULT '', address_text VARCHAR(500) NOT NULL DEFAULT '',
    tax_reference VARCHAR(50) NOT NULL DEFAULT '', is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v53_purchase_orders (
    id INT AUTO_INCREMENT PRIMARY KEY, supplier_id INT NOT NULL, warehouse_id INT NOT NULL,
    supplier_snapshot JSON NOT NULL,buyer_snapshot JSON NOT NULL,
    expected_on DATE NULL, terms_text VARCHAR(2000) NOT NULL DEFAULT '',
    order_status VARCHAR(30) NOT NULL DEFAULT 'Draft', total_paise BIGINT NOT NULL,
    created_by INT NOT NULL, issued_at DATETIME NULL, closed_at DATETIME NULL,
    closure_note VARCHAR(500) NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (supplier_id) REFERENCES v53_suppliers(id),
    FOREIGN KEY (warehouse_id) REFERENCES v5_warehouses(id),
    FOREIGN KEY (created_by) REFERENCES v3_users(id),
    INDEX (order_status,expected_on)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v53_purchase_items (
    id INT AUTO_INCREMENT PRIMARY KEY, purchase_order_id INT NOT NULL,
    product_id INT NOT NULL, product_name VARCHAR(200) NOT NULL,
    ordered_qty INT NOT NULL, received_qty INT NOT NULL DEFAULT 0, unit_cost_paise BIGINT NOT NULL,
    FOREIGN KEY (purchase_order_id) REFERENCES v53_purchase_orders(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    UNIQUE (purchase_order_id,product_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v53_goods_receipts (
    id INT AUTO_INCREMENT PRIMARY KEY, purchase_order_id INT NOT NULL, received_by INT NOT NULL,
    delivery_reference VARCHAR(120) NOT NULL, receipt_note VARCHAR(1000) NOT NULL DEFAULT '',
    request_key CHAR(36) NOT NULL, request_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (purchase_order_id) REFERENCES v53_purchase_orders(id),
    FOREIGN KEY (received_by) REFERENCES v3_users(id),
    UNIQUE (purchase_order_id,request_key), UNIQUE (purchase_order_id,delivery_reference)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS v53_receipt_items (
    id INT AUTO_INCREMENT PRIMARY KEY, receipt_id INT NOT NULL, purchase_item_id INT NOT NULL,
    received_qty INT NOT NULL,
    FOREIGN KEY (receipt_id) REFERENCES v53_goods_receipts(id),
    FOREIGN KEY (purchase_item_id) REFERENCES v53_purchase_items(id),
    UNIQUE (receipt_id,purchase_item_id)
  ) ENGINE=InnoDB`
];
const backupTables=schema.map(q=>q.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]);
const buyerSnapshot=w=>({name:process.env.INVOICE_SELLER_NAME?.slice(0,150)||"Reliance Electronics",
  email:process.env.INVOICE_SELLER_EMAIL?.slice(0,254)||"info@reliance-india.com",address:process.env.INVOICE_SELLER_ADDRESS?.slice(0,500)||"",
  gstin:process.env.INVOICE_SELLER_GSTIN?.slice(0,30)||"",warehouse_name:w.name,warehouse_location:w.location||""});
const supplierSnapshot=s=>Object.fromEntries(["company_name","contact_name","email_address","phone_number","address_text","tax_reference"].map(k=>[k,s[k]||""]));
function mount(app,db,business){
  const staff=[business.auth,business.managers];
  const query=async(sql,p=[])=>(await db.execute(sql,p))[0];
  const tx=async fn=>{
    const c=await db.getConnection();
    try{await c.beginTransaction();const r=await fn(c);await c.commit();return r;}
    catch(e){await c.rollback();throw e;}finally{c.release();}
  };
  const audit=(c,u,a)=>c.execute("INSERT INTO v3_audit(user_id,action) VALUES (?,?)",[u,a]);
  const duplicate=(e,message)=>{if(e.code==="ER_DUP_ENTRY")throw fail(message,409);throw e;};
  const lockOrder=async(c,poId)=>found((await c.execute("SELECT * FROM v53_purchase_orders WHERE id=? FOR UPDATE",[poId]))[0][0],"Purchase order");
  const orderSelect=`SELECT o.*,DATE_FORMAT(o.expected_on,'%Y-%m-%d') expected_date,
    DATE_FORMAT(o.created_at,'%Y-%m-%d') created_date,DATE_FORMAT(o.issued_at,'%Y-%m-%d') issued_date FROM v53_purchase_orders o`;
  const noCache=res=>res.set("Cache-Control","private, no-store");
  app.get("/api/v53/manage",...staff,wrap(async(req,res)=>{
    const suppliers=await query("SELECT * FROM v53_suppliers ORDER BY company_name,id");
    const warehouses=await query("SELECT id,name,location FROM v5_warehouses ORDER BY name,id");
    const products=await query("SELECT id,name FROM products ORDER BY name,id");
    const stocks=await query("SELECT warehouse_id,product_id,on_hand,`reserved`,reorder_level FROM v5_stock ORDER BY warehouse_id,product_id");
    const orders=await query(orderSelect+" ORDER BY o.id DESC");
    const items=await query("SELECT * FROM v53_purchase_items ORDER BY purchase_order_id,product_id");
    // Omit idempotency keys and hashes from the manager read model.
    const receipts=await query("SELECT id,purchase_order_id,delivery_reference,receipt_note,received_by,DATE_FORMAT(created_at,'%Y-%m-%d') received_date,created_at FROM v53_goods_receipts ORDER BY id DESC");
    const receipt_items=await query("SELECT r.id,r.receipt_id,r.purchase_item_id,r.received_qty,i.product_name,i.product_id,i.unit_cost_paise FROM v53_receipt_items r JOIN v53_purchase_items i ON i.id=r.purchase_item_id ORDER BY r.receipt_id,r.id");
    const [clock]=await query("SELECT DATE_FORMAT(CURRENT_DATE,'%Y-%m-%d') today");
    noCache(res).json({suppliers,warehouses,products,stocks,orders,items,receipts,receipt_items,today:clock.today});
  }));
  app.post("/api/v53/suppliers",...staff,wrap(async(req,res)=>{
    const b=supplierValues(req.body||{});
    try{
      const newId=await tx(async c=>{
        const [r]=await c.execute("INSERT INTO v53_suppliers(company_name,contact_name,email_address,phone_number,address_text,tax_reference) VALUES (?,?,?,?,?,?)",b);
        await audit(c,req.user.id,"Created supplier #"+r.insertId);return r.insertId;
      });res.status(201).json({id:newId});
    }catch(e){duplicate(e,"Supplier name already exists");}
  }));
  app.patch("/api/v53/suppliers/:id",...staff,wrap(async(req,res)=>{
    const sid=id(req.params.id),b=req.body||{},fields=supplierValues(b);
    if(typeof b.is_active!=="boolean")throw fail("Specify supplier active status");
    try{
      await tx(async c=>{
        found((await c.execute("SELECT id FROM v53_suppliers WHERE id=? FOR UPDATE",[sid]))[0][0],"Supplier");
        await c.execute("UPDATE v53_suppliers SET company_name=?,contact_name=?,email_address=?,phone_number=?,address_text=?,tax_reference=?,is_active=? WHERE id=?",[...fields,b.is_active?1:0,sid]);
        await audit(c,req.user.id,"Updated supplier #"+sid);
      });res.json({ok:true});
    }catch(e){duplicate(e,"Supplier name already exists");}
  }));
  async function draftRecords(c,d){
    const s=found((await c.execute("SELECT * FROM v53_suppliers WHERE id=? AND is_active=1 FOR UPDATE",[d.supplier_id]))[0][0],"Active supplier");
    const w=found((await c.execute("SELECT id,name,location FROM v5_warehouses WHERE id=?",[d.warehouse_id]))[0][0],"Warehouse");
    const items=[];
    for(const i of d.items){
      const p=found((await c.execute("SELECT id,name FROM products WHERE id=?",[i.product_id]))[0][0],"Catalogue product");
      items.push({...i,product_name:p.name});
    }
    return {supplier_snapshot:JSON.stringify(supplierSnapshot(s)),buyer_snapshot:JSON.stringify(buyerSnapshot(w)),items};
  }
  async function insertItems(c,poId,items){
    for(const i of items)await c.execute("INSERT INTO v53_purchase_items(purchase_order_id,product_id,product_name,ordered_qty,unit_cost_paise) VALUES (?,?,?,?,?)",[poId,i.product_id,i.product_name,i.ordered_qty,i.unit_cost_paise]);
  }
  app.post("/api/v53/orders",...staff,wrap(async(req,res)=>{
    const d=draftValues(req.body||{});
    const poId=await tx(async c=>{
      const s=await draftRecords(c,d);
      const [r]=await c.execute("INSERT INTO v53_purchase_orders(supplier_id,warehouse_id,supplier_snapshot,buyer_snapshot,expected_on,terms_text,total_paise,created_by) VALUES (?,?,?,?,?,?,?,?)",[d.supplier_id,d.warehouse_id,s.supplier_snapshot,s.buyer_snapshot,d.expected_on,d.terms_text,d.total_paise,req.user.id]);
      await insertItems(c,r.insertId,s.items);await audit(c,req.user.id,"Created draft purchase order "+poNumber(r.insertId));return r.insertId;
    });res.status(201).json({id:poId,reference:poNumber(poId)});
  }));
  app.put("/api/v53/orders/:id",...staff,wrap(async(req,res)=>{
    const poId=id(req.params.id),d=draftValues(req.body||{});
    await tx(async c=>{
      const existing=await lockOrder(c,poId);
      if(existing.order_status!=="Draft")throw fail("Only a draft purchase order may be edited",409);
      const s=await draftRecords(c,d);
      await c.execute("UPDATE v53_purchase_orders SET supplier_id=?,warehouse_id=?,supplier_snapshot=?,buyer_snapshot=?,expected_on=?,terms_text=?,total_paise=? WHERE id=?",[d.supplier_id,d.warehouse_id,s.supplier_snapshot,s.buyer_snapshot,d.expected_on,d.terms_text,d.total_paise,poId]);
      await c.execute("DELETE FROM v53_purchase_items WHERE purchase_order_id=?",[poId]);
      await insertItems(c,poId,s.items);await audit(c,req.user.id,"Edited draft purchase order "+poNumber(poId));
    });res.json({ok:true});
  }));
  app.post("/api/v53/orders/:id/issue",...staff,wrap(async(req,res)=>{
    const poId=id(req.params.id);
    await tx(async c=>{
      const o=await lockOrder(c,poId);
      if(o.order_status!=="Draft")throw fail("Only a draft purchase order may be issued",409);
      const s=found((await c.execute("SELECT * FROM v53_suppliers WHERE id=? AND is_active=1 FOR UPDATE",[o.supplier_id]))[0][0],"Active supplier");
      const w=found((await c.execute("SELECT id,name,location FROM v5_warehouses WHERE id=?",[o.warehouse_id]))[0][0],"Warehouse");
      // Freeze current supplier/delivery details at issue; agreed line prices
      // and product names are the saved draft values, never client totals.
      const [items]=await c.execute("SELECT id,ordered_qty,unit_cost_paise FROM v53_purchase_items WHERE purchase_order_id=? FOR UPDATE",[poId]);
      if(!items.length||items.reduce((n,i)=>n+Number(i.ordered_qty)*Number(i.unit_cost_paise),0)!==Number(o.total_paise))throw fail("Purchase order totals do not reconcile",409);
      await c.execute("UPDATE v53_purchase_orders SET order_status='Issued',issued_at=NOW(),supplier_snapshot=?,buyer_snapshot=? WHERE id=?",[JSON.stringify(supplierSnapshot(s)),JSON.stringify(buyerSnapshot(w)),poId]);
      await audit(c,req.user.id,"Issued purchase order "+poNumber(poId));
    });res.json({ok:true});
  }));
  app.post("/api/v53/orders/:id/close",...staff,wrap(async(req,res)=>{
    const poId=id(req.params.id),reason=clean(req.body?.reason,500,"Closure reason",true);
    const status=await tx(async c=>{
      const o=await lockOrder(c,poId),next=closeAction(o.order_status,reason);
      await c.execute("UPDATE v53_purchase_orders SET order_status=?,closed_at=NOW(),closure_note=? WHERE id=?",[next,reason,poId]);
      await audit(c,req.user.id,next+" purchase order "+poNumber(poId));return next;
    });res.json({ok:true,status});
  }));
  app.post("/api/v53/orders/:id/receipts",...staff,wrap(async(req,res)=>{
    const poId=id(req.params.id),r=receiptValues(req.body||{});
    try{
      const result=await tx(async c=>{
        const order=await lockOrder(c,poId);
        // Idempotency works even after the receipt fully closes the PO.
        const [[prior]]=await c.execute("SELECT id,request_hash FROM v53_goods_receipts WHERE purchase_order_id=? AND request_key=?",[poId,r.request_key]);
        if(prior){
          if(prior.request_hash!==r.request_hash)throw fail("Receipt request key already used for different details",409);
          return {id:prior.id,status:order.order_status,replayed:true};
        }
        if(!["Issued","Partially received"].includes(order.order_status))throw fail("Only issued or partially received purchase orders can receive goods",409);
        const [items]=await c.execute("SELECT * FROM v53_purchase_items WHERE purchase_order_id=? ORDER BY product_id FOR UPDATE",[poId]);
        const {plan,status}=receiptPlan(items,r.items);
        const [receipt]=await c.execute("INSERT INTO v53_goods_receipts(purchase_order_id,received_by,delivery_reference,receipt_note,request_key,request_hash) VALUES (?,?,?,?,?,?)",[poId,req.user.id,r.delivery_reference,r.receipt_note,r.request_key,r.request_hash]);
        for(const item of plan){
          await c.execute("INSERT INTO v5_stock(warehouse_id,product_id) VALUES (?,?) ON DUPLICATE KEY UPDATE warehouse_id=VALUES(warehouse_id)",[order.warehouse_id,item.product_id]);
          await changeStock(c,{warehouse:order.warehouse_id,product:item.product_id,hand:item.receipt_qty,reason:poNumber(poId)+" / "+grnNumber(receipt.insertId)+" / "+r.delivery_reference,user:req.user.id});
          await c.execute("UPDATE v53_purchase_items SET received_qty=received_qty+? WHERE id=?",[item.receipt_qty,item.id]);
          await c.execute("INSERT INTO v53_receipt_items(receipt_id,purchase_item_id,received_qty) VALUES (?,?,?)",[receipt.insertId,item.id,item.receipt_qty]);
        }
        await c.execute("UPDATE v53_purchase_orders SET order_status=?,closed_at=IF(?='Received',NOW(),NULL) WHERE id=?",[status,status,poId]);
        await audit(c,req.user.id,"Received goods "+grnNumber(receipt.insertId)+" for "+poNumber(poId));
        return {id:receipt.insertId,status,replayed:false};
      });res.status(result.replayed?200:201).json({...result,reference:grnNumber(result.id)});
    }catch(e){duplicate(e,"This delivery reference has already been recorded for this purchase order");}
  }));
  app.get("/api/v53/orders/:id/pdf",...staff,wrap(async(req,res)=>{
    const poId=id(req.params.id);
    const document=await tx(async c=>{
      const order=found((await c.execute(orderSelect+" WHERE o.id=? FOR UPDATE",[poId]))[0][0],"Purchase order");
      const [items]=await c.execute("SELECT * FROM v53_purchase_items WHERE purchase_order_id=? ORDER BY product_id",[poId]);
      return orderPdf(order,items);
    });
    noCache(res).type("application/pdf").attachment(poNumber(poId)+".pdf").send(document);
  }));
  app.get("/api/v53/receipts/:id/pdf",...staff,wrap(async(req,res)=>{
    const rid=id(req.params.id),receipt=found((await query("SELECT id,purchase_order_id,delivery_reference,receipt_note,DATE_FORMAT(created_at,'%Y-%m-%d') received_date FROM v53_goods_receipts WHERE id=?",[rid]))[0],"Goods receipt");
    const order=found((await query(orderSelect+" WHERE o.id=?",[receipt.purchase_order_id]))[0],"Purchase order");
    const items=await query("SELECT r.received_qty,i.product_name FROM v53_receipt_items r JOIN v53_purchase_items i ON i.id=r.purchase_item_id WHERE r.receipt_id=? ORDER BY r.id",[rid]);
    noCache(res).type("application/pdf").attachment(grnNumber(rid)+".pdf").send(receiptPdf(receipt,order,items));
  }));
  return {async init(){
    for(let i=0;i<schema.length;i++){
      try{await db.query(schema[i]);console.log("[V5.3 DATABASE] "+backupTables[i]+": ready");}
      catch(e){e.startupStep="V5.3 procurement schema: "+backupTables[i];throw e;}
    }
  }};
}
module.exports=Object.assign(mount,{backupTables,costPaise,draftValues,receiptValues,receiptPlan,closeAction});
