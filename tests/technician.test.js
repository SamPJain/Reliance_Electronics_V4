const {test}=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const technician=require("../technician");
const report=require("../service-report");
const customer=require("../customer");
const service=require("../service");
const fail=(message,status)=>Object.assign(Error(message),{status});
const noop=(_req,_res,next)=>next();
const staff={
  auth(req,res,next){
    const t=req.get("authorization");
    if(!t)return next(fail("Login required",401));
    req.user={id:9,role:t==="Bearer admin"?"admin":t==="Bearer manager"?"manager":"viewer"};next();
  },
  managers(req,res,next){["admin","manager"].includes(req.user.role)?next():next(fail("Forbidden",403))}
};
const techToken="a".repeat(64),otherTechToken="b".repeat(64),customerToken="c".repeat(64),otherCustomerToken="d".repeat(64);
const sampleDetails={work_performed:"Cleaned the equipment (housing), checked recorded observations.",findings:"Routine inspection",parts_used:"None",outcome:"Service completed",minutes:"30",followup:""};
const tech={id:1,display_name:"Technician A",email_address:"tech-a@example.test"};
const ticket={id:2,asset_id:5,customer_id:3,technician_id:1,service_status:"In progress",product_name:"Portable detector",serial_number:"SER-001",installation_site:"Test site",customer_name:"Test Customer",subject_line:"Routine inspection"};
const visit={...ticket,id:4,service_status:"Scheduled",scheduled_date:"2026-12-23",task_description:"Preventive maintenance"};
const snapshot=report.snapshot(ticket,"ticket",tech,report.reportDetails(sampleDetails),new Date("2026-12-23T10:00:00Z"));
const reportRow={id:6,asset_id:5,ticket_id:2,maintenance_id:null,snapshot,created_at:"2026-12-23"};

