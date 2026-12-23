const { test } = require("node:test");
const assert = require("node:assert/strict");
const {balanceAfter,allocationLines,reserveOrder,releaseOrder,dispatchOrder,issueInvoice,changeStock}=require("../commerce");
const {invoiceSnapshot,invoicePdf,invoiceNumber}=require("../invoice");
const quote={order_id:1,quote_id:7,customer:{name:"Test Customer",company:"Test Company",email:"test@example.test"},items:[
  {name:"Hand-held detector",qty:2,price:100000,product_id:1},{name:"Service",qty:1,price:30000}
],subtotal:230000,discount:10000,tax:39600,total:259600};
function setup(items=quote.items){
  const state={orders:{1:{id:1,status:"Processing",items}},stocks:{"1:1":{on_hand:10,reserved:0,reorder_level:3},"1:2":{on_hand:1,reserved:0,reorder_level:1}},allocation:null,movements:[],invoices:[]};
  let t;
  const c={
    async execute(sql,p){
      if(sql.startsWith("SELECT o.id,o.status"))return [[t.orders[p[0]]].filter(Boolean)];
      if(sql.startsWith("SELECT * FROM v5_order_allocations"))return [[t.allocation].filter(Boolean)];
      if(sql.startsWith("SELECT id FROM v5_warehouses"))return [Number(p[0])===1?[{id:1}]:[]];
      if(sql.startsWith("SELECT on_hand,`reserved`"))return [[t.stocks[p.join(":")]].filter(Boolean)];
      if(sql.startsWith("UPDATE v5_stock SET")){
        const [on_hand,reserved,reorder_level,w,product]=p;t.stocks[w+":"+product]={on_hand,reserved,reorder_level};return [{affectedRows:1}];
      }
      if(sql.startsWith("INSERT INTO v5_stock_movements")){t.movements.push(p);return [{insertId:t.movements.length}];}
      if(sql.startsWith("INSERT INTO v5_order_allocations")){assert.match(sql,/\`lines\`/);t.allocation={order_id:p[0],warehouse_id:p[1],lines:p[2],status:"Reserved"};return [{affectedRows:1}];}
      if(sql.startsWith("UPDATE v5_order_allocations SET warehouse_id")){assert.match(sql,/\`lines\`/);t.allocation={order_id:p[2],warehouse_id:p[0],lines:p[1],status:"Reserved"};return [{affectedRows:1}];}
      if(sql.startsWith("UPDATE v5_order_allocations SET status=")){t.allocation.status=sql.includes("'Released'")?"Released":"Dispatched";return [{affectedRows:1}];}
      if(sql.startsWith("SELECT id FROM v5_invoices"))return [t.invoices.filter(i=>i.order_id===p[0])];
      if(sql.startsWith("SELECT o.id order_id,q.id quote_id"))return [[quote]];
      if(sql.startsWith("INSERT INTO v5_invoices")){t.invoices.push({id:1,order_id:p[0],snapshot:JSON.parse(p[1])});return [{insertId:1}];}
      throw Error("Unexpected SQL: "+sql);
    }
  };
  return {state,async tx(fn){t=structuredClone(state);try{const r=await fn(c);Object.assign(state,t);return r;}finally{t=null;}}};
}
const args={orderId:1,warehouse:1,mappings:[1,null],user:9};
test("stock balance cannot become negative or consume reserved units via manual adjustments",()=>{
  assert.deepEqual(balanceAfter({on_hand:10,reserved:3},-7,0),{onHand:3,reserved:3});
  assert.throws(()=>balanceAfter({on_hand:10,reserved:3},-8,0),/Insufficient/);
  assert.throws(()=>balanceAfter({on_hand:10,reserved:0},0,11),/Insufficient/);
  assert.throws(()=>balanceAfter({on_hand:1,reserved:0},0,-1),/Insufficient/);
  assert.deepEqual(balanceAfter({on_hand:10,reserved:3},-3,-3),{onHand:7,reserved:0});
});
test("reservation quantities are aggregated from saved quotation, linked products cannot be remapped",()=>{
  const lines=[{name:"A",qty:2,product_id:5},{name:"B",qty:3},{name:"C",qty:1,product_id:5}];
  assert.deepEqual(allocationLines(lines,[5,5,5]),[{product_id:5,qty:6}]);
  assert.throws(()=>allocationLines(lines,[4,5,5]),/cannot be remapped/);
  assert.throws(()=>allocationLines(lines,[null,5,5]),/cannot be remapped/);
  assert.throws(()=>allocationLines(lines,[5]),/each quotation/);
  assert.throws(()=>allocationLines([{name:"Service",qty:1}],[null]),/at least one/);
  assert.deepEqual(allocationLines([{name:"Legacy",qty:3}],[2]),[{product_id:2,qty:3}]);
});
test("reserve, release, reserve again, then dispatch exactly once",async()=>{
  const db=setup();
  await db.tx(c=>reserveOrder(c,args));
  assert.equal(db.state.stocks["1:1"].on_hand,10);
  assert.equal(db.state.stocks["1:1"].reserved,2);
  await assert.rejects(db.tx(c=>reserveOrder(c,args)),/active stock reservation/);
  await db.tx(c=>releaseOrder(c,{orderId:1,user:9}));
  assert.equal(db.state.stocks["1:1"].reserved,0);
  await assert.rejects(db.tx(c=>dispatchOrder(c,1,9)),/Reserve catalogue/);
  await db.tx(c=>reserveOrder(c,args));
  await db.tx(c=>dispatchOrder(c,1,9));
  assert.deepEqual(db.state.stocks["1:1"],{on_hand:8,reserved:0,reorder_level:3});
  assert.equal(db.state.allocation.status,"Dispatched");
  await db.tx(c=>dispatchOrder(c,1,9));
  assert.equal(db.state.stocks["1:1"].on_hand,8);
  assert.equal(db.state.movements.length,4);
});
test("multi-product reservation rolls back all changes if the second stock line is insufficient",async()=>{
  const db=setup([{name:"First",qty:2,product_id:1},{name:"Second",qty:2,product_id:2}]);
  const original=structuredClone(db.state);
  await assert.rejects(db.tx(c=>reserveOrder(c,{...args,mappings:[1,2]})),/Insufficient/);
  assert.deepEqual(db.state,original);
});
test("linked catalogue orders require reservation; old unmapped orders continue without imaginary stock deduction",async()=>{
  const db=setup();
  await assert.rejects(db.tx(c=>dispatchOrder(c,1,9)),/Reserve catalogue/);
  const legacy=setup([{name:"Legacy line",qty:3}]);
  await legacy.tx(c=>dispatchOrder(c,1,9));
  assert.equal(legacy.state.movements.length,0);
  await legacy.tx(c=>reserveOrder(c,{...args,mappings:[1]}));
  await legacy.tx(c=>releaseOrder(c,{orderId:1,user:9}));
  await assert.rejects(legacy.tx(c=>dispatchOrder(c,1,9)),/Reserve catalogue/);
});
test("manual stock adjustment cannot deduct reserved stock; threshold-only adjustment preserves balances",async()=>{
  const db=setup();
  await db.tx(c=>reserveOrder(c,args));
  await assert.rejects(db.tx(c=>changeStock(c,{warehouse:1,product:1,hand:-9,reason:"adjustment",user:9})),/Insufficient/);
  await db.tx(c=>changeStock(c,{warehouse:1,product:1,reorder:5,reason:"threshold",user:9}));
  assert.deepEqual(db.state.stocks["1:1"],{on_hand:10,reserved:2,reorder_level:5});
  assert.equal(db.state.movements.length,1);
});
test("invoice snapshot retains exact integer money values and billing details; no client total accepted",()=>{
  const s=invoiceSnapshot(quote,{address:"Test billing address",gstin:"TEST",total:1},{INVOICE_SELLER_NAME:"Test Seller"});
  assert.equal(s.subtotal,230000);assert.equal(s.discount,10000);assert.equal(s.tax,39600);assert.equal(s.total,259600);
  assert.equal(s.items[0].amount,200000);assert.equal(s.customer.address,"Test billing address");assert.equal(s.seller.name,"Test Seller");
  assert.throws(()=>invoiceSnapshot({...quote,total:1}),/do not reconcile/);
  assert.throws(()=>invoiceSnapshot({...quote,discount:999999}),/do not reconcile/);
});
test("invoice is issued once per order and later billing input cannot overwrite the saved record",async()=>{
  const db=setup();
  assert.deepEqual(await db.tx(c=>issueInvoice(c,1,{address:"First"})),{id:1,created:true});
  assert.deepEqual(await db.tx(c=>issueInvoice(c,1,{address:"Different"})),{id:1,created:false});
  assert.equal(db.state.invoices.length,1);assert.equal(db.state.invoices[0].snapshot.customer.address,"First");
});
test("PDF includes correct labels, totals, number and valid PDF header; long invoices paginate",()=>{
  const snapshot=invoiceSnapshot(quote,{address:"Example (billing) \\ address"});
  const pdf=invoicePdf({id:1,issued_date:"2026-12-23",snapshot});
  assert.equal(invoiceNumber(1),"RE-INV-000001");
  const raw=pdf.toString("ascii");
  assert.ok(raw.startsWith("%PDF-1.4"));assert.ok(raw.includes("TOTAL \x28INR\x29: 2596.00".replace(/[()]/g,"\\$&")));
  assert.ok(raw.includes("RE-INV-000001"));
  const many=Array.from({length:50},(_,i)=>({name:"Long item "+i+" "+("X ".repeat(60)),qty:1,price:10000}));
  const long=invoiceSnapshot({...quote,items:many,subtotal:500000,discount:0,tax:0,total:500000});
  const pdf2=invoicePdf({id:2,issued_date:"2026-12-23",snapshot:long}).toString("ascii");
  assert.match(pdf2,/\/Count [2-9]/);
});
