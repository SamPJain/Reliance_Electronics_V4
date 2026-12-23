import React,{useEffect,useState,useRef} from "react";
import "./commerce.css";
import "./procurement.css";
const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(Number(n)/100);
const po=id=>"RE-PO-"+String(id).padStart(6,"0");
const grn=id=>"RE-GRN-"+String(id).padStart(6,"0");
const key=(w,p)=>String(w)+":"+String(p);
const equal=(a,b)=>String(a)===String(b);
const obj=v=>typeof v==="string"?JSON.parse(v):v;
const active=v=>Boolean(Number(v));
const outstanding=o=>["Issued","Partially received"].includes(o.order_status);
const openQty=i=>Number(i.ordered_qty)-Number(i.received_qty);
const initial={suppliers:[],warehouses:[],products:[],stocks:[],orders:[],items:[],receipts:[],receipt_items:[],today:""};
const statuses=["Draft","Issued","Partially received","Received","Cancelled","Closed short"];
function requestKey(){
  if(crypto.randomUUID)return crypto.randomUUID();
  const a=crypto.getRandomValues(new Uint8Array(16));a[6]=a[6]&15|64;a[8]=a[8]&63|128;
  const s=Array.from(a,v=>v.toString(16).padStart(2,"0")).join("");
  return s.slice(0,8)+"-"+s.slice(8,12)+"-"+s.slice(12,16)+"-"+s.slice(16,20)+"-"+s.slice(20);
}
function useProcurement(api,token){
  const [data,D]=useState(initial),[loaded,L]=useState(false),[busy,B]=useState(false),[error,E]=useState(""),[notice,N]=useState("");
  const pending=useRef(false);
  const call=(p,m="GET",b)=>api("/v53"+p,m,b,token);
  const load=async()=>{D(await call("/manage"));L(true)};
  const run=async(fn)=>{
    if(pending.current)return false;
    pending.current=true;B(true);E("");N("");
    try{await fn();return true}catch(e){E(e.message);return false}
    finally{pending.current=false;B(false)}
  };
  useEffect(()=>{
    let current=true;
    B(true);L(false);E("");
    call("/manage").then(v=>{if(current){D(v);L(true)}}).catch(e=>{if(current)E(e.message)}).finally(()=>{if(current)B(false)});
    return()=>{current=false};
  },[token]);
  const save=async(p,m,b,message)=>{
    if(pending.current)return null;
    pending.current=true;B(true);E("");N("");
    try{
      const r=await call(p,m,b);N(typeof message==="function"?message(r):message);
      try{await load()}catch(e){E("Saved, but refresh failed: "+e.message)}
      return r;
    }catch(e){E(e.message);return null}
    finally{pending.current=false;B(false)}
  };
  const download=(path,filename)=>run(async()=>{
    const res=await fetch("/api/v53"+path,{headers:{Authorization:"Bearer "+token}});
    if(!res.ok||!res.headers.get("content-type")?.includes("application/pdf"))throw Error("PDF download failed.");
    const url=URL.createObjectURL(await res.blob()),a=document.createElement("a");
    a.href=url;a.download=filename+".pdf";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  return {data,loaded,busy,error,notice,refresh:()=>run(load),save,download};
}
const Form=({w,submit,onSubmit,children,reset=true})=><form onSubmit={async e=>{
  e.preventDefault();const f=e.currentTarget,b=Object.fromEntries(new FormData(f));
  const result=await onSubmit(b);if(result&&reset)f.reset();
}}><fieldset disabled={w.busy}>{children}<button type="submit">{submit}</button></fieldset></form>;
const Card=({children})=><article className="proc-card">{children}</article>;
const Tag=({value})=><span className={"proc-tag "+(["Received","Active"].includes(value)?"proc-good":["Issued","Partially received","Overdue"].includes(value)?"proc-warning":["Cancelled","Closed short","Inactive"].includes(value)?"proc-neutral":"")}>{value}</span>;
const Empty=({children})=><p className="proc-empty">{children}</p>;
function Kpis({items}){return <div className="co-kpis">{items.map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>}
function Rows({head,children}){return <div className="proc-table"><table><thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>}
function SupplierFields({supplier:s}){
  return <><div className="proc-form-grid">
    <label>Company name<input name="company_name" required maxLength={150} defaultValue={s?.company_name||""}/></label>
    <label>Contact person<input name="contact_name" maxLength={150} defaultValue={s?.contact_name||""}/></label>
    <label>Email<input name="email_address" type="email" maxLength={254} defaultValue={s?.email_address||""}/></label>
    <label>Phone<input name="phone_number" type="tel" maxLength={40} defaultValue={s?.phone_number||""}/></label>
    <label>Tax reference (optional)<input name="tax_reference" maxLength={50} defaultValue={s?.tax_reference||""}/></label>
    {s&&<label>Supplier status<select name="is_active" defaultValue={active(s.is_active)?"true":"false"}><option value="true">Active</option><option value="false">Inactive</option></select></label>}
  </div><label>Address<textarea name="address_text" maxLength={500} rows={3} defaultValue={s?.address_text||""}/></label></>;
}
function Suppliers({w}){
  const [search,S]=useState("");
  const rows=w.data.suppliers.filter(s=>[s.company_name,s.contact_name,s.email_address,s.phone_number].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <><Card><h4>Register supplier</h4><Form w={w} submit="Add supplier" onSubmit={v=>w.save("/suppliers","POST",v,"Supplier registered.")}><SupplierFields/></Form></Card>
    <div className="co-heading"><h4>Supplier directory</h4><input aria-label="Search suppliers" placeholder="Search supplier or contact" value={search} onChange={e=>S(e.target.value)}/></div>
    {!rows.length?<Empty>No matching suppliers.</Empty>:<div className="proc-cards">{rows.map(s=><Card key={s.id}><div className="co-heading"><h4>{s.company_name}</h4><Tag value={active(s.is_active)?"Active":"Inactive"}/></div><p>{s.contact_name||"Contact not recorded"}</p><p>{[s.email_address,s.phone_number].filter(Boolean).join(" · ")||"Contact details not recorded"}</p>
      <p className="proc-muted">{w.data.orders.filter(o=>equal(o.supplier_id,s.id)).length} purchase orders</p>
      <details><summary>Edit supplier</summary><Form key={s.updated_at} w={w} submit="Save supplier" reset={false} onSubmit={v=>w.save("/suppliers/"+s.id,"PATCH",{...v,is_active:v.is_active==="true"},"Supplier updated.")}><SupplierFields supplier={s}/></Form></details>
    </Card>)}</div>}
  </>;
}
function DraftForm({w,order,seed,onDone}){
  const formItems=order?w.data.items.filter(i=>equal(i.purchase_order_id,order.id)).map(i=>({product_id:String(i.product_id),ordered_qty:String(i.ordered_qty),unit_cost:(Number(i.unit_cost_paise)/100).toFixed(2)})):
    [{product_id:seed?.product_id?String(seed.product_id):"",ordered_qty:seed?.suggested?String(seed.suggested):"1",unit_cost:""}];
  const [supplier,S]=useState(order?String(order.supplier_id):""),[warehouse,W]=useState(order?String(order.warehouse_id):seed?.warehouse_id?String(seed.warehouse_id):""),
    [items,I]=useState(formItems),[expected,E]=useState(order?.expected_date||""),[terms,T]=useState(order?.terms_text||"");
  const changed=(index,field,value)=>I(old=>old.map((x,i)=>i===index?{...x,[field]:value}:x));
  const selected=new Set(items.map(i=>i.product_id).filter(Boolean));
  const total=items.reduce((sum,i)=>sum+(Number(i.ordered_qty)||0)*Math.round((Number(i.unit_cost)||0)*100),0);
  return <Card><div className="co-heading"><h4>{order?"Edit draft "+po(order.id):"Create purchase order"}</h4>{onDone&&<button type="button" className="proc-secondary" onClick={onDone}>Close form</button>}</div>
    {!w.data.warehouses.length&&<Empty>Create a warehouse in Inventory first.</Empty>}
    {!w.data.suppliers.some(s=>active(s.is_active))&&<Empty>Register an active supplier before creating a purchase order.</Empty>}
    <form onSubmit={async e=>{
      e.preventDefault();const r=await w.save(order?"/orders/"+order.id:"/orders",order?"PUT":"POST",{supplier_id:supplier,warehouse_id:warehouse,expected_on:expected,terms_text:terms,items},"Draft saved. Review and issue when ready.");
      if(r){if(onDone)onDone();else{S("");W("");I([{product_id:"",ordered_qty:"1",unit_cost:""}]);E("");T("")}}
    }}><fieldset disabled={w.busy}>
      <div className="proc-form-grid"><label>Supplier<select required value={supplier} onChange={e=>S(e.target.value)}><option value="">Select supplier</option>{w.data.suppliers.filter(s=>active(s.is_active)||equal(s.id,supplier)).map(s=><option key={s.id} value={s.id} disabled={!active(s.is_active)}>{s.company_name}{!active(s.is_active)?" (inactive)":""}</option>)}</select></label>
      <label>Receiving warehouse<select required value={warehouse} onChange={e=>W(e.target.value)}><option value="">Select warehouse</option>{w.data.warehouses.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
      <label>Expected delivery<input type="date" value={expected} onChange={e=>E(e.target.value)}/></label></div>
      <h4>Purchase items</h4><div className="proc-items">{items.map((item,i)=><div className="proc-item-row" key={i}>
        <label>Product<select required value={item.product_id} onChange={e=>changed(i,"product_id",e.target.value)}><option value="">Select product</option>{w.data.products.filter(p=>!selected.has(String(p.id))||equal(p.id,item.product_id)).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        <label>Quantity<input type="number" min="1" max="10000" step="1" required value={item.ordered_qty} onChange={e=>changed(i,"ordered_qty",e.target.value)}/></label>
        <label>Unit cost (INR)<input inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" required value={item.unit_cost} placeholder="0.00" onChange={e=>changed(i,"unit_cost",e.target.value)}/></label>
        <span className="proc-line-total">{money((Number(item.ordered_qty)||0)*Math.round((Number(item.unit_cost)||0)*100))}</span>
        <button type="button" className="proc-secondary" disabled={items.length===1} onClick={()=>I(old=>old.filter((_,n)=>n!==i))}>Remove</button>
      </div>)}</div>
      <button type="button" className="proc-secondary" disabled={items.length>=50||items.length>=w.data.products.length} onClick={()=>I(old=>[...old,{product_id:"",ordered_qty:"1",unit_cost:""}])}>Add product</button>
      <label>Delivery / commercial terms<textarea value={terms} maxLength={2000} rows={3} onChange={e=>T(e.target.value)} placeholder="Payment terms, delivery instructions and agreed charges"/></label>
      <p className="proc-muted">Enter agreed unit costs. This records order value, not a supplier tax invoice or payment.</p>
      <div className="proc-total"><span>Draft order value</span><strong>{money(total)}</strong></div>
      <button type="submit" disabled={!items.length||!w.data.warehouses.length||!w.data.suppliers.some(s=>active(s.is_active))}>{order?"Save draft changes":"Create draft"}</button>
    </fieldset></form></Card>;
}
function ReceiptForm({w,order,items,close}){
  const available=items.filter(i=>openQty(i)>0),[qty,Q]=useState(()=>Object.fromEntries(available.map(i=>[i.id,""])));
  const [key,K]=useState(requestKey);
  const submit=async v=>{
    const accepted=available.filter(i=>Number(qty[i.id])>0).map(i=>({item_id:i.id,received_qty:qty[i.id]}));
    if(!accepted.length){window.alert("Enter an accepted quantity for at least one item.");return null}
    if(!window.confirm("Confirm these quantities were physically accepted at the receiving warehouse? Inventory will increase immediately."))return null;
    const r=await w.save("/orders/"+order.id+"/receipts","POST",{...v,request_key:key,items:accepted},r=>"Recorded "+grn(r.id)+". Warehouse stock updated.");
    if(r){K(requestKey());close();}return r;
  };
  return <div className="proc-receive"><h4>Record received goods</h4><p>Enter only accepted physical quantities. Unreceived or rejected goods should remain outstanding.</p>
    <Form w={w} submit="Confirm goods receipt" onSubmit={submit} reset={false}>
      <label>Delivery reference<input name="delivery_reference" maxLength={120} required placeholder="Supplier delivery challan / unique receipt reference"/></label>
      {available.map(i=><label key={i.id}>{i.product_name} · Remaining {openQty(i)}<input type="number" min="0" max={openQty(i)} step="1" value={qty[i.id]} onChange={e=>Q(old=>({...old,[i.id]:e.target.value}))} placeholder="0"/></label>)}
      <label>Receipt notes<textarea name="receipt_note" maxLength={1000} rows={3} placeholder="Delivery observations (optional)"/></label>
    </Form></div>;
}
function OrderCard({w,order:o,onEdit}){
  const items=w.data.items.filter(i=>equal(i.purchase_order_id,o.id));
  const supplier=obj(o.supplier_snapshot),buyer=obj(o.buyer_snapshot),[receive,R]=useState(false),[closing,C]=useState(false);
  const receipts=w.data.receipts.filter(r=>equal(r.purchase_order_id,o.id));
  const pending=items.reduce((n,i)=>n+openQty(i),0);
  return <Card><div className="co-heading"><div><h4>{po(o.id)}</h4><p className="proc-muted">{supplier.company_name} · {buyer.warehouse_name}</p></div><div className="proc-tags"><Tag value={o.order_status}/>{outstanding(o)&&o.expected_date&&o.expected_date<w.data.today&&<Tag value="Overdue"/>}</div></div>
    <div className="proc-order-summary"><div><small>Agreed order value</small><strong>{money(o.total_paise)}</strong></div><div><small>Expected delivery</small><strong>{o.expected_date||"Not set"}</strong></div><div><small>Outstanding units</small><strong>{outstanding(o)||o.order_status==="Draft"?pending:0}</strong></div></div>
    <Rows head={["Product","Ordered","Received","Unreceived","Unit cost"]}>{items.map(i=><tr key={i.id}><td>{i.product_name}</td><td>{i.ordered_qty}</td><td>{i.received_qty}</td><td>{openQty(i)}</td><td>{money(i.unit_cost_paise)}</td></tr>)}</Rows>
    {o.terms_text&&<details><summary>Delivery / commercial terms</summary><p className="proc-preserve">{o.terms_text}</p></details>}
    {o.closure_note&&<p><strong>Closure: </strong>{o.closure_note}</p>}
    <div className="proc-actions"><button type="button" className="proc-secondary" disabled={w.busy} onClick={()=>w.download("/orders/"+o.id+"/pdf",po(o.id))}>Download PO PDF</button>
      {o.order_status==="Draft"&&<><button type="button" className="proc-secondary" disabled={w.busy} onClick={()=>onEdit(o)}>Edit draft</button><button type="button" disabled={w.busy} onClick={()=>{if(window.confirm("Issue this purchase order? Supplier, warehouse, items and price will be locked. This does not send an email or place an external order."))w.save("/orders/"+o.id+"/issue","POST",{},"Purchase order issued.")}}>Issue PO</button></>}
      {outstanding(o)&&<button type="button" disabled={w.busy} onClick={()=>{R(!receive);C(false)}}>{receive?"Hide receipt form":"Receive goods"}</button>}
      {["Draft","Issued","Partially received"].includes(o.order_status)&&<button type="button" className="proc-secondary" disabled={w.busy} onClick={()=>{C(!closing);R(false)}}>{o.order_status==="Partially received"?"Close remaining quantity":"Cancel order"}</button>}
    </div>
    {receive&&outstanding(o)&&<ReceiptForm w={w} order={o} items={items} close={()=>R(false)}/>}
    {closing&&["Draft","Issued","Partially received"].includes(o.order_status)&&<Form w={w} submit="Confirm closure" onSubmit={async v=>{
      if(!window.confirm("Close this purchase order? Previously received stock is not reversed."))return null;
      const r=await w.save("/orders/"+o.id+"/close","POST",v,r=>"Purchase order "+r.status.toLowerCase()+".");if(r)C(false);return r;
    }}><label>Closure reason<textarea name="reason" maxLength={500} required rows={2}/></label></Form>}
    {receipts.length>0&&<details><summary>Goods receipts ({receipts.length})</summary>{receipts.map(r=><div className="proc-receipt-row" key={r.id}><span>{grn(r.id)} · {r.delivery_reference} · {r.received_date}</span><button type="button" className="proc-secondary" disabled={w.busy} onClick={()=>w.download("/receipts/"+r.id+"/pdf",grn(r.id))}>Download GRN</button></div>)}</details>}
  </Card>;
}
function Orders({w,seed,clearSeed}){
  const [search,S]=useState(""),[filter,F]=useState("All"),[editing,E]=useState(null),[create,C]=useState(Boolean(seed));
  const rows=w.data.orders.filter(o=>(filter==="All"||o.order_status===filter)&&[po(o.id),obj(o.supplier_snapshot).company_name,obj(o.buyer_snapshot).warehouse_name].join(" ").toLowerCase().includes(search.toLowerCase()));
  const draft=w.data.orders.find(o=>equal(o.id,editing)&&o.order_status==="Draft");
  return <><div className="co-heading"><h4>Purchase orders</h4><button type="button" onClick={()=>{C(!create);E(null);clearSeed()}}>{create?"Hide new order form":"New purchase order"}</button></div>
    {create&&<DraftForm key={seed?key(seed.warehouse_id,seed.product_id):"new"} w={w} seed={seed} onDone={()=>{C(false);clearSeed()}}/>}
    {draft&&<DraftForm key={draft.id+":"+draft.updated_at} w={w} order={draft} onDone={()=>E(null)}/>}
    <div className="proc-filters"><input placeholder="Search PO, supplier or warehouse" aria-label="Search purchase orders" value={search} onChange={e=>S(e.target.value)}/><select aria-label="Filter order status" value={filter} onChange={e=>F(e.target.value)}>{["All",...statuses].map(s=><option key={s}>{s}</option>)}</select></div>
    {!rows.length?<Empty>No matching purchase orders.</Empty>:rows.map(o=><OrderCard key={o.id+":"+o.order_status} w={w} order={o} onEdit={o=>{E(o.id);C(false);clearSeed()}}/>)}
  </>;
}
function Receipts({w}){
  const [search,S]=useState("");
  const rows=w.data.receipts.filter(r=>[grn(r.id),po(r.purchase_order_id),r.delivery_reference].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <><div className="co-heading"><h4>Goods receipt register</h4><input aria-label="Search receipts" placeholder="Search GRN, PO or delivery reference" value={search} onChange={e=>S(e.target.value)}/></div>
    {!rows.length?<Empty>No goods receipts found.</Empty>:<Rows head={["Receipt","PO","Delivery reference","Accepted units","Received","Document"]}>{rows.map(r=><tr key={r.id}><td>{grn(r.id)}</td><td>{po(r.purchase_order_id)}</td><td>{r.delivery_reference}</td><td>{w.data.receipt_items.filter(i=>equal(i.receipt_id,r.id)).reduce((n,i)=>n+Number(i.received_qty),0)}</td><td>{r.received_date}</td><td><button className="proc-secondary" type="button" disabled={w.busy} onClick={()=>w.download("/receipts/"+r.id+"/pdf",grn(r.id))}>PDF</button></td></tr>)}</Rows>}
  </>;
}
function Reorder({w,create}){
  const d=w.data,incoming=new Map();
  for(const o of d.orders.filter(outstanding))for(const i of d.items.filter(i=>equal(i.purchase_order_id,o.id))){
    const k=key(o.warehouse_id,i.product_id);incoming.set(k,(incoming.get(k)||0)+openQty(i));
  }
  const rows=d.stocks.filter(s=>Number(s.on_hand)-Number(s.reserved)<=Number(s.reorder_level)).map(s=>{
    const available=Number(s.on_hand)-Number(s.reserved),pending=incoming.get(key(s.warehouse_id,s.product_id))||0,projected=available+pending;
    return {...s,available,pending,projected,suggested:Math.max(0,Number(s.reorder_level)+1-projected)};
  });
  return <><h4>Reorder planning</h4><p>Existing warehouse products at or below their reorder level. Incoming includes only issued and partially received purchases. Suggested quantities bring projected availability above the reorder level; review actual demand before ordering.</p>
    {!rows.length?<Empty>No configured stock locations are at or below their reorder level.</Empty>:<Rows head={["Warehouse / product","Available","Reorder level","Incoming","Projected","Suggested","Action"]}>{rows.map(s=><tr key={key(s.warehouse_id,s.product_id)}><td><strong>{d.products.find(p=>equal(p.id,s.product_id))?.name}</strong><small>{d.warehouses.find(w=>equal(w.id,s.warehouse_id))?.name}</small></td><td>{s.available}</td><td>{s.reorder_level}</td><td>{s.pending}</td><td>{s.projected}</td><td>{s.suggested}</td><td><button disabled={w.busy||!s.suggested} onClick={()=>create({...s,suggested:Math.min(10000,s.suggested)})}>Draft PO</button></td></tr>)}</Rows>}
  </>;
}
function Overview({w}){
  const d=w.data,open=d.orders.filter(outstanding),overdue=open.filter(o=>o.expected_date&&o.expected_date<d.today);
  const orderIds=new Set(open.map(o=>String(o.id))),pending=d.items.filter(i=>orderIds.has(String(i.purchase_order_id)));
  const value=pending.reduce((n,i)=>n+openQty(i)*Number(i.unit_cost_paise),0);
  const receivedValue=d.receipt_items.reduce((n,i)=>n+Number(i.received_qty)*Number(i.unit_cost_paise),0);
  return <><Kpis items={[["Active suppliers",d.suppliers.filter(s=>active(s.is_active)).length],["Draft orders",d.orders.filter(o=>o.order_status==="Draft").length],["Open issued orders",open.length],["Overdue orders",overdue.length],["Incoming units",pending.reduce((n,i)=>n+openQty(i),0)],["Outstanding order value",money(value)],["Accepted goods value",money(receivedValue)],["Goods receipts",d.receipts.length]]}/>
    <div className="proc-cards"><Card><h4>Purchase order status</h4>{statuses.map(s=>{const n=d.orders.filter(o=>o.order_status===s).length;return <div className="proc-chart-row" key={s}><span>{s}</span><progress max={Math.max(1,d.orders.length)} value={n}/><strong>{n}</strong></div>})}</Card>
    <Card><h4>Overdue deliveries</h4>{!overdue.length?<Empty>No overdue issued orders.</Empty>:overdue.map(o=><p key={o.id}><strong>{po(o.id)}</strong> · {obj(o.supplier_snapshot).company_name} · Expected {o.expected_date}</p>)}<p className="proc-muted">Amounts are agreed purchase values, not confirmed payments or a financial ledger.</p></Card></div>
    <h4>Supplier summary</h4>{!d.suppliers.length?<Empty>Register suppliers to start tracking procurement.</Empty>:<Rows head={["Supplier","Issued / completed POs","Open POs","Outstanding order value","Accepted units"]}>{d.suppliers.map(s=>{
      const orders=d.orders.filter(o=>equal(o.supplier_id,s.id)),ids=new Set(orders.filter(outstanding).map(o=>String(o.id))),allIds=new Set(orders.map(o=>String(o.id)));
      const lines=d.items.filter(i=>allIds.has(String(i.purchase_order_id)));
      return <tr key={s.id}><td>{s.company_name}</td><td>{orders.filter(o=>o.issued_at).length}</td><td>{ids.size}</td><td>{money(lines.filter(i=>ids.has(String(i.purchase_order_id))).reduce((n,i)=>n+openQty(i)*Number(i.unit_cost_paise),0))}</td><td>{lines.reduce((n,i)=>n+Number(i.received_qty),0)}</td></tr>
    })}</Rows>}</>;
}
export default function Procurement({api,token}){
  const w=useProcurement(api,token),[tab,T]=useState("Overview"),[seed,S]=useState(null);
  return <section className="commerce-v5 procurement-v53">
    <div className="co-heading"><div><h3>Procurement &amp; suppliers</h3><p>Purchase orders, inbound receipts and warehouse replenishment</p></div><button onClick={w.refresh} disabled={w.busy}>Refresh</button></div>
    {w.error&&<p className="co-error" role="alert">{w.error}</p>}{w.notice&&<p className="co-success" role="status">{w.notice}</p>}
    {!w.loaded&&w.busy&&<p role="status">Loading purchase records…</p>}
    {w.loaded&&<><div className="proc-tabs">{["Overview","Suppliers","Purchase orders","Goods receipts","Reorder planning"].map(s=><button key={s} className={s===tab?"":"proc-secondary"} aria-pressed={s===tab} onClick={()=>{T(s);S(null)}}>{s}</button>)}</div>
      {tab==="Overview"&&<Overview w={w}/>}
      {tab==="Suppliers"&&<Suppliers w={w}/>}
      {tab==="Purchase orders"&&<Orders w={w} seed={seed} clearSeed={()=>S(null)}/>}
      {tab==="Goods receipts"&&<Receipts w={w}/>}
      {tab==="Reorder planning"&&<Reorder w={w} create={s=>{S(s);T("Purchase orders")}}/>}
    </>}
  </section>;
}
