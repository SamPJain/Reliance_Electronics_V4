const {test}=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const procurement=require("../procurement");
const pdf=require("../procurement-pdf");
const noop=(_req,_res,next)=>next();
const fail=(m,s)=>Object.assign(Error(m),{status:s});
const staff={
  auth(req,res,next){const auth=req.get("authorization");if(!auth)return next(fail("Login required",401));req.user={id:9,role:auth==="Bearer manager"?"manager":auth==="Bearer admin"?"admin":"viewer"};next()},
  managers(req,res,next){["admin","manager"].includes(req.user.role)?next():next(fail("Forbidden",403))}
};
const supplier={id:1,company_name:"Test Supplier",contact_name:"Test Contact",email_address:"supplier@example.test",phone_number:"",address_text:"Test address",tax_reference:"",is_active:1};
const warehouse={id:1,name:"Test Warehouse",location:"Test location"};
const products={1:{id:1,name:"First detector"},2:{id:2,name:"Second detector"}};
const draft={supplier_id:1,warehouse_id:1,expected_on:"2027-01-10",terms_text:"Agreed terms",items:[{product_id:2,ordered_qty:4,unit_cost:"2.05"},{product_id:1,ordered_qty:10,unit_cost:"100.10"}],total_paise:1};
const key=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const receipt=(n,items,extra={})=>({request_key:key(n),delivery_reference:"CH-"+n,receipt_note:"Accepted goods",items,...extra});
function harness(options={}){
  let state={suppliers:{1:{...supplier}},orders:{},items:[],receipts:[],receiptItems:[],
    stocks:{"1:1":{on_hand:10,reserved:3,reorder_level:5},...(options.stocks||{})},movements:[],audit:[],next:1};
  let temp=null;const statements=[];
  const execute=async(sql,p=[])=>{
    statements.push({sql,p});const s=temp||state;const ret=r=>[r];
    if(sql.startsWith("SELECT * FROM v53_suppliers WHERE id=?"))return ret(s.suppliers[p[0]]?.is_active?[s.suppliers[p[0]]]:[]);
    if(sql.startsWith("SELECT id,name,location FROM v5_warehouses"))return ret(p[0]===1?[warehouse]:[]);
    if(sql.startsWith("SELECT id,name FROM products"))return ret(products[p[0]]?[products[p[0]]]:[]);
    if(sql.startsWith("INSERT INTO v53_purchase_orders")){
      const [supplier_id,warehouse_id,supplier_snapshot,buyer_snapshot,expected_on,terms_text,total_paise,created_by]=p;
      const id=s.next++;s.orders[id]={id,supplier_id,warehouse_id,supplier_snapshot,buyer_snapshot,expected_on,expected_date:expected_on,terms_text,total_paise,order_status:"Draft",created_by,created_date:"2026-12-23",issued_date:null};return ret({insertId:id});
    }
    if(sql.startsWith("INSERT INTO v53_purchase_items")){
      const [purchase_order_id,product_id,product_name,ordered_qty,unit_cost_paise]=p;
      const id=s.next++;s.items.push({id,purchase_order_id,product_id,product_name,ordered_qty,unit_cost_paise,received_qty:0});return ret({insertId:id});
    }
    if(sql.startsWith("INSERT INTO v3_audit")){s.audit.push(p);return ret({affectedRows:1})}
    if(sql.startsWith("SELECT * FROM v53_purchase_orders WHERE id=?"))return ret(s.orders[p[0]]?[s.orders[p[0]]]:[]);
    if(sql.startsWith("SELECT id,ordered_qty,unit_cost_paise FROM v53_purchase_items"))return ret(s.items.filter(i=>i.purchase_order_id===p[0]));
    if(sql.startsWith("UPDATE v53_purchase_orders SET order_status='Issued'")){
      Object.assign(s.orders[p[2]],{order_status:"Issued",supplier_snapshot:p[0],buyer_snapshot:p[1],issued_date:"2026-12-23"});return ret({affectedRows:1});
    }
    if(sql.startsWith("UPDATE v53_purchase_orders SET supplier_id=")){
      const [supplier_id,warehouse_id,supplier_snapshot,buyer_snapshot,expected_on,terms_text,total_paise,id]=p;
      Object.assign(s.orders[id],{supplier_id,warehouse_id,supplier_snapshot,buyer_snapshot,expected_on,expected_date:expected_on,terms_text,total_paise});return ret({affectedRows:1});
    }
    if(sql.startsWith("DELETE FROM v53_purchase_items")){s.items=s.items.filter(i=>i.purchase_order_id!==p[0]);return ret({affectedRows:1})}
    if(sql.startsWith("SELECT id,request_hash FROM v53_goods_receipts"))return ret(s.receipts.filter(r=>r.purchase_order_id===p[0]&&r.request_key===p[1]));
    if(sql.startsWith("SELECT * FROM v53_purchase_items WHERE purchase_order_id=?"))return ret(s.items.filter(i=>i.purchase_order_id===p[0]).sort((a,b)=>a.product_id-b.product_id));
    if(sql.startsWith("INSERT INTO v53_goods_receipts")){
      const [purchase_order_id,received_by,delivery_reference,receipt_note,request_key,request_hash]=p;
      if(s.receipts.some(r=>r.purchase_order_id===purchase_order_id&&r.delivery_reference.toLowerCase()===delivery_reference.toLowerCase()))throw Object.assign(Error("Duplicate"),{code:"ER_DUP_ENTRY"});
      const id=s.next++;s.receipts.push({id,purchase_order_id,received_by,delivery_reference,receipt_note,request_key,request_hash,received_date:"2026-12-23"});return ret({insertId:id});
    }
    if(sql.startsWith("INSERT INTO v5_stock(")){s.stocks[p.join(":")]??={on_hand:0,reserved:0,reorder_level:0};return ret({affectedRows:1})}
    if(sql.startsWith("SELECT on_hand,`reserved`"))return ret(s.stocks[p.join(":")]?[s.stocks[p.join(":")]]:[]);
    if(sql.startsWith("UPDATE v5_stock SET")){const [on_hand,reserved,reorder_level,w,product]=p;s.stocks[w+":"+product]={on_hand,reserved,reorder_level};return ret({affectedRows:1})}
    if(sql.startsWith("INSERT INTO v5_stock_movements")){s.movements.push(p);return ret({insertId:s.movements.length})}
    if(sql.startsWith("UPDATE v53_purchase_items SET received_qty")){s.items.find(i=>i.id===p[1]).received_qty+=p[0];return ret({affectedRows:1})}
    if(sql.startsWith("INSERT INTO v53_receipt_items")){s.receiptItems.push({receipt_id:p[0],purchase_item_id:p[1],received_qty:p[2]});return ret({affectedRows:1})}
    if(sql.startsWith("UPDATE v53_purchase_orders SET order_status=?,closed_at=IF")){s.orders[p[2]].order_status=p[0];return ret({affectedRows:1})}
    if(sql.startsWith("UPDATE v53_purchase_orders SET order_status=?,closed_at=NOW")){Object.assign(s.orders[p[2]],{order_status:p[0],closure_note:p[1]});return ret({affectedRows:1})}
    if(sql.startsWith("SELECT o.*,DATE_FORMAT")&&sql.includes("WHERE o.id=?"))return ret(s.orders[p[0]]?[s.orders[p[0]]]:[]);
    if(sql.startsWith("SELECT id,purchase_order_id,delivery_reference,receipt_note,DATE_FORMAT")&&sql.includes("WHERE id=?"))return ret(s.receipts.filter(r=>r.id===p[0]));
    if(sql.startsWith("SELECT r.received_qty,i.product_name"))return ret(s.receiptItems.filter(r=>r.receipt_id===p[0]).map(r=>({...r,product_name:s.items.find(i=>i.id===r.purchase_item_id).product_name})));
    if(sql.startsWith("SELECT id FROM v53_suppliers WHERE"))return ret(s.suppliers[p[0]]?[s.suppliers[p[0]]]:[]);
    if(sql.startsWith("UPDATE v53_suppliers SET")){
      const [company_name,contact_name,email_address,phone_number,address_text,tax_reference,is_active,id]=p;
      Object.assign(s.suppliers[id],{company_name,contact_name,email_address,phone_number,address_text,tax_reference,is_active});return ret({affectedRows:1});
    }
    if(sql.startsWith("INSERT INTO v53_suppliers")){const id=s.next++;s.suppliers[id]={id,company_name:p[0],is_active:1};return ret({insertId:id})}
    throw Error("Unexpected SQL: "+sql);
  };
  const db={execute,async getConnection(){return {execute,async beginTransaction(){temp=structuredClone(state);statements.push({tx:"begin"})},async commit(){state=temp;temp=null;statements.push({tx:"commit"})},async rollback(){temp=null;statements.push({tx:"rollback"})},release(){}}}};
  const app=express();app.use(express.json());procurement(app,db,staff);
  app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));
  return {app,get state(){return state},statements};
}
async function withServer(h,fn){
  const server=h.app.listen(0,"127.0.0.1");await new Promise(resolve=>server.on("listening",resolve));
  const base="http://127.0.0.1:"+server.address().port+"/api/v53";
  const call=(path,method="GET",body,token="manager")=>fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{await fn(call)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
async function makeOrder(call,h,issue=true){
  const r=await call("/orders","POST",draft);assert.equal(r.status,201);const id=(await r.json()).id;
  if(issue)assert.equal((await call("/orders/"+id+"/issue","POST",{})).status,200);
  return {id,items:h.state.items.filter(i=>i.purchase_order_id===id)};
}
test("V5.3 schema creates five tables without dropping existing data",async()=>{
  const sql=[];const m=procurement(express(),{async query(q){sql.push(q)}},{auth:noop,managers:noop});
  await m.init();assert.deepEqual(sql.map(q=>q.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]),procurement.backupTables);
  assert.equal(sql.length,5);assert.ok(sql.every(q=>!(/\bDROP\b|\bTRUNCATE\b/i.test(q))));
  assert.match(sql[1],/REFERENCES v5_warehouses/);assert.match(sql[2],/REFERENCES products/);
  assert.match(sql[3],/UNIQUE \(purchase_order_id,request_key\)/);assert.match(sql[3],/UNIQUE \(purchase_order_id,delivery_reference\)/);
});
test("V5.3 startup failure identifies the actual table",async()=>{
  const m=procurement(express(),{async query(q){if(q.includes("v53_goods_receipts"))throw Object.assign(Error("DDL error"),{code:"ER_PARSE_ERROR"})}},{auth:noop,managers:noop});
  await assert.rejects(m.init(),e=>e.startupStep==="V5.3 procurement schema: v53_goods_receipts");
});
test("money and draft validation uses exact paise arithmetic and ignores client totals",()=>{
  assert.equal(procurement.costPaise("100.10"),10010);assert.equal(procurement.costPaise("0.05"),5);
  for(const invalid of ["1e2","-1","3.123","10000001","",100.1])assert.throws(()=>procurement.costPaise(invalid));
  const d=procurement.draftValues(draft);assert.equal(d.total_paise,100920);assert.deepEqual(d.items.map(i=>i.product_id),[1,2]);
  assert.throws(()=>procurement.draftValues({...draft,expected_on:"2026-02-29"}),/date/);
  assert.throws(()=>procurement.draftValues({...draft,items:[draft.items[0],draft.items[0]]}),/only once/);
});
test("receipt validation canonicalizes request hash, rejects duplicate and invalid quantities",()=>{
  const a=receipt(1,[{item_id:4,received_qty:"2"},{item_id:3,received_qty:1}]);
  const b={...a,items:[...a.items].reverse()};
  assert.equal(procurement.receiptValues(a).request_hash,procurement.receiptValues(b).request_hash);
  assert.throws(()=>procurement.receiptValues({...a,request_key:"invalid"}),/key/);
  assert.throws(()=>procurement.receiptValues({...a,items:[a.items[0],a.items[0]]}),/Duplicate/);
  assert.throws(()=>procurement.receiptValues({...a,items:[{item_id:4,received_qty:0}]}),/quantity/);
});
test("draft and supplier edits, issue snapshots and manager-only permissions",async()=>{
  const h=harness();
  await withServer(h,async call=>{
    assert.equal((await call("/orders","POST",draft,null)).status,401);
    assert.equal((await call("/orders","POST",draft,"viewer")).status,403);
    const {id}=await makeOrder(call,h,false);
    assert.equal(h.state.orders[id].total_paise,100920);
    assert.equal((await call("/orders/"+id+"/receipts","POST",receipt(1,[{item_id:h.state.items[0].id,received_qty:1}]))).status,409);
    const edited={...draft,items:[{product_id:1,ordered_qty:2,unit_cost:"3.25"}]};
    assert.equal((await call("/orders/"+id,"PUT",edited)).status,200);
    assert.equal(h.state.orders[id].total_paise,650);
    assert.equal((await call("/suppliers/1","PATCH",{...supplier,company_name:"Updated Supplier",is_active:true})).status,200);
    assert.equal((await call("/orders/"+id+"/issue","POST",{})).status,200);
    assert.equal(JSON.parse(h.state.orders[id].supplier_snapshot).company_name,"Updated Supplier");
    assert.equal((await call("/orders/"+id,"PUT",edited)).status,409);
    assert.equal((await call("/orders/"+id+"/issue","POST",{})).status,409);
    assert.equal((await call("/suppliers/1","PATCH",{...supplier,company_name:"Later Name",is_active:false})).status,200);
    assert.equal(JSON.parse(h.state.orders[id].supplier_snapshot).company_name,"Updated Supplier");
    assert.equal((await call("/orders","POST",draft)).status,404);
  });
});
test("partial and complete goods receipts use existing stock ledger; idempotent retry cannot add stock twice",async()=>{
  const h=harness();
  await withServer(h,async call=>{
    const {id,items}=await makeOrder(call,h);const a=items[0],b=items[1],route="/orders/"+id+"/receipts";
    const first=receipt(1,[{item_id:a.id,received_qty:4},{item_id:b.id,received_qty:4}]);
    const r=await call(route,"POST",first);
    assert.equal(r.status,201);const response=await r.json();assert.equal(response.status,"Partially received");
    assert.deepEqual(h.state.stocks["1:1"],{on_hand:14,reserved:3,reorder_level:5});
    assert.deepEqual(h.state.stocks["1:2"],{on_hand:4,reserved:0,reorder_level:0});
    assert.equal(h.state.movements.length,2);
    assert.match(h.state.movements[0][4],/RE-PO-.*RE-GRN-/);
    const replay=await call(route,"POST",first);assert.equal(replay.status,200);assert.equal((await replay.json()).id,response.id);
    assert.equal(h.state.movements.length,2);
    assert.equal((await call(route,"POST",{...first,receipt_note:"different"})).status,409);
    assert.equal((await call(route,"POST",receipt(2,[{item_id:a.id,received_qty:7}]))).status,409);
    assert.equal((await call(route,"POST",receipt(2,[{item_id:a.id,received_qty:1}],{delivery_reference:first.delivery_reference}))).status,409);
    const final=receipt(3,[{item_id:a.id,received_qty:6}]);const full=await call(route,"POST",final);
    assert.equal(full.status,201);assert.equal((await full.json()).status,"Received");
    assert.equal(h.state.stocks["1:1"].on_hand,20);assert.equal(h.state.stocks["1:1"].reserved,3);
    assert.equal(h.state.movements.length,3);assert.equal(h.state.receipts.length,2);
    assert.equal((await call(route,"POST",final)).status,200);
    assert.equal((await call(route,"POST",receipt(4,[{item_id:a.id,received_qty:1}]))).status,409);
    assert.equal((await call("/orders/"+id+"/close","POST",{reason:"Cancel"})).status,409);
    assert.equal(h.state.movements.length,3);
  });
});
test("receipt transaction rolls back prior line, new GRN, quantities and ledger when later stock mutation fails",async()=>{
  const h=harness({stocks:{"1:2":{on_hand:1000000000,reserved:0,reorder_level:0}}});
  await withServer(h,async call=>{
    const {id,items}=await makeOrder(call,h),before=structuredClone(h.state);
    const r=await call("/orders/"+id+"/receipts","POST",receipt(1,items.map(i=>({item_id:i.id,received_qty:1}))));
    assert.equal(r.status,409);assert.deepEqual(h.state,before);
    assert.equal(h.statements.filter(x=>x.tx==="rollback").length,1);
  });
});
test("partial closure preserves accepted inventory; further receipts blocked",async()=>{
  const h=harness();
  await withServer(h,async call=>{
    const {id,items}=await makeOrder(call,h),route="/orders/"+id+"/receipts";
    const v=receipt(1,[{item_id:items[0].id,received_qty:2}]);
    assert.equal((await call(route,"POST",v)).status,201);
    const r=await call("/orders/"+id+"/close","POST",{reason:"Supplier cannot deliver balance"});
    assert.equal(r.status,200);assert.equal((await r.json()).status,"Closed short");
    assert.equal(h.state.stocks["1:1"].on_hand,12);assert.equal(h.state.movements.length,1);
    assert.equal((await call(route,"POST",receipt(2,[{item_id:items[0].id,received_qty:1}]))).status,409);
    assert.equal((await call(route,"POST",v)).status,200);
  });
});
test("PO and goods receipt PDF endpoints require managers; output unique references",async()=>{
  const h=harness();
  await withServer(h,async call=>{
    const {id,items}=await makeOrder(call,h),r=await call("/orders/"+id+"/receipts","POST",receipt(1,[{item_id:items[0].id,received_qty:2}]));
    const rid=(await r.json()).id;
    assert.equal((await call("/orders/"+id+"/pdf","GET",undefined,"viewer")).status,403);
    assert.equal((await call("/receipts/"+rid+"/pdf","GET",undefined,null)).status,401);
    const doc=await call("/orders/"+id+"/pdf");assert.equal(doc.status,200);assert.match(doc.headers.get("content-type"),/application\/pdf/);assert.match(doc.headers.get("cache-control"),/no-store/);
    assert.match(await doc.text(),new RegExp(pdf.poNumber(id)));
    const grn=await call("/receipts/"+rid+"/pdf");assert.equal(grn.status,200);assert.match(await grn.text(),new RegExp(pdf.grnNumber(rid)));
  });
});
test("PDF distinguishes draft, wraps long items and renders exact totals",()=>{
  const order={id:1,order_status:"Draft",supplier_snapshot:supplier,buyer_snapshot:{name:"Reliance Electronics",warehouse_name:"Warehouse"},total_paise:50000};
  const items=Array.from({length:50},(_,i)=>({product_name:"Product ("+i+") "+"X ".repeat(60),ordered_qty:1,unit_cost_paise:1000}));
  const raw=pdf.orderPdf(order,items).toString("ascii");
  assert.match(raw,/Draft - NOT ISSUED/);assert.match(raw,/RE-PO-000001/);assert.match(raw,/\/Count [2-9]/);
  assert.ok(raw.includes("500.00"));
});
test("procurement read model requires management role and excludes receipt idempotency hashes",async()=>{
  const app=express(),queries=[];
  app.use(express.json());
  procurement(app,{async execute(sql){
    queries.push(sql);
    if(sql.includes("DATE_FORMAT(CURRENT_DATE"))return [[{today:"2026-12-23"}]];
    if(sql.includes("FROM v53_goods_receipts")){
      assert.doesNotMatch(sql,/request_hash|request_key|SELECT \*/);
      return [[{id:1,purchase_order_id:1,delivery_reference:"DEMO",received_date:"2026-12-23"}]];
    }
    return [[]];
  }},staff);
  app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));
  await withServer({app},async call=>{
    assert.equal((await call("/manage","GET",undefined,"viewer")).status,403);
    assert.equal(queries.length,0);
    const r=await call("/manage");assert.equal(r.status,200);assert.match(r.headers.get("cache-control"),/no-store/);
    const d=await r.json();assert.equal(d.today,"2026-12-23");assert.equal(d.receipts.length,1);
    assert.deepEqual(Object.keys(d),["suppliers","warehouses","products","stocks","orders","items","receipts","receipt_items","today"]);
  });
});
test("cancelling unreceived issued purchase order does not change stock",async()=>{
  const h=harness();
  await withServer(h,async call=>{
    const {id,items}=await makeOrder(call,h),before=structuredClone(h.state.stocks);
    const r=await call("/orders/"+id+"/close","POST",{reason:"Order no longer required"});assert.equal(r.status,200);assert.equal((await r.json()).status,"Cancelled");
    assert.deepEqual(h.state.stocks,before);assert.equal(h.state.movements.length,0);
    assert.equal((await call("/orders/"+id+"/receipts","POST",receipt(1,[{item_id:items[0].id,received_qty:1}]))).status,409);
  });
});