function harness(handler) {
  const app=express(),events=[];app.use(express.json());
  const execute=async(sql,p=[])=>{events.push({sql,p});return [await handler(sql,p)]};
  const db={execute,async getConnection(){return {execute,async beginTransaction(){events.push({tx:"begin"})},async commit(){events.push({tx:"commit"})},async rollback(){events.push({tx:"rollback"})},release(){}}}};
  const cp=customer(app,db,staff,{});
  const svc=service(app,db,staff,cp,{configured:()=>false});
  const module=technician(app,db,staff,cp,svc);
  app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));
  return {app,events,module};
}
async function withServer(app,fn){
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.on("listening",resolve));
  const base="http://127.0.0.1:"+server.address().port;
  const call=(path,token,method="GET",body)=>fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{await fn(call)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
const commonAuth=(sql,p)=>{
  if(sql.startsWith("SELECT t.id,t.display_name,t.email_address FROM v52_technician_sessions")){
    return p[0]===technician.hash(techToken)?[tech]:p[0]===technician.hash(otherTechToken)?[{id:2,display_name:"Technician B",email_address:"tech-b@example.test"}]:[];
  }
  if(sql.startsWith("SELECT c.id,c.name,c.email FROM v4_customer_sessions")){
    return p[0]===technician.hash(customerToken)?[{id:3,name:"Owner",email:"owner@example.test"}]:p[0]===technician.hash(otherCustomerToken)?[{id:4,name:"Other",email:"other@example.test"}]:[];
  }
  return undefined;
};
test("V5.2 creates four additive tables and excludes transient sessions from backup",async()=>{
  const ddl=[];
  const mounted=technician(express(),{async query(sql){ddl.push(sql)}},{auth:noop,managers:noop},{auth:noop},{});
  await mounted.init();
  assert.deepEqual(ddl.map(s=>s.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]),technician.tableNames);
  assert.equal(ddl.length,4);
  assert.deepEqual(technician.backupTables,["v52_technician_accounts","v52_service_reports","v52_field_activity"]);
  assert.match(ddl[0],/REFERENCES v51_technicians/);
  assert.match(ddl[1],/REFERENCES v52_technician_accounts/);
  assert.match(ddl[2],/REFERENCES v51_tickets/);
  assert.ok(ddl.every(q=>!(/\bDROP\b|\bTRUNCATE\b/i.test(q))));
});
test("V5.2 startup identifies failing schema table",async()=>{
  const mounted=technician(express(),{async query(sql){if(sql.includes("CREATE TABLE IF NOT EXISTS v52_service_reports"))throw Object.assign(Error("DDL failed"),{code:"ER_PARSE_ERROR"})}},{auth:noop,managers:noop},{auth:noop},{});
  await assert.rejects(mounted.init(),e=>e.startupStep==="V5.2 field service schema: v52_service_reports");
});
test("password hashing uses salt, rejects wrong credentials and malformed stored hashes",async()=>{
  const a=await technician.passwordHash("long-private-password"),b=await technician.passwordHash("long-private-password");
  assert.notEqual(a,b);assert.notEqual(a,"long-private-password");
  assert.equal(await technician.verifyPassword("long-private-password",a),true);
  assert.equal(await technician.verifyPassword("incorrect",a),false);
  assert.equal(await technician.verifyPassword("anything",null),false);
  assert.equal(await technician.verifyPassword("anything","malformed"),false);
});
test("report validation, snapshot authenticity and escaped multipage PDF",()=>{
  assert.throws(()=>report.reportDetails(null),/details/);
  assert.throws(()=>report.reportDetails({...sampleDetails,minutes:-1}),/minutes/);
  assert.throws(()=>report.reportDetails({...sampleDetails,outcome:"Follow-up recommended",followup:""}),/Follow-up/);
  assert.throws(()=>report.reportDetails({...sampleDetails,work_performed:""}),/required/);
  assert.equal(snapshot.customer.name,ticket.customer_name);
  assert.equal(snapshot.technician.name,tech.display_name);
  assert.equal(snapshot.minutes,30);
  assert.equal(snapshot.job_reference,"RE-SVC-000002");
  const pdf=report.reportPdf(reportRow).toString("ascii");
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.match(pdf,/RE-SR-000006/);
  assert.match(pdf,/\\\(housing\\\)/);
  const long=report.snapshot(ticket,"ticket",tech,report.reportDetails({...sampleDetails,work_performed:"x\n".repeat(900)}),new Date());
  assert.match(report.reportPdf({id:10,snapshot:long}).toString("ascii"),/\/Count [2-9][0-9]*/);
});
test("technician cannot close, reassign, or resolve directly from Assigned",()=>{
  assert.equal(technician.ticketTransition("Assigned","In progress"),"In progress");
  assert.equal(technician.ticketTransition("In progress","Resolved"),"Resolved");
  assert.throws(()=>technician.ticketTransition("Assigned","Resolved"),/assigned or in-progress/);
  assert.throws(()=>technician.ticketTransition("In progress","Closed"),/assigned or in-progress/);
  assert.throws(()=>technician.ticketTransition("Resolved","In progress"),/assigned or in-progress/);
});
test("manager invite is one-time, activation stores only hash, login creates hashed session, revocation invalidates access",async()=>{
  let account={password_hash:null,invite_hash:null},sessions=new Map();
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT id FROM v51_technicians"))return p[0]===1?[{id:1}]:[];
    if(sql.startsWith("INSERT INTO v52_technician_accounts")){account={password_hash:null,invite_hash:p[1]};return {affectedRows:1}}
    if(sql.startsWith("DELETE FROM v52_technician_sessions")){if(!sql.includes("expires_at<=NOW()"))sessions.clear();return {affectedRows:1}}
    if(sql.startsWith("SELECT technician_id FROM v52_technician_accounts"))return p[0]===account.invite_hash&&!account.password_hash?[{technician_id:1}]:[];
    if(sql.startsWith("UPDATE v52_technician_accounts SET password_hash=?")){if(p[2]!==account.invite_hash||account.password_hash)return {affectedRows:0};account={password_hash:p[0],invite_hash:null};return {affectedRows:1}}
    if(sql.startsWith("SELECT t.id,a.password_hash"))return p[0]===tech.email_address?[{id:1,password_hash:account.password_hash}]:[];
    if(sql.startsWith("SELECT password_hash FROM v52_technician_accounts"))return [{password_hash:account.password_hash}];
    if(sql.startsWith("INSERT INTO v52_technician_sessions")){sessions.set(p[0],p[1]);return {affectedRows:1}}
    if(sql.startsWith("SELECT t.id,t.display_name,t.email_address FROM v52_technician_sessions"))return sessions.has(p[0])&&account.password_hash?[tech]:[];
    if(sql.startsWith("UPDATE v52_technician_accounts SET password_hash=NULL")){account={password_hash:null,invite_hash:null};return {affectedRows:1}}
    if(sql.startsWith("INSERT INTO v3_audit"))return {affectedRows:1};
    if(sql.includes("WHERE t.technician_id=? ORDER BY"))return [];
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/v52/technician-accounts/1/invite","viewer","POST",{})).status,403);
    const invite=await call("/api/v52/technician-accounts/1/invite","manager","POST",{});
    assert.equal(invite.status,200);assert.match(invite.headers.get("cache-control"),/no-store/);
    const code=(await invite.json()).token;
    assert.equal(account.invite_hash,technician.hash(code));assert.notEqual(account.invite_hash,code);
    const login={email:tech.email_address,password:"long-private-password"};
    const activate={token:code,password:login.password};
    assert.equal((await call("/api/technician/activate",null,"POST",activate)).status,200);
    assert.equal((await call("/api/technician/activate",null,"POST",activate)).status,400);
    assert.notEqual(account.password_hash,login.password);
    assert.equal((await call("/api/technician/login",null,"POST",{...login,password:"bad"})).status,401);
    const authenticated=await call("/api/technician/login",null,"POST",login);
    assert.equal(authenticated.status,200);
    const token=(await authenticated.json()).token;
    assert.equal(sessions.has(technician.hash(token)),true);assert.equal(sessions.has(token),false);
    assert.equal((await call("/api/technician/dashboard",token)).status,200);
    assert.equal((await call("/api/v52/technician-accounts/1/revoke","manager","POST",{})).status,200);
    assert.equal((await call("/api/technician/dashboard",token)).status,401);
    assert.equal((await call("/api/technician/login",null,"POST",login)).status,401);
  });
});
test("dashboard requires technician session and scopes all three collections to current assignment",async()=>{
  const h=harness((sql,p)=>{
    const auth=commonAuth(sql,p);if(auth!==undefined)return auth;
    if(sql.includes("WHERE t.technician_id=? ORDER BY")){assert.equal(p.length,1);return p[0]===1?[ticket]:[]}
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/technician/dashboard")).status,401);
    assert.equal((await call("/api/technician/dashboard",customerToken)).status,401);
    const r=await call("/api/technician/dashboard",techToken);
    assert.equal(r.status,200);assert.match(r.headers.get("cache-control"),/no-store/);
    const d=await r.json();assert.equal(d.tickets.length,1);
    const other=await (await call("/api/technician/dashboard",otherTechToken)).json();
    assert.equal(other.tickets.length,0);assert.equal(other.visits.length,0);assert.equal(other.events.length,0);
  });
});
test("ticket resolution atomically generates report, updates history, enqueues email and records technician action",async()=>{
  let status="In progress";
  const h=harness((sql,p)=>{
    const auth=commonAuth(sql,p);if(auth!==undefined)return auth;
    if(sql.includes("FROM v51_tickets t")&&sql.includes("FOR UPDATE")){assert.match(sql,/t.id=\? AND t.technician_id=\? FOR UPDATE/);return p[0]===2&&p[1]===1?[{...ticket,service_status:status}]:[]}
    if(sql.startsWith("SELECT id,display_name FROM v51_technicians"))return [tech];
    if(sql.startsWith("SELECT s.technician_id FROM v52_technician_sessions"))return [{technician_id:1}];
    if(sql.startsWith("INSERT INTO v52_service_reports")){
      assert.deepEqual(p.slice(0,4),[5,1,2,null]);const s=JSON.parse(p[4]);
      assert.equal(s.technician.name,tech.display_name);assert.equal(s.customer.name,ticket.customer_name);return {insertId:6};
    }
    if(sql.startsWith("UPDATE v51_tickets SET")){assert.equal(p[0],"Resolved");status=p[0];return {affectedRows:1}}
    if(sql.startsWith("INSERT INTO v51_ticket_events")){assert.deepEqual(p,[2,"Resolved","Inspection completed"]);return {insertId:8}}
    if(sql.startsWith("INSERT INTO v51_notifications")){assert.deepEqual(p.slice(0,4),[3,"ticket:8","ticket",2]);assert.match(p[5],/RE-SR-000006/);return {affectedRows:1}}
    if(sql.startsWith("INSERT INTO v52_field_activity")){assert.deepEqual(p,[1,2,null,6,"Resolved"]);return {affectedRows:1}}
    throw Error("Unexpected SQL: "+sql);
  });
  const b={service_status:"Resolved",public_note:"Inspection completed",report:sampleDetails,technician_id:99,customer_id:999};
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/technician/tickets/2",otherTechToken,"PATCH",b)).status,404);
    assert.equal((await call("/api/technician/tickets/2",techToken,"PATCH",{...b,report:{}})).status,400);
    const ok=await call("/api/technician/tickets/2",techToken,"PATCH",b);
    assert.equal(ok.status,200);assert.equal((await ok.json()).report_id,6);
    assert.equal((await call("/api/technician/tickets/2",techToken,"PATCH",b)).status,409);
    assert.equal(h.events.filter(e=>e.sql?.startsWith("INSERT INTO v52_service_reports")).length,1);
    assert.equal(h.events.filter(e=>e.tx==="commit").length,1);assert.equal(h.events.filter(e=>e.tx==="rollback").length,3);
  });
});
test("revoked session during ticket mutation prevents writes after acquiring job lock",async()=>{
  const h=harness((sql,p)=>{
    const auth=commonAuth(sql,p);if(auth!==undefined)return auth;
    if(sql.includes("FROM v51_tickets t")&&sql.includes("FOR UPDATE"))return [ticket];
    if(sql.startsWith("SELECT id,display_name FROM v51_technicians"))return [tech];
    if(sql.startsWith("SELECT s.technician_id FROM v52_technician_sessions"))return [];
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/technician/tickets/2",techToken,"PATCH",{service_status:"Resolved",public_note:"Done",report:sampleDetails})).status,401);
    assert.equal(h.events.filter(e=>e.tx==="rollback").length,1);
    assert.equal(h.events.filter(e=>e.sql?.startsWith("INSERT")).length,0);
  });
});
test("maintenance completion generates one report and queues completion; unassigned and repeated completion blocked",async()=>{
  let status="Scheduled";
  const h=harness((sql,p)=>{
    const auth=commonAuth(sql,p);if(auth!==undefined)return auth;
    if(sql.includes("FROM v51_maintenance t")&&sql.includes("FOR UPDATE"))return p[0]===4&&p[1]===1?[{...visit,service_status:status}]:[];
    if(sql.startsWith("SELECT id,display_name FROM v51_technicians"))return [tech];
    if(sql.startsWith("SELECT s.technician_id FROM v52_technician_sessions"))return [{technician_id:1}];
    if(sql.startsWith("INSERT INTO v52_service_reports")){assert.deepEqual(p.slice(0,4),[5,1,null,4]);return {insertId:7}}
    if(sql.startsWith("UPDATE v51_maintenance SET")){status="Completed";return {affectedRows:1}}
    if(sql.startsWith("INSERT INTO v51_notifications")){assert.deepEqual(p.slice(0,4),[3,"visit-complete:7","visit-complete",4]);return {affectedRows:1}}
    if(sql.startsWith("INSERT INTO v52_field_activity")){assert.deepEqual(p,[1,null,4,7,"Completed"]);return {affectedRows:1}}
    throw Error("Unexpected SQL: "+sql);
  });
  const b={public_note:"Maintenance completed",report:sampleDetails};
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/technician/maintenance/4/complete",otherTechToken,"POST",b)).status,404);
    assert.equal((await call("/api/technician/maintenance/4/complete",techToken,"POST",b)).status,200);
    assert.equal((await call("/api/technician/maintenance/4/complete",techToken,"POST",b)).status,409);
    assert.equal(h.events.filter(e=>e.sql?.startsWith("INSERT INTO v52_service_reports")).length,1);
  });
});
test("report list and PDF use distinct manager, customer and technician access scopes",async()=>{
  const h=harness((sql,p)=>{
    const auth=commonAuth(sql,p);if(auth!==undefined)return auth;
    if(sql.includes("FROM v52_service_reports r")){
      const detail=sql.includes("WHERE r.id=?"),args=detail?p.slice(1):p;
      if(detail&&p[0]!==6)return [];
      if(sql.includes("a.customer_id=?"))return args[0]===3?[reportRow]:[];
      if(sql.includes("r.technician_id=?")){assert.match(sql,/t.technician_id=\? OR m.technician_id=\?/);return args.every(x=>x===1)?[reportRow]:[];}
      return [reportRow];
    }
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    assert.equal((await call("/api/v52/reports","viewer")).status,403);
    assert.equal((await call("/api/v52/reports/6/pdf","manager")).status,200);
    assert.equal((await call("/api/customer/service/reports/6/pdf",otherCustomerToken)).status,404);
    assert.equal((await call("/api/technician/reports/6/pdf",otherTechToken)).status,404);
    assert.equal((await call("/api/technician/reports/6/pdf",customerToken)).status,401);
    const r=await call("/api/customer/service/reports/6/pdf",customerToken);
    assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"application/pdf");assert.match(r.headers.get("cache-control"),/no-store/);
    assert.ok((await r.text()).startsWith("%PDF-1.4"));
    assert.equal((await (await call("/api/technician/reports",otherTechToken)).json()).length,0);
    assert.equal((await (await call("/api/technician/reports",techToken)).json()).length,1);
  });
});
test("deactivation of technician invalidates portal sessions in the same transaction",async()=>{
  const h=harness((sql,p)=>{
    if(sql.startsWith("SELECT id FROM v51_technicians"))return [{id:1}];
    if(sql.startsWith("UPDATE v51_technicians SET is_active")){assert.deepEqual(p,[0,1]);return {affectedRows:1};}
    if(sql.startsWith("DELETE FROM v52_technician_sessions")){assert.deepEqual(p,[1]);return {affectedRows:1};}
    if(sql.startsWith("INSERT INTO v3_audit"))return {affectedRows:1};
    throw Error("Unexpected SQL: "+sql);
  });
  await withServer(h.app,async call=>{
    const r=await call("/api/v51/technicians/1","manager","PATCH",{is_active:false});
    assert.equal(r.status,200);
    assert.equal(h.events.filter(e=>e.tx==="commit").length,1);
  });
});
