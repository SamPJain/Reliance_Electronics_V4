const { test }=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const crypto=require("node:crypto");
const commerce=require("../commerce");
const customer=require("../customer");
const {invoiceSnapshot}=require("../invoice");
const ownerToken="a".repeat(64),otherToken="b".repeat(64);
const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const record={id:4,issued_date:"2026-12-23",snapshot:invoiceSnapshot({
  order_id:3,quote_id:2,customer:{name:"Owner",email:"owner@example.test"},
  items:[{name:"Test item",qty:1,price:10000}],subtotal:10000,discount:0,tax:0,total:10000
})};
const fail=(message,status)=>Object.assign(new Error(message),{status});
test("inventory and invoice management are manager-only; invoice downloads are customer-scoped",async()=>{
  const app=express();app.use(express.json());
  const db={async execute(sql,p=[]){
    if(sql.startsWith("SELECT c.id,c.name,c.email FROM v4_customer_sessions")){
      const u=p[0]===hash(ownerToken)?{id:1,name:"Owner",email:"owner@example.test"}:p[0]===hash(otherToken)?{id:2,name:"Other",email:"other@example.test"}:null;
      return [u?[u]:[]];
    }
    if(sql.startsWith("SELECT i.*,DATE_FORMAT"))return [String(p[0])==="4"&&p[1]===1?[record]:[]];
    if(sql.startsWith("SELECT *,DATE_FORMAT"))return [Number(p[0])===4?[record]:[]];
    if(sql.startsWith("SELECT * FROM v5_warehouses")||sql.startsWith("SELECT id,slug,name FROM products")||
       sql.startsWith("SELECT s.*")||sql.startsWith("SELECT m.*")||sql.startsWith("SELECT o.id"))return [[]];
    throw Error("Unexpected query "+sql);
  }};
  const business={
    auth(req,res,next){const r=req.get("authorization");if(!r)return next(fail("Login required",401));req.user={id:9,role:r==="Bearer manager"?"manager":"viewer"};next();},
    managers(req,res,next){return req.user.role==="manager"?next():next(fail("Forbidden",403));}
  };
  const module=commerce(app,db,business);
  customer(app,db,business,module);
  app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));
  const server=app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.on("listening",resolve));
  const base="http://127.0.0.1:"+server.address().port;
  const get=(path,token)=>fetch(base+path,{headers:token?{Authorization:"Bearer "+token}:{}});
  try{
    assert.equal((await get("/api/v5/inventory")).status,401);
    assert.equal((await get("/api/v5/inventory","viewer")).status,403);
    assert.equal((await get("/api/v5/invoices/4/pdf","viewer")).status,403);
    assert.equal((await get("/api/v5/inventory","manager")).status,200);
    assert.equal((await get("/api/v5/invoices/4/pdf","manager")).status,200);
    assert.equal((await get("/api/customer/invoices/4/pdf")).status,401);
    assert.equal((await get("/api/customer/invoices/4/pdf",otherToken)).status,404);
    const pdf=await get("/api/customer/invoices/4/pdf",ownerToken);
    assert.equal(pdf.status,200);
    assert.equal(pdf.headers.get("content-type"),"application/pdf");
    assert.equal(pdf.headers.get("cache-control"),"private, no-store");
    assert.ok((await pdf.text()).startsWith("%PDF-1.4"));
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
