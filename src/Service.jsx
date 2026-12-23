import React, { useEffect, useState } from "react";
import "./service.css";
import { TechnicianAccess, ServiceReports } from "./FieldService";

const statuses = ["Open", "Assigned", "In progress", "Resolved", "Closed"];
const transitions = {
  Open:["Open","Assigned","Closed"],
  Assigned:["Assigned","Open","In progress","Resolved","Closed"],
  "In progress":["In progress","Assigned","Resolved","Closed"],
  Resolved:["Resolved","In progress","Closed"],
  Closed:["Closed","Open"]
};
const priorities=["Normal","High","Urgent"];
const categories=["Repair","Maintenance","Installation","Warranty","Other"];
const empty={assets:[],contracts:[],tickets:[],events:[],maintenance:[],customers:[],products:[],orders:[],technicians:[],queue:[],failures:[]};
const labelTicket=id=>"RE-SVC-"+String(id).padStart(6,"0");
const formatTime=value=>value?new Date(value).toLocaleString("en-IN"):"—";
const eq=(a,b)=>String(a)===String(b);
const active=t=>Boolean(Number(t.is_active));
const ongoing=t=>!["Resolved","Closed"].includes(t.service_status);
const assetText=a=>a.product_name+" · "+a.serial_number;
const textDate=v=>v||"Not recorded";

