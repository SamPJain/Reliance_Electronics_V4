import React,{useEffect,useState} from "react";
import { Link } from "react-router-dom";
import "./service.css";
import "./field-service.css";

const reportRef=id=>"RE-SR-"+String(id).padStart(6,"0");
const jobRef=(kind,id)=>(kind==="ticket"?"RE-SVC-":"RE-MNT-")+String(id).padStart(6,"0");
const prettyTime=v=>v?new Date(v).toLocaleString("en-IN"):"—";
const snapshot=r=>typeof r.snapshot==="string"?JSON.parse(r.snapshot):r.snapshot;
const values=e=>{e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget));};

async function api(path,token,method="GET",body){
  const r=await fetch("/api"+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await r.json().catch(()=>null);
  if(!r.ok||!data)throw Object.assign(Error(data?.message||"Unable to reach the field-service API. Check your sign-in and server."),{status:r.status});
  return data;
}
function useRemote(path,token,initial){
  const [data,D]=useState(initial),[busy,B]=useState(false),[loaded,L]=useState(false),[error,E]=useState(""),[notice,N]=useState("");
  const load=async()=>{D(await api(path,token));L(true);};
  useEffect(()=>{
    let alive=true;
    B(true);L(false);E("");N("");
    api(path,token).then(r=>{if(alive){D(r);L(true)}}).catch(e=>{if(alive)E(e.message)}).finally(()=>{if(alive)B(false)});
    return()=>{alive=false};
  },[path,token]);
  const run=async(fn,message="")=>{B(true);E("");N("");try{await fn();if(message)N(message);return true;}catch(e){E(e.message);return false;}finally{B(false)}};
  const save=async(p,method,body,message)=>{
    B(true);E("");N("");
    try{
      const result=await api(p,token,method,body);
      N(typeof message==="function"?message(result):message);
      try{await load()}catch(e){E("Saved, but refresh failed: "+e.message)}
      return result;
    }catch(e){E(e.message);return null}
    finally{B(false)}
  };
  return {data,busy,loaded,error,notice,load,refresh:()=>run(load),run,save};
}
function Feedback({w}){
  return <>{w.error&&<p className="svc-error" role="alert">{w.error}</p>}{w.notice&&<p className="svc-success" role="status">{w.notice}</p>}{w.busy&&!w.loaded&&<p role="status">Loading…</p>}</>;
}
function Header({title,w,children}){
  return <><div className="svc-heading"><h3>{title}</h3><div className="svc-filters"><button type="button" className="svc-secondary" onClick={w.refresh} disabled={w.busy}>Refresh</button>{children}</div></div><Feedback w={w}/></>;
}
function Tag({status}){
  return <span className={"svc-tag "+(["Activated","Completed","Resolved"].includes(status)?"svc-good":["Disabled","Cancelled"].includes(status)?"svc-bad":["Assigned","In progress","Scheduled","Invited"].includes(status)?"svc-warn":"")}>{status}</span>;
}
function Tabs({items,tab,change}){
  return <div className="svc-tabs">{items.map(v=><button key={v} type="button" aria-pressed={tab===v} className={tab===v?"is-active":"svc-secondary"} onClick={()=>change(v)}>{v}</button>)}</div>;
}
function Empty({children}){return <p className="svc-empty">{children}</p>;}
export function TechnicianAccess({token}){
  const w=useRemote("/v52/technician-accounts",token,[]),[invitation,I]=useState(null);
  useEffect(()=>{I(null)},[token]);
  const issue=async t=>{
    if(!window.confirm("Generate a 24-hour invitation for "+t.display_name+"? Any existing password and sessions will be revoked."))return;
    I(null);
    const r=await w.save("/v52/technician-accounts/"+t.id+"/invite","POST",{},"Invitation created.");
    if(r)I({name:t.display_name,token:r.token});
  };
  const revoke=t=>{
    if(!window.confirm("Revoke technician portal access for "+t.display_name+"? Assigned service records will remain."))return;
    I(null);w.save("/v52/technician-accounts/"+t.id+"/revoke","POST",{},"Portal access revoked.");
  };
  return <div className="field-service"><Header title="Technician portal access" w={w}/>
    <p>Create or reset private technician invitations. They activate at <Link to="/technician">/technician</Link>. Manage technician records and assignments in the existing Technicians tab.</p>
    {invitation&&<article className="svc-card field-invite">
      <h4>Invitation for {invitation.name}</h4><p>Share this code privately with the verified technician. It expires after 24 hours and can be used once.</p>
      <label>Invitation code<textarea readOnly value={invitation.token} rows={2} onFocus={e=>e.target.select()}/></label>
      <button type="button" className="svc-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(invitation.token)}catch{window.prompt("Copy this invitation code",invitation.token)}}}>Copy code</button>
      <button type="button" className="svc-secondary" onClick={()=>I(null)}>Hide code</button>
    </article>}
    {w.loaded&&!w.data.length&&<Empty>Add a technician in the Technicians tab first.</Empty>}
    {w.loaded&&w.data.length>0&&<div className="svc-table"><table><thead><tr><th>Technician</th><th>Portal status</th><th>Access</th></tr></thead><tbody>{w.data.map(t=><tr key={t.id}>
      <td><strong>{t.display_name}</strong><small>{t.email_address}</small></td><td><Tag status={t.portal_status}/>{t.portal_status==="Invited"&&<small>Expires {prettyTime(t.invite_expires)}</small>}</td>
      <td><div className="field-actions"><button type="button" disabled={w.busy||!Number(t.is_active)} onClick={()=>issue(t)}>{t.portal_status==="Activated"?"Reset access":t.portal_status==="Invited"?"Reissue invitation":"Generate invitation"}</button><button type="button" className="svc-secondary" disabled={w.busy||!["Activated","Invited"].includes(t.portal_status)} onClick={()=>revoke(t)}>Revoke access</button></div></td>
    </tr>)}</tbody></table></div>}
  </div>;
}

export function ServiceReports({token,scope}){
  const prefix=scope==="admin"?"/v52/reports":scope==="technician"?"/technician/reports":"/customer/service/reports";
  const w=useRemote(prefix,token,[]),[search,S]=useState("");
  const download=async r=>w.run(async()=>{
    const response=await fetch("/api"+prefix+"/"+r.id+"/pdf",{headers:{Authorization:"Bearer "+token}});
    if(!response.ok||!response.headers.get("content-type")?.includes("application/pdf"))throw Error("Service report could not be downloaded.");
    const url=URL.createObjectURL(await response.blob()),a=document.createElement("a");
    a.href=url;a.download=reportRef(r.id)+".pdf";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  const rows=w.data.filter(r=>{const s=snapshot(r);return [reportRef(r.id),s.job_reference,s.customer.name,s.equipment.product,s.equipment.serial,s.technician.name,s.outcome].join(" ").toLowerCase().includes(search.toLowerCase())});
  return <div className="field-service"><Header title="Service reports" w={w}/>
    {w.loaded&&<><div className="svc-heading"><input aria-label="Search reports" placeholder="Search report, job, serial or customer" value={search} onChange={e=>S(e.target.value)}/></div>
      {!rows.length&&<Empty>{search?"No matching reports.":"No service reports yet. Reports are generated when technicians resolve tickets or complete maintenance using their portal."}</Empty>}
      <div className="svc-cards">{rows.map(r=>{const s=snapshot(r);return <article key={r.id} className="svc-card">
        <div className="svc-heading"><h4>{reportRef(r.id)}</h4><Tag status={s.outcome}/></div>
        <p className="svc-meta">{s.job_reference} · {prettyTime(s.issued_at)}</p><strong>{s.equipment.product}</strong><p>{s.equipment.serial} · {s.technician.name}{scope==="admin"?" · "+s.customer.name:""}</p>
        <p className="svc-note">{s.work_performed}</p>{s.followup&&<p><strong>Follow-up: </strong>{s.followup}</p>}
        <button type="button" disabled={w.busy} onClick={()=>download(r)}>Download PDF</button>
      </article>})}</div>
    </>}
  </div>;
}

function ReportFields(){
  const [outcome,O]=useState("Service completed");
  return <div className="field-report-fields"><h4>Service report details</h4>
    <label>Work performed<textarea name="work_performed" required maxLength={2000} rows={4} placeholder="Record actual work completed"/></label>
    <label>Findings / observations<textarea name="findings" maxLength={1500} rows={3}/></label>
    <div className="svc-grid"><label>Parts / materials used<input name="parts_used" maxLength={500}/></label><label>Actual labour minutes (optional)<input name="minutes" type="number" min="0" max="14400" step="1"/></label></div>
    <label>Service outcome<select name="outcome" value={outcome} onChange={e=>O(e.target.value)}><option>Service completed</option><option>Follow-up recommended</option></select></label>
    <label>Follow-up notes<textarea name="followup" rows={3} maxLength={1000} required={outcome==="Follow-up recommended"}/></label>
    <small>Record observations accurately. This report documents service work, not statutory safety certification.</small>
  </div>;
}
const reportBody=v=>({work_performed:v.work_performed,findings:v.findings,parts_used:v.parts_used,minutes:v.minutes,outcome:v.outcome,followup:v.followup});
function Ticket({t,w}){
  const [status,S]=useState("In progress"),editable=["Assigned","In progress"].includes(t.service_status);
  const events=w.data.events.filter(e=>String(e.ticket_id)===String(t.id));
  return <article className="svc-card field-job"><div className="svc-heading"><div><span className="svc-meta">{jobRef("ticket",t.id)}</span><h4>{t.subject_line}</h4></div><div className="svc-tags"><Tag status={t.service_status}/><Tag status={t.priority_name}/></div></div>
    <p><strong>{t.product_name}</strong> · {t.serial_number}</p><p>{t.customer_name} · {t.installation_site||"Site not recorded"}</p>
    <p className="svc-note">{t.description_text}</p><p className="svc-meta">{t.category_name} · {prettyTime(t.created_at)}</p>
    <details><summary>Customer-visible history ({events.length})</summary><ol className="svc-timeline">{events.map(e=><li key={e.id}><strong>{e.service_status}</strong><small>{prettyTime(e.created_at)}</small><p className="svc-note">{e.public_note}</p></li>)}</ol></details>
    {editable&&<details><summary>Update assigned ticket</summary>
      <form onSubmit={async e=>{
        const form=e.currentTarget,v=values(e);
        if(status==="Resolved"&&!window.confirm("Resolve this ticket and issue the service report? The issued report cannot be edited."))return;
        const result=await w.save("/technician/tickets/"+t.id,"PATCH",{service_status:status,public_note:v.public_note,...(status==="Resolved"?{report:reportBody(v)}:{})},r=>r.report_id?"Ticket resolved. Report "+reportRef(r.report_id)+" issued.":"Ticket updated.");
        if(result)form.reset();
      }}><fieldset disabled={w.busy}>
        <label>Job status<select value={status} onChange={e=>S(e.target.value)}><option>In progress</option>{t.service_status==="In progress"&&<option>Resolved</option>}</select></label>
        <label>Customer-visible update<textarea name="public_note" required rows={3} maxLength={1000} placeholder="Work performed or next steps"/></label>
        {status==="Resolved"&&<ReportFields/>}
        <button type="submit">{status==="Resolved"?"Resolve & issue report":"Save progress"}</button>
      </fieldset></form>
    </details>}
  </article>;
}
function Visit({m,w}){
  return <article className="svc-card field-job"><div className="svc-heading"><div><span className="svc-meta">{jobRef("maintenance",m.id)}</span><h4>{m.scheduled_date}</h4></div><Tag status={m.service_status}/></div>
    <p><strong>{m.product_name}</strong> · {m.serial_number}</p><p>{m.customer_name} · {m.installation_site||"Site not recorded"}</p><p className="svc-note">{m.task_description}</p>
    {m.completion_note&&<p className="svc-note"><strong>Completion: </strong>{m.completion_note}</p>}
    {m.service_status==="Scheduled"&&<details><summary>Complete maintenance visit</summary>
      <form onSubmit={async e=>{
        const v=values(e);
        if(!window.confirm("Complete this visit and issue the service report?"))return;
        await w.save("/technician/maintenance/"+m.id+"/complete","POST",{public_note:v.public_note,report:reportBody(v)},r=>"Visit completed. Report "+reportRef(r.report_id)+" issued.");
      }}><fieldset disabled={w.busy}><label>Customer-visible completion note<textarea name="public_note" rows={3} required maxLength={1000}/></label><ReportFields/><button type="submit">Complete & issue report</button></fieldset></form>
    </details>}
  </article>;
}
function Dashboard({token,onLogout}){
  const w=useRemote("/technician/dashboard",token,{technician:{},tickets:[],visits:[],events:[]});
  const [tab,T]=useState("Assigned tickets"),[filter,F]=useState("Active");
  const jobs=w.data.tickets.filter(t=>filter==="All"||["Assigned","In progress"].includes(t.service_status)),visits=w.data.visits.filter(v=>filter==="All"||v.service_status==="Scheduled");
  const signout=async()=>{try{await api("/technician/logout",token,"POST",{})}catch{}finally{onLogout()}};
  return <><Header title={w.loaded?"Welcome, "+w.data.technician.display_name:"Technician dashboard"} w={w}><button type="button" className="svc-secondary" onClick={signout} disabled={w.busy}>Sign out</button></Header>
    {w.loaded&&<><div className="svc-kpis"><div><span>Active tickets</span><strong>{w.data.tickets.filter(t=>["Assigned","In progress"].includes(t.service_status)).length}</strong></div><div><span>Scheduled visits</span><strong>{w.data.visits.filter(v=>v.service_status==="Scheduled").length}</strong></div><div><span>Resolved / closed tickets</span><strong>{w.data.tickets.filter(t=>["Resolved","Closed"].includes(t.service_status)).length}</strong></div></div>
      <Tabs items={["Assigned tickets","Maintenance visits","My reports"]} tab={tab} change={T}/>
      {tab!=="My reports"&&<div className="svc-heading"><h4>{tab}</h4><label>Show<select value={filter} onChange={e=>F(e.target.value)}><option>Active</option><option>All</option></select></label></div>}
      {tab==="Assigned tickets"&&(!jobs.length?<Empty>No assigned tickets match this filter.</Empty>:jobs.map(t=><Ticket key={t.id+":"+t.service_status} t={t} w={w}/>))}
      {tab==="Maintenance visits"&&(!visits.length?<Empty>No assigned visits match this filter.</Empty>:visits.map(m=><Visit key={m.id+":"+m.service_status} m={m} w={w}/>))}
      {tab==="My reports"&&<ServiceReports token={token} scope="technician"/>}
    </>}
  </>;
}
export default function Technician(){
  const [token,T]=useState(()=>sessionStorage.getItem("reliance-technician-token")||""),[activate,A]=useState(false),[busy,B]=useState(false),[error,E]=useState(""),[notice,N]=useState("");
  const submit=async e=>{
    const v=values(e);B(true);E("");N("");
    try{
      if(activate){
        if(v.password!==v.confirm_password)throw Error("Passwords do not match.");
        await api("/technician/activate",null,"POST",{token:v.invite,password:v.password});
        A(false);N("Activated. Sign in using your technician email.");
      }else{
        const r=await api("/technician/login",null,"POST",{email:v.email,password:v.password});
        sessionStorage.setItem("reliance-technician-token",r.token);T(r.token);
      }
    }catch(err){E(err.message)}finally{B(false)}
  };
  const logout=()=>{sessionStorage.removeItem("reliance-technician-token");T("");A(false);E("");N("")};
  return <section className="customer-v4 service-v51 field-portal">
    <h1>Technician portal</h1>
    {token?<Dashboard token={token} onLogout={logout}/>:<div className="field-login"><h2>{activate?"Activate invitation":"Technician sign in"}</h2>
      <p>Access your assigned service tickets, maintenance appointments and service reports. Contact the service manager for an invitation or password reset.</p>
      {error&&<p className="svc-error" role="alert">{error}</p>}{notice&&<p className="svc-success" role="status">{notice}</p>}
      <form key={activate?"activate":"login"} onSubmit={submit}><fieldset disabled={busy}>
        {activate?<label>Invitation code<input name="invite" required autoComplete="off"/></label>:<label>Technician email<input type="email" required name="email" maxLength={254} autoComplete="username"/></label>}
        <label>Password<input name="password" type="password" required minLength={activate?16:1} maxLength={256} autoComplete={activate?"new-password":"current-password"}/></label>
        {activate&&<label>Confirm password<input name="confirm_password" type="password" required minLength={16} maxLength={256} autoComplete="new-password"/></label>}
        <button type="submit">{busy?"Please wait…":activate?"Activate account":"Sign in"}</button>
      </fieldset></form>
      <button className="svc-secondary" type="button" disabled={busy} onClick={()=>{A(!activate);E("");N("")}}>{activate?"Back to sign in":"Activate invitation"}</button>
    </div>}
  </section>;
}
