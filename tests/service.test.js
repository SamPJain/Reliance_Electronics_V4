const {test}=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const crypto=require("node:crypto");
const service=require("../service");
const customer=require("../customer");
const fail=(message,status)=>Object.assign(Error(message),{status});
const noop=(_req,_res,next)=>next();
const hash=t=>crypto.createHash("sha256").update(t).digest("hex");
const token="a".repeat(64),other="b".repeat(64);
const managerAuth={
  auth(req,res,next){
    const raw=req.get("authorization");
    if(!raw)return next(fail("Login required",401));
    req.user={id:7,role:raw==="Bearer admin"?"admin":raw==="Bearer manager"?"manager":"viewer"};next();
  },
  managers(req,res,next){return ["admin","manager"].includes(req.user.role)?next():next(fail("Forbidden",403));}
};

test("service schema is additive and follows foreign-key/backup dependency order",async()=>{
  const queries=[];
  const mounted=service(express(),{async query(sql){queries.push(sql);}}, {auth:noop,managers:noop},{auth:noop});
  await mounted.init();
  assert.deepEqual(queries.map(q=>q.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]),service.backupTables);
  assert.equal(queries.length,7);
  assert.match(queries[1],/REFERENCES v4_customers/);
  assert.match(queries[3],/REFERENCES v51_assets/);
  assert.match(queries[4],/REFERENCES v51_tickets/);
  assert.match(queries[6],/event_key VARCHAR\(160\) NOT NULL UNIQUE/);
  assert.ok(queries.every(q=>q.endsWith("ENGINE=InnoDB")&&!/\bDROP\b|\bTRUNCATE\b/i.test(q)));
  assert.equal(queries.filter(q=>q.includes("CREATE TABLE IF NOT EXISTS")).length,7);
});
test("service initialization error identifies its exact table",async()=>{
  const mounted=service(express(),{async query(sql){if(sql.includes("CREATE TABLE IF NOT EXISTS v51_amc"))throw Object.assign(Error("parse failed"),{code:"ER_PARSE_ERROR"});}}, {auth:noop,managers:noop},{auth:noop});
  await assert.rejects(mounted.init(),e=>e.code==="ER_PARSE_ERROR"&&e.startupStep==="V5.1 service schema: v51_amc");
});
test("validate purchase/warranty coverage, actual calendar dates and reminder window",()=>{
  assert.deepEqual(service.assetDates({purchase_on:"2026-01-01",warranty_start:"2026-01-01",warranty_end:"2027-01-01"}),["2026-01-01","2026-01-01","2027-01-01"]);
  assert.deepEqual(service.assetDates({purchase_on:"2026-01-01"}),["2026-01-01",null,null]);
  assert.throws(()=>service.assetDates({purchase_on:"2026-01-01",warranty_end:"2027-01-01"}),/start and end/);
  assert.throws(()=>service.assetDates({purchase_on:"2026-01-01",warranty_start:"2025-01-01",warranty_end:"2027-01-01"}),/before purchase/);
  assert.throws(()=>service.date("2026-02-29","day"),/Invalid day/);
  assert.equal(service.date("2028-02-29","day"),"2028-02-29");
  assert.throws(()=>service.range("2027-01-01","2026-01-01","AMC"),/valid AMC/);
  assert.equal(service.reminderDays("7"),7);assert.equal(service.reminderDays("999"),30);
});
test("ticket state machine requires technician, public note, and clears resolved timestamp on reopening",()=>{
  const open={service_status:"Open",resolved_at:null};
  assert.throws(()=>service.ticketUpdate(open,{service_status:"Resolved",technician_id:2,public_note:"done"}),/transition/);
  assert.throws(()=>service.ticketUpdate(open,{service_status:"Assigned",public_note:"assigned"}),/technician/);
  assert.throws(()=>service.ticketUpdate(open,{service_status:"Assigned",technician_id:2,public_note:" "}),/required/);
  assert.deepEqual(service.ticketUpdate(open,{service_status:"Assigned",technician_id:"2",public_note:"assigned"}),{status:"Assigned",technician:2,note:"assigned",resolved:null});
  const resolved=service.ticketUpdate({service_status:"In progress",resolved_at:null},{service_status:"Resolved",technician_id:2,public_note:"repaired"});
  assert.equal(resolved.resolved,true);
  const at=new Date();
  assert.equal(service.ticketUpdate({service_status:"Resolved",resolved_at:at},{service_status:"Closed",technician_id:2,public_note:"closed"}).resolved,at);
  assert.equal(service.ticketUpdate({service_status:"Closed",resolved_at:at},{service_status:"Open",technician_id:"",public_note:"reopened"}).resolved,null);
});
function harness(handler) {
  const events=[],app=express();app.use(express.json());
  const execute=async(sql,p=[])=>{events.push({sql,p});return [await handler(sql,p)];};
  const db={execute,async getConnection(){return {execute,async beginTransaction(){events.push({tx:"begin"});},async commit(){events.push({tx:"commit"});},async rollback(){events.push({tx:"rollback"});},release(){}}}};
  const cp=customer(app,db,managerAuth,{});
  const module=service(app,db,managerAuth,cp,{configured:()=>false});
  app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));
  return {app,events,module};
}
async function withServer(app,fn) {
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.on("listening",resolve));
  const base="http://127.0.0.1:"+server.address().port;
  const call=async(path,token,method="GET",body)=>fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{await fn(call);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test("customer endpoints require session and scope every service collection to its owner",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT c.id,c.name,c.email FROM v4_customer_sessions"))return p[0]===hash(token)?[{id:1,name:"Owner",email:"owner@example.test"}]:p[0]===hash(other)?[{id:2,name:"Other",email:"other@example.test"}]:[];
    if(sql.includes("FROM v51_")&&sql.includes("JOIN")){assert.match(sql,/WHERE a.customer_id=\?/);assert.equal(p.length,1);return p[0]===1?[{id:1}]:[];}
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/customer/service")).status,401);
    const owner=await call("/api/customer/service",token),r=await owner.json();
    assert.equal(owner.status,200);assert.match(owner.headers.get("cache-control"),/no-store/);
    assert.equal(r.assets.length,1);assert.equal(r.tickets.length,1);assert.equal(r.events.length,1);assert.equal(r.contracts.length,1);assert.equal(r.maintenance.length,1);
    assert.ok(!("technicians" in r)&&!("queue" in r));
    const second=await (await call("/api/customer/service",other)).json();assert.ok(Object.values(second).every(v=>v.length===0));
    assert.equal((await call("/api/v51/manage","viewer")).status,403);
    assert.equal((await call("/api/v51/manage")).status,401);
  });
});
test("only equipment owner can create ticket; ticket event and notification committed together",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT c.id,c.name,c.email FROM v4_customer_sessions"))return p[0]===hash(token)?[{id:1,name:"Owner",email:"owner@example.test"}]:[{id:2,name:"Other",email:"other@example.test"}];
    if(sql.startsWith("SELECT a.id,a.customer_id")){assert.match(sql,/AND a.customer_id=\? FOR UPDATE/);return p[0]===9&&p[1]===1?[{id:9,customer_id:1,product_id:3}]:[];}
    if(sql.startsWith("INSERT INTO v51_tickets"))return {insertId:12};
    if(sql.startsWith("INSERT INTO v51_ticket_events"))return {insertId:22};
    if(sql.startsWith("INSERT INTO v51_notifications")){assert.deepEqual(p.slice(0,4),[1,"ticket:22","ticket",12]);return {affectedRows:1};}
    throw Error("Unexpected SQL: "+sql);
  });
  const body={asset_id:9,subject_line:"Service needed",description_text:"Equipment is not working",category_name:"Repair",priority_name:"Normal",customer_id:1};
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/customer/service/tickets",other,"POST",body)).status,404);
    assert.equal(h.events.filter(e=>e.sql?.startsWith("INSERT INTO v51_tickets")).length,0);
    const r=await call("/api/customer/service/tickets",token,"POST",body);
    assert.equal(r.status,201);assert.deepEqual(await r.json(),{id:12,reference:"RE-SVC-000012"});
    assert.equal(h.events.filter(e=>e.tx==="rollback").length,1);
    assert.equal(h.events.filter(e=>e.tx==="commit").length,1);
    assert.equal((await call("/api/customer/service/tickets",token,"POST",{...body,category_name:"invalid"})).status,400);
  });
});
test("manager ticket assignment writes status history, audit and queued email; viewer blocked",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT t.*,a.customer_id"))return [{id:12,customer_id:1,asset_id:9,service_status:"Open",priority_name:"Normal",technician_id:null,resolved_at:null}];
    if(sql.startsWith("SELECT id FROM v51_technicians"))return p[0]===4?[{id:4}]:[];
    if(sql.startsWith("UPDATE v51_tickets")){assert.deepEqual(p,["Assigned",4,"High",null,12]);return {affectedRows:1};}
    if(sql.startsWith("INSERT INTO v51_ticket_events")){assert.deepEqual(p,[12,7,"Assigned","Technician assigned"]);return {insertId:23};}
    if(sql.startsWith("INSERT INTO v51_notifications")){assert.deepEqual(p.slice(0,4),[1,"ticket:23","ticket",12]);return {affectedRows:1};}
    if(sql.startsWith("INSERT INTO v3_audit"))return {affectedRows:1};
    throw Error("Unexpected SQL: "+sql);
  });
  const body={service_status:"Assigned",technician_id:4,priority_name:"High",public_note:"Technician assigned"};
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/v51/tickets/12","viewer","PATCH",body)).status,403);
    assert.equal((await call("/api/v51/tickets/12","manager","PATCH",{...body,technician_id:99})).status,404);
    assert.equal((await call("/api/v51/tickets/12","manager","PATCH",body)).status,200);
    assert.equal(h.events.filter(e=>e.tx==="commit").length,1);
    assert.equal(h.events.filter(e=>e.tx==="rollback").length,1);
  });
});
test("AMC overlap and linking equipment to other customer's order are rejected transactionally",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT a.id,a.customer_id"))return [{id:9,customer_id:1,product_id:3}];
    if(sql.startsWith("SELECT id FROM v51_amc WHERE asset_id="))return [{id:3}];
    if(sql.startsWith("SELECT id FROM v4_customers"))return [{id:1}];
    if(sql.startsWith("SELECT id FROM products"))return [{id:3}];
    if(sql.startsWith("SELECT id FROM v4_orders")){assert.deepEqual(p,[10,1]);return [];}
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    const c=await call("/api/v51/contracts","manager","POST",{asset_id:9,contract_reference:"AMC-2",coverage_start:"2026-01-01",coverage_end:"2027-01-01"});
    assert.equal(c.status,409);
    const a=await call("/api/v51/assets","manager","POST",{customer_id:1,product_id:3,order_id:10,serial_number:"RE-123",purchase_on:"2026-01-01"});
    assert.equal(a.status,404);
    assert.equal(h.events.filter(e=>e.tx==="rollback").length,2);
    assert.equal(h.events.filter(e=>e.sql?.startsWith("INSERT")).length,0);
  });
});
test("maintenance scheduling checks the chosen AMC covers the equipment and visit date",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT a.id,a.customer_id"))return [{id:9,customer_id:1,product_id:3}];
    if(sql.startsWith("SELECT id FROM v51_amc WHERE id=")){assert.deepEqual(p,[2,9,"2027-02-01","2027-02-01"]);return [];}
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    const r=await call("/api/v51/maintenance","manager","POST",{asset_id:9,amc_id:2,scheduled_for:"2027-02-01",task_description:"Annual inspection"});
    assert.equal(r.status,404);assert.equal(h.events.filter(e=>e.tx==="rollback").length,1);
  });
});
test("notification worker deduplicates reminders, leases atomically, skips stale coverage and reports API failures",async()=>{
  const old=process.env.SERVICE_NOTIFICATIONS_ENABLED;process.env.SERVICE_NOTIFICATIONS_ENABLED="true";
  const statements=[],sent=[];
  const jobs=[
    {id:1,customer_id:1,source_kind:"ticket",source_id:8,subject_line:"Ticket update",message_text:"Status"},
    {id:2,customer_id:1,source_kind:"warranty",source_id:3,due_date:"2027-01-01",subject_line:"Stale warranty",message_text:"Due"},
    {id:3,customer_id:1,source_kind:"amc",source_id:4,due_date:"2027-01-01",subject_line:"AMC renewal",message_text:"Due"},
    {id:4,customer_id:1,source_kind:"ticket",source_id:10,subject_line:"Already leased"}
  ];
  const db={async execute(sql,p){
    statements.push({sql,p});
    if(sql.startsWith("INSERT INTO v51_notifications")){assert.match(sql,/NOT EXISTS/);assert.match(sql,/ON DUPLICATE KEY UPDATE/);return [{affectedRows:1}];}
    if(sql.startsWith("SELECT n.*"))return [jobs];
    if(sql.startsWith("UPDATE v51_notifications SET queue_status='Sending'"))return [{affectedRows:p[1]===4?0:1}];
    if(sql.startsWith("SELECT email,active"))return [[{email:"owner@example.test",active:1}]];
    if(sql.startsWith("SELECT id FROM v51_assets"))return [[]];
    if(sql.startsWith("SELECT r.id FROM v51_amc"))return [[{id:4}]];
    if(sql.startsWith("UPDATE v51_notifications"))return [{affectedRows:1}];
    throw Error("Unexpected SQL: "+sql);
  }};
  const mail={configured:()=>true,async sendMail(p){sent.push(p);if(p.subject==="AMC renewal")throw Object.assign(Error("test failure"),{code:"RESEND_HTTP_503"});}};
  try {
    const mounted=service(express(),db,{auth:noop,managers:noop},{auth:noop},mail);
    await mounted.tick();
    assert.equal(statements.filter(s=>s.sql.startsWith("INSERT INTO v51_notifications")).length,3);
    assert.equal(sent.length,2);
    assert.deepEqual(sent.map(x=>x.subject),["Ticket update","AMC renewal"]);
    const finishes=statements.filter(s=>s.sql.startsWith("UPDATE v51_notifications SET queue_status=?"));
    assert.deepEqual(finishes.map(s=>s.p[0]),["Accepted","Skipped"]);
    assert.equal(statements.find(s=>s.sql.includes("IF(attempt_count>=5")).p[0],"RESEND_HTTP_503");
    process.env.SERVICE_NOTIFICATIONS_ENABLED="false";await mounted.tick();assert.equal(sent.length,2);
    await mounted.stop();
  }finally{if(old===undefined)delete process.env.SERVICE_NOTIFICATIONS_ENABLED;else process.env.SERVICE_NOTIFICATIONS_ENABLED=old;}
});