async function request(path,token,method="GET",body) {
  const response=await fetch("/api"+path,{method,headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.message||"Unable to reach the service API. Check your sign-in and server.");
  return result;
}

function useService(token,path) {
  const [data,setData]=useState(empty),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[notice,setNotice]=useState("");
  const load=async()=>{const data=await request(path,token);setData({...empty,...data});setLoaded(true);};
  const run=async(fn,message="")=>{
    setBusy(true);setError("");setNotice("");
    try{await fn();if(message)setNotice(message);return true;}
    catch(e){setError(e.message);return false;}
    finally{setBusy(false);}
  };
  useEffect(()=>{
    let alive=true;
    setBusy(true);setError("");setNotice("");setLoaded(false);setData(empty);
    request(path,token).then(d=>{if(alive){setData({...empty,...d});setLoaded(true);}}).catch(e=>{if(alive)setError(e.message);}).finally(()=>{if(alive)setBusy(false);});
    return ()=>{alive=false;};
  },[path,token]);
  const save=async(p,method,body,message)=>{
    setBusy(true);setError("");setNotice("");
    try{
      await request(p,token,method,body);
      setNotice(message);
      // A refresh failure must not present an already-committed mutation as failed.
      try{await load();}catch(e){setError("Saved, but refresh failed: "+e.message);}
      return true;
    }catch(e){setError(e.message);return false;}
    finally{setBusy(false);}
  };
  return {data,loaded,busy,error,notice,refresh:()=>run(load),save};
}

function Header({title,sub,w}) {
  return <><div className="svc-heading"><div><h3>{title}</h3>{sub&&<p>{sub}</p>}</div>
    <button type="button" className="svc-secondary" disabled={w.busy} onClick={w.refresh}>Refresh</button>
  </div>{w.error&&<div className="svc-error" role="alert">{w.error}</div>}{w.notice&&<div className="svc-success" role="status">{w.notice}</div>}{w.busy&&!w.loaded&&<p role="status">Loading service records…</p>}</>;
}
function Tabs({tabs,tab,onChange}) {
  return <div className="svc-tabs" aria-label="Service sections">{tabs.map(t=><button type="button" className={t===tab?"is-active":"svc-secondary"} aria-pressed={t===tab} key={t} onClick={()=>onChange(t)}>{t}</button>)}</div>;
}
function Tag({value}) {
  return <span className={"svc-tag "+(["Active","Completed","Resolved","Accepted"].includes(value)?"svc-good":["Expired","Urgent","Failed","Cancelled"].includes(value)?"svc-bad":["Open","Upcoming","Assigned","In progress","Scheduled","High","Queued","Sending"].includes(value)?"svc-warn":"")}>{value}</span>;
}
function Form({children,w,submit,onSave,onSuccess,reset=true}) {
  return <form onSubmit={async e=>{
    e.preventDefault();const form=e.currentTarget,values=Object.fromEntries(new FormData(form));
    if(await onSave(values)){if(reset)form.reset();onSuccess?.();}
  }}><fieldset disabled={w.busy}>{children}<button type="submit">{submit}</button></fieldset></form>;
}
function EquipmentSelect({assets,name="asset_id",onChange,value,showCustomer=false}) {
  return <label>Equipment<select name={name} required {...(value===undefined?{}:{value})} onChange={onChange}>
    <option value="">Select registered equipment</option>
    {assets.map(a=><option key={a.id} value={a.id}>{assetText(a)}{showCustomer?" · "+a.customer_name:""}</option>)}
  </select></label>;
}
function TechnicianSelect({technicians,value,required=false}) {
  const options=technicians.filter(t=>active(t)||eq(t.id,value));
  return <label>Technician<select name="technician_id" defaultValue={value||""} required={required}>
    <option value="">Unassigned</option>{options.map(t=><option key={t.id} value={t.id}>{t.display_name}{active(t)?"":" (inactive)"}</option>)}
  </select></label>;
}
function Kpis({items}) {
  return <div className="svc-kpis">{items.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>;
}
function NoRecords({children}) {return <p className="svc-empty">{children}</p>;}

function AssetForm({w}) {
  const d=w.data,[customer,setCustomer]=useState("");
  return <article className="svc-card"><h4>Register equipment</h4>
    <p>Use the actual serial number and purchase details. Link a matching customer order if available.</p>
    <Form w={w} submit="Register equipment" onSuccess={()=>setCustomer("")} onSave={v=>w.save("/v51/assets","POST",v,"Equipment registered.")}>
      <div className="svc-grid">
        <label>Customer<select name="customer_id" value={customer} required onChange={e=>setCustomer(e.target.value)}>
          <option value="">Select customer</option>{d.customers.filter(c=>Number(c.active)).map(c=><option key={c.id} value={c.id}>{c.name} · {c.email}</option>)}</select></label>
        <label>Product<select name="product_id" required><option value="">Select product</option>{d.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Serial number<input name="serial_number" required maxLength={120}/></label>
        <label>Order reference (optional)<select key={customer} name="order_id"><option value="">No linked order</option>{d.orders.filter(o=>eq(o.customer_id,customer)).map(o=><option key={o.id} value={o.id}>RE-ORD-{o.id} · {o.status}</option>)}</select></label>
        <label>Purchase date<input name="purchase_on" type="date" required/></label>
        <label>Installation site<input name="installation_site" maxLength={250}/></label>
        <label>Warranty starts<input name="warranty_start" type="date"/></label>
        <label>Warranty expires<input name="warranty_end" type="date"/></label>
      </div>
    </Form>
  </article>;
}
function EquipmentList({w,manager=false}) {
  const [search,setSearch]=useState("");
  const assets=w.data.assets.filter(a=>[a.serial_number,a.product_name,a.customer_name,a.installation_site].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <><div className="svc-heading"><h4>Registered equipment &amp; warranties</h4><input aria-label="Search equipment" placeholder="Search serial, product or site" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    {!assets.length&&<NoRecords>{search?"No matching equipment.":"No registered equipment yet."}</NoRecords>}
    <div className="svc-cards">{assets.map(a=><article key={a.id} className="svc-card">
      <div className="svc-heading"><h4>{a.product_name}</h4><Tag value={a.warranty_status}/></div><strong>{a.serial_number}</strong>
      <dl><dt>Purchase date</dt><dd>{a.purchase_on}</dd><dt>Warranty</dt><dd>{a.warranty_start? a.warranty_start+" – "+a.warranty_end:"Not recorded"}</dd>
        <dt>Installation site</dt><dd>{a.installation_site||"Not recorded"}</dd>{a.order_id&&<><dt>Order</dt><dd>RE-ORD-{a.order_id}</dd></>}{manager&&<><dt>Customer</dt><dd>{a.customer_name}</dd></>}</dl>
      {manager&&<details><summary>Edit site and warranty</summary><Form key={JSON.stringify([a.purchase_on,a.warranty_start,a.warranty_end,a.installation_site])} w={w} submit="Save changes" reset={false} onSave={v=>w.save("/v51/assets/"+a.id,"PATCH",v,"Warranty details updated.")}>
        <label>Purchase date<input name="purchase_on" type="date" required defaultValue={a.purchase_on}/></label>
        <label>Installation site<input name="installation_site" maxLength={250} defaultValue={a.installation_site}/></label>
        <label>Warranty starts<input name="warranty_start" type="date" defaultValue={a.warranty_start||""}/></label>
        <label>Warranty expires<input name="warranty_end" type="date" defaultValue={a.warranty_end||""}/></label>
      </Form></details>}
    </article>)}</div>
  </>;
}
function ContractForm({w}) {
  return <article className="svc-card"><h4>Register or renew AMC</h4><p>Enter a new contract reference and cover dates. Renewal periods must not overlap an existing AMC.</p>
    <Form w={w} submit="Save contract" onSave={v=>w.save("/v51/contracts","POST",v,"AMC registered.")}>
      <EquipmentSelect assets={w.data.assets} showCustomer/>
      <div className="svc-grid"><label>AMC reference<input name="contract_reference" required maxLength={120}/></label>
        <label>Starts<input type="date" name="coverage_start" required/></label><label>Expires<input type="date" name="coverage_end" required/></label></div>
      <label>Coverage / service terms<textarea name="coverage_note" rows={3} maxLength={1000}/></label>
    </Form>
  </article>;
}
function ContractList({w,manager=false}) {
  return <><h4>Annual maintenance contracts</h4>{!w.data.contracts.length&&<NoRecords>No AMC records yet.</NoRecords>}
    <div className="svc-cards">{w.data.contracts.map(c=><article key={c.id} className="svc-card"><div className="svc-heading"><h4>{c.contract_reference}</h4><Tag value={c.coverage_status}/></div>
      <p>{c.product_name} · {c.serial_number}</p><p><strong>{c.coverage_start}</strong> to <strong>{c.coverage_end}</strong></p>{c.coverage_note&&<p className="svc-note">{c.coverage_note}</p>}
      {manager&&!Number(c.is_cancelled)&&<button type="button" disabled={w.busy} className="svc-danger" onClick={()=>{if(window.confirm("Cancel this AMC? Existing visit records will be retained. Review scheduled visits separately."))w.save("/v51/contracts/"+c.id+"/cancel","PATCH",{},"AMC cancelled.");}}>Cancel AMC</button>}
    </article>)}</div>
  </>;
}
function TicketForm({w,manager=false}) {
  if(!w.data.assets.length)return <NoRecords>{manager?"Register equipment before opening a ticket.":"Contact Reliance Electronics to register your equipment before opening a service ticket."}</NoRecords>;
  return <article className="svc-card"><h4>{manager?"Log a service request":"Raise a service ticket"}</h4>
    <Form w={w} submit="Submit service request" onSave={v=>w.save(manager?"/v51/tickets":"/customer/service/tickets","POST",v,"Service ticket created. View the tracking number below.")}>
      <EquipmentSelect assets={w.data.assets} showCustomer={manager}/>
      <label>Subject<input name="subject_line" required maxLength={200} placeholder="Briefly describe the issue"/></label>
      <div className="svc-grid"><label>Category<select name="category_name">{categories.map(c=><option key={c}>{c}</option>)}</select></label>
        <label>Priority<select name="priority_name">{priorities.map(p=><option key={p}>{p}</option>)}</select></label></div>
      <label>Description<textarea name="description_text" required rows={4} maxLength={2000} placeholder="Describe the issue and relevant observations"/></label>
    </Form>
  </article>;
}
function TicketCard({ticket:t,w,manager}) {
  const events=w.data.events.filter(e=>eq(e.ticket_id,t.id));
  const [status,setStatus]=useState(t.service_status);
  return <article className="svc-card svc-ticket">
    <div className="svc-heading"><div><span className="svc-meta">{labelTicket(t.id)}</span><h4>{t.subject_line}</h4></div><div className="svc-tags"><Tag value={t.service_status}/><Tag value={t.priority_name}/></div></div>
    <p>{t.product_name} · {t.serial_number}{manager?" · "+t.customer_name:""}</p>
    <p className="svc-note">{t.description_text}</p>
    <p className="svc-meta">{t.category_name} · {formatTime(t.created_at)} · {t.technician_name||"Technician not assigned"}</p>
    <details><summary>Service history ({events.length})</summary><ol className="svc-timeline">{events.map(e=><li key={e.id}><strong>{e.service_status}</strong><small>{formatTime(e.created_at)}</small><p className="svc-note">{e.public_note}</p></li>)}</ol></details>
    {manager&&<details><summary>Assign technician or update status</summary>
      <Form w={w} submit="Save ticket update" onSave={v=>w.save("/v51/tickets/"+t.id,"PATCH",v,"Service ticket updated.")}>
        <div className="svc-grid"><label>Status<select name="service_status" value={status} onChange={e=>setStatus(e.target.value)}>{transitions[t.service_status].map(s=><option key={s}>{s}</option>)}</select></label>
          <TechnicianSelect key={status} technicians={w.data.technicians} value={status==="Open"?null:t.technician_id} required={["Assigned","In progress","Resolved"].includes(status)}/>
          <label>Priority<select name="priority_name" defaultValue={t.priority_name}>{priorities.map(p=><option key={p}>{p}</option>)}</select></label></div>
        <label>Customer-visible update<textarea name="public_note" maxLength={1000} required rows={3} placeholder="Work performed, next steps or resolution"/></label>
      </Form>
    </details>}
  </article>;
}
function Tickets({w,manager=false}) {
  const [filter,setFilter]=useState("All"),[search,setSearch]=useState("");
  const tickets=w.data.tickets.filter(t=>(filter==="All"||t.service_status===filter)&&[labelTicket(t.id),t.subject_line,t.serial_number,t.product_name,t.customer_name].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <><TicketForm w={w} manager={manager}/><div className="svc-heading"><h4>{manager?"Service requests":"My service tickets"}</h4><div className="svc-filters"><input aria-label="Search tickets" placeholder="Search tickets" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Ticket status" value={filter} onChange={e=>setFilter(e.target.value)}>{["All",...statuses].map(s=><option key={s}>{s}</option>)}</select></div></div>
    {!tickets.length&&<NoRecords>No matching service tickets.</NoRecords>}{tickets.map(t=><TicketCard key={t.id+":"+t.service_status+":"+t.technician_id+":"+t.priority_name} ticket={t} w={w} manager={manager}/>)}</>;
}
function MaintenanceForm({w}) {
  const [selected,setSelected]=useState("");
  return <article className="svc-card"><h4>Schedule preventive maintenance</h4>
    <Form w={w} submit="Schedule visit" onSave={v=>w.save("/v51/maintenance","POST",v,"Maintenance visit scheduled.")} onSuccess={()=>setSelected("")}>
      <EquipmentSelect assets={w.data.assets} showCustomer value={selected} onChange={e=>setSelected(e.target.value)}/>
      <div className="svc-grid"><label>AMC (optional)<select name="amc_id" key={selected}><option value="">Not linked</option>{w.data.contracts.filter(c=>eq(c.asset_id,selected)&&!Number(c.is_cancelled)).map(c=><option key={c.id} value={c.id}>{c.contract_reference} · {c.coverage_start} to {c.coverage_end}</option>)}</select></label>
        <label>Visit date<input name="scheduled_for" type="date" required/></label><TechnicianSelect technicians={w.data.technicians}/></div>
      <label>Planned work<textarea name="task_description" required maxLength={500} rows={3}/></label>
    </Form>
  </article>;
}
function MaintenanceList({w,manager=false}) {
  const [filter,setFilter]=useState("All");
  const records=w.data.maintenance.filter(m=>filter==="All"||m.service_status===filter);
  return <><div className="svc-heading"><h4>Maintenance visits &amp; service history</h4><select aria-label="Maintenance status" value={filter} onChange={e=>setFilter(e.target.value)}>{["All","Scheduled","Completed","Cancelled"].map(x=><option key={x}>{x}</option>)}</select></div>
    {!records.length&&<NoRecords>No matching maintenance visits.</NoRecords>}
    <div className="svc-cards">{records.map(m=><article key={m.id} className="svc-card">
      <div className="svc-heading"><h4>{m.scheduled_for}</h4><Tag value={m.service_status}/></div>
      <strong>{m.product_name}</strong><p>{m.serial_number} · {m.technician_name||"Technician not assigned"}</p>
      <p className="svc-note">{m.task_description}</p>
      {m.amc_id&&<p className="svc-meta">AMC: {w.data.contracts.find(c=>eq(c.id,m.amc_id))?.contract_reference||"#"+m.amc_id}</p>}
      {m.completed_at&&<p className="svc-meta">Completed {formatTime(m.completed_at)}</p>}
      {m.completion_note&&<p className="svc-note">{m.completion_note}</p>}
      {manager&&m.service_status==="Scheduled"&&<details><summary>Update visit</summary><Form key={m.scheduled_for+":"+m.technician_id+":"+m.completion_note} w={w} submit="Save visit update" reset={false} onSave={v=>w.save("/v51/maintenance/"+m.id,"PATCH",v,"Maintenance visit updated.")}>
        <label>Visit date<input name="scheduled_for" defaultValue={m.scheduled_for} type="date" required/></label>
        <TechnicianSelect technicians={w.data.technicians} value={m.technician_id}/>
        <label>Status<select name="service_status" defaultValue={m.service_status}>{["Scheduled","Completed","Cancelled"].map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Work performed / cancellation reason<textarea name="completion_note" maxLength={1000} rows={3} defaultValue={m.completion_note}/></label>
      </Form></details>}
    </article>)}</div>
  </>;
}
function Technicians({w}) {
  return <><article className="svc-card"><h4>Add technician</h4><Form w={w} submit="Add technician" onSave={v=>w.save("/v51/technicians","POST",v,"Technician added.")}>
    <div className="svc-grid"><label>Name<input name="display_name" required maxLength={150}/></label><label>Email<input type="email" name="email_address" required maxLength={254}/></label><label>Phone<input name="phone_number" type="tel" maxLength={40}/></label></div>
  </Form></article>
  {!w.data.technicians.length&&<NoRecords>No technicians registered.</NoRecords>}
  <div className="svc-table"><table><thead><tr><th>Technician</th><th>Open tickets</th><th>Scheduled visits</th><th>Status</th><th>Action</th></tr></thead><tbody>{w.data.technicians.map(t=><tr key={t.id}><td><strong>{t.display_name}</strong><small>{t.email_address}</small><small>{t.phone_number}</small></td><td>{w.data.tickets.filter(x=>eq(x.technician_id,t.id)&&ongoing(x)).length}</td><td>{w.data.maintenance.filter(x=>eq(x.technician_id,t.id)&&x.service_status==="Scheduled").length}</td><td><Tag value={active(t)?"Active":"Inactive"}/></td><td><button type="button" className="svc-secondary" disabled={w.busy} onClick={()=>{if(active(t)&&!window.confirm("Disable new assignments for this technician? Existing assignments will remain."))return;w.save("/v51/technicians/"+t.id,"PATCH",{is_active:!active(t)},"Technician status updated.");}}>{active(t)?"Deactivate":"Activate"}</button></td></tr>)}</tbody></table></div>
  </>;
}
function Overview({w}) {
  const d=w.data,open=d.tickets.filter(ongoing),inWindow=date=>date&&date>=d.today&&date<=d.reminder_until;
  const warranty=d.assets.filter(a=>inWindow(a.warranty_end)),amc=d.contracts.filter(c=>!Number(c.is_cancelled)&&inWindow(c.coverage_end));
  const visits=d.maintenance.filter(m=>m.service_status==="Scheduled"),overdue=visits.filter(m=>m.scheduled_for<d.today);
  return <><Kpis items={[["Registered equipment",d.assets.length],["Open tickets",open.length],["Unassigned open tickets",open.filter(t=>!t.technician_id).length],["Average resolution",d.duration?.average_hours==null?"—":d.duration.average_hours+" h"],["Warranty expiries within "+d.reminder_days+" days",warranty.length],["AMC renewals within "+d.reminder_days+" days",amc.length],["Scheduled visits",visits.length],["Overdue visits",overdue.length]]}/>
    <div className="svc-grid">
      <article className="svc-card"><h4>Tickets by status</h4>{statuses.map(s=>{const n=d.tickets.filter(t=>t.service_status===s).length;return <div className="svc-chart" key={s}><span>{s}</span><progress value={n} max={Math.max(1,d.tickets.length)} aria-label={s}/><strong>{n}</strong></div>})}<p className="svc-meta">Resolution time includes elapsed hours from creation to recorded resolution. Resolved sample: {d.duration?.resolved_count||0}.</p></article>
      <article className="svc-card"><h4>Upcoming service priorities</h4>
        {!warranty.length&&!amc.length&&!overdue.length&&<NoRecords>No upcoming renewals or overdue maintenance.</NoRecords>}
        {warranty.map(a=><p key={"w"+a.id}>Warranty · {a.serial_number} · {a.warranty_end}</p>)}
        {amc.map(c=><p key={"a"+c.id}>AMC · {c.contract_reference} · {c.coverage_end}</p>)}
        {overdue.map(m=><p key={"m"+m.id}>Overdue visit · {m.serial_number} · {m.scheduled_for}</p>)}
      </article>
    </div></>;
}
function Notifications({w}) {
  const d=w.data;
  return <><div className="svc-card"><h4>Automated service notifications</h4>
    <p><Tag value={d.notifications_enabled&&d.email_configured?"Active":"Inactive"}/> {d.notifications_enabled?(d.email_configured?"Resend configured.":"Configure Resend credentials."):"Enable SERVICE_NOTIFICATIONS_ENABLED in the server environment."}</p>
    <p>Warranty, AMC and scheduled-visit reminders are queued once per due date within {d.reminder_days} days. Ticket updates enter the queue automatically. Accepted means Resend accepted the request, not confirmed inbox delivery.</p>
    <Kpis items={["Queued","Sending","Accepted","Failed","Skipped"].map(s=>[s,d.queue.find(q=>q.queue_status===s)?.total||0])}/>
  </div><h4>Failed notifications</h4>{!d.failures.length?<NoRecords>No failed notifications.</NoRecords>:<div className="svc-table"><table><thead><tr><th>Subject</th><th>Attempts</th><th>Error</th><th>Action</th></tr></thead><tbody>{d.failures.map(n=><tr key={n.id}><td>{n.subject_line}<small>{formatTime(n.created_at)}</small></td><td>{n.attempt_count}</td><td>{n.error_code}</td><td><button type="button" className="svc-secondary" disabled={w.busy} onClick={()=>w.save("/v51/notifications/"+n.id+"/retry","POST",{},"Notification queued for retry.")}>Retry email</button></td></tr>)}</tbody></table></div>}</>;
}
export function ServiceManagement({token}) {
  const w=useService(token,"/v51/manage"),[tab,setTab]=useState("Overview");
  return <section className="service-v51"><Header title="After-sales service" sub="Manage installed equipment, coverage and field service." w={w}/>
    {w.loaded&&<><Tabs tabs={["Overview","Equipment & warranty","AMC","Tickets","Maintenance","Technicians","Technician access","Service reports","Notifications"]} tab={tab} onChange={setTab}/>
      {tab==="Overview"&&<Overview w={w}/>}
      {tab==="Equipment & warranty"&&<><AssetForm w={w}/><EquipmentList w={w} manager/></>}
      {tab==="AMC"&&<><ContractForm w={w}/><ContractList w={w} manager/></>}
      {tab==="Tickets"&&<Tickets w={w} manager/>}
      {tab==="Maintenance"&&<><MaintenanceForm w={w}/><MaintenanceList w={w} manager/></>}
      {tab==="Technicians"&&<Technicians w={w}/>}
      {tab==="Technician access"&&<TechnicianAccess token={token}/>}
      {tab==="Service reports"&&<ServiceReports token={token} scope="admin"/>}
      {tab==="Notifications"&&<Notifications w={w}/>}
    </>}
  </section>;
}
export function CustomerService({token}) {
  const w=useService(token,"/customer/service"),[tab,setTab]=useState("My equipment");
  return <section className="service-v51 svc-customer"><Header title="My service & support" sub="Manage support requests and view your equipment coverage." w={w}/>
    {w.loaded&&<><Kpis items={[["Registered equipment",w.data.assets.length],["Open tickets",w.data.tickets.filter(ongoing).length],["Scheduled maintenance",w.data.maintenance.filter(m=>m.service_status==="Scheduled").length]]}/>
      <Tabs tabs={["My equipment","My AMC","Service tickets","Maintenance history","Service reports"]} tab={tab} onChange={setTab}/>
      {tab==="My equipment"&&<EquipmentList w={w}/>}
      {tab==="My AMC"&&<ContractList w={w}/>}
      {tab==="Service tickets"&&<Tickets w={w}/>}
      {tab==="Maintenance history"&&<MaintenanceList w={w}/>}
      {tab==="Service reports"&&<ServiceReports token={token} scope="customer"/>}
    </>}
  </section>;
}
