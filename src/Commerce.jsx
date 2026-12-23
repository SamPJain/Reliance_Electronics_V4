import { warehouseOptions, invoiceRows } from "./availability.mjs";
import React, { useEffect, useState } from "react";
import "./commerce.css";
const money = n => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(Number(n)/100);
const date = v => v ? String(v).slice(0,10) : "—";
const json = v => typeof v === "string" ? JSON.parse(v) : (v || []);
const number = id => "RE-INV-"+String(id).padStart(6,"0");
const available = stock => Number(stock.on_hand)-Number(stock.reserved);

function useCommerce(token,api,path,initial){
  const [data,D]=useState(initial), [busy,B]=useState(false), [error,E]=useState(""), [notice,N]=useState("");
  const call=(p,m="GET",b)=>api("/v5"+p,m,b,token);
  const load=async()=>D(await call(path));
  const run=async(fn,message="")=>{
    B(true);E("");N("");
    try { await fn(); if(message)N(message); }
    catch(e){E(e.message);}
    finally{B(false);}
  };
  useEffect(()=>{run(load)},[token,path]);
  return {data,busy,error,notice,call,load,run};
}
function Messages({error,notice}){
  return <>{error&&<p className="co-error" role="alert">{error}</p>}{notice&&<p className="co-success" role="status">{notice}</p>}</>;
}
const fields=e=>{e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget));};

function ReserveOrder({order,warehouses,products,stocks,busy,onReserve,onRelease}){
  const items=json(order.items);
  const [warehouse,W]=useState("");
  const [mappings,M]=useState(()=>items.map(i=>i.product_id||""));
  const productById=id=>products.find(p=>String(p.id)===String(id));
  const location=warehouses.find(w=>String(w.id)===String(order.warehouse_id));
  const rows=mappings.reduce((map,id,i)=>{if(id)map.set(String(id),(map.get(String(id))||0)+Number(items[i].qty));return map},new Map());
  const options=warehouseOptions(warehouses,stocks,rows);
  const shortages=warehouse && options.find(w=>String(w.id)===warehouse)?.missing !== 0;
  return <article className="co-order">
    <div className="co-heading"><h4>RE-ORD-{order.id} · {order.customer}</h4><span className={"co-tag "+(order.allocation_status==="Reserved"?"co-good":"")}>{order.allocation_status||"Not reserved"}</span></div>
    <p>{order.status}</p>
    {order.allocation_status==="Reserved"?<>
      <p><strong>Warehouse:</strong> {location?.name||order.warehouse_id}</p>
      <ul>{json(order.lines).map(l=><li key={l.product_id}>{productById(l.product_id)?.name||"Product #"+l.product_id} × {l.qty}</li>)}</ul>
      <button className="co-secondary" disabled={busy} type="button" onClick={()=>{if(window.confirm("Release the reserved stock for this order?"))onRelease(order.id)}}>Release reservation</button>
    </>:<form onSubmit={e=>{e.preventDefault();onReserve(order.id,{warehouse_id:warehouse,mappings:mappings.map(v=>v||null)})}}>
      {rows.size>0 && <p role="status">{options.filter(w=>w.missing===0).length} of {options.length} warehouses can supply all mapped items.</p>}
      <label>Warehouse<select required value={warehouse} onChange={e=>W(e.target.value)}><option value="">Select warehouse</option>{options.map(w=><option key={w.id} value={w.id}>{w.name}{w.missing===null?"":w.missing===0?" · In stock":" · Short by "+w.missing+" units"}</option>)}</select></label>
      {items.map((item,i)=><div className="co-line" key={i}>
        <p><strong>{item.name}</strong> × {item.qty}</p>
        <label>{item.product_id?"Linked catalogue product":"Map legacy/custom line to stock"}
          <select disabled={Boolean(item.product_id)} value={mappings[i]} onChange={e=>M(old=>old.map((x,j)=>j===i?e.target.value:x))}>
            <option value="">Non-stock item (no deduction)</option>
            {item.product_id&&!productById(item.product_id)&&<option value={item.product_id}>Unavailable product #{item.product_id}</option>}
            {products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>)}
      {warehouse&&[...rows].map(([id,qty])=>{const s=stocks.find(v=>String(v.warehouse_id)===warehouse&&String(v.product_id)===id);return <p key={id} className={s&&available(s)>=qty?"":"co-error"}>{productById(id)?.name||"Unavailable product"}: required {qty} · available {s?available(s):0}</p>})}
      <button type="submit" disabled={busy||!warehouse||!rows.size||Boolean(shortages)}>Reserve stock</button>
      {!!shortages&&<p className="co-error">Receive stock or select another warehouse before reserving.</p>}
    </form>}
  </article>;
}

export function InventoryManagement({token,api}){
  const w=useCommerce(token,api,"/inventory",{warehouses:[],products:[],stocks:[],movements:[],orders:[]});
  const [search,Q]=useState(""),[filter,F]=useState("all");
  const {warehouses,products,stocks,movements,orders}=w.data;
  const low=stocks.filter(s=>available(s)<=Number(s.reorder_level));
  const total=stocks.reduce((n,s)=>n+Number(s.on_hand),0);
  const reserved=stocks.reduce((n,s)=>n+Number(s.reserved),0);
  const refresh=()=>w.run(w.load);
  return <section className="commerce-v5">
    <div className="co-heading"><div><h3>Inventory management</h3><p>Warehouse stock, reservations and movement history</p></div><button disabled={w.busy} onClick={refresh}>Refresh stock</button></div>
    <Messages {...w}/>
    <div className="co-kpis">
      <div><small>On hand</small><strong>{total.toLocaleString("en-IN")}</strong></div>
      <div><small>Reserved</small><strong>{reserved.toLocaleString("en-IN")}</strong></div>
      <div><small>Available</small><strong>{(total-reserved).toLocaleString("en-IN")}</strong></div>
      <div className={low.length?"co-kpi-alert":""}><small>Low-stock locations</small><strong>{low.length}</strong></div>
    </div>
    <div className="co-two">
      <article><h4>Add warehouse</h4><form onSubmit={e=>{const v=fields(e),form=e.currentTarget;w.run(async()=>{await w.call("/warehouses","POST",v);form.reset();await w.load()},"Warehouse created")}}>
        <label>Warehouse name<input name="name" maxLength={120} required placeholder="Main warehouse"/></label>
        <label>Location<input name="location" maxLength={250} placeholder="City or address"/></label>
        <button disabled={w.busy}>Create warehouse</button>
      </form>
      {warehouses.map(x=><p key={x.id}><strong>{x.name}</strong>{x.location?" · "+x.location:""}</p>)}</article>
      <article><h4>Receive / adjust stock</h4><p>Positive units add stock; negative units deduct unreserved stock. Use 0 to set only the reorder level.</p>
      <form onSubmit={e=>{const v=fields(e);w.run(async()=>{await w.call("/stock-adjustments","POST",v);await w.load()},"Inventory updated")}}>
        <label>Warehouse<select required name="warehouse_id"><option value="">Choose</option>{warehouses.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label>
        <label>Product<select required name="product_id"><option value="">Choose</option>{products.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label>
        <label>Units to add or deduct<input name="delta" type="number" min={-1000000000} max={1000000000} step="1" defaultValue="0" required/></label>
        <label>Reorder level (optional)<input name="reorder_level" type="number" min="0" max={1000000000} step="1" placeholder="Keep current threshold"/></label>
        <label>Movement reason<input name="reason" maxLength={500} placeholder="Opening stock, receipt, adjustment"/></label>
        <button disabled={w.busy||!warehouses.length}>Save stock adjustment</button>
      </form></article>
    </div>
    <div className="co-heading"><h4>Stock by warehouse</h4><div className="co-filters"><input value={search} onChange={e=>Q(e.target.value)} aria-label="Search stock" placeholder="Search product or warehouse"/><select value={filter} onChange={e=>F(e.target.value)} aria-label="Stock filter"><option value="all">All stock</option><option value="low">Low stock</option></select></div></div>
    <div className="co-table"><table><thead><tr><th>Product</th><th>Warehouse</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Reorder at</th><th>Status</th></tr></thead>
      <tbody>{stocks.filter(s=>(filter==="all"||available(s)<=Number(s.reorder_level))&&(s.product+" "+s.warehouse).toLowerCase().includes(search.toLowerCase())).map(s=><tr key={s.product_id+":"+s.warehouse_id}><td>{s.product}</td><td>{s.warehouse}</td><td>{s.on_hand}</td><td>{s.reserved}</td><td>{available(s)}</td><td>{s.reorder_level}</td><td><span className={"co-tag "+(available(s)<=Number(s.reorder_level)?"co-warning":"co-good")}>{available(s)===0?"Out of stock":available(s)<=Number(s.reorder_level)?"Low stock":"In stock"}</span></td></tr>)}</tbody></table></div>
    {!stocks.length&&<p>No stock balances yet. Enter your actual opening quantities above.</p>}
    <h4>Reserve stock for orders</h4><p>Reserve one warehouse per order before dispatch. Dispatch will deduct reserved units automatically. Legacy and service lines are not deducted unless mapped to a product.</p>
    {!orders.length&&<p>No orders awaiting dispatch.</p>}
    {orders.map(o=><ReserveOrder key={o.id+":"+o.allocation_status+":"+o.warehouse_id} order={o} warehouses={warehouses} products={products} stocks={stocks} busy={w.busy}
      onReserve={(id,b)=>w.run(async()=>{await w.call("/orders/"+id+"/reserve","POST",b);await w.load()},"Stock reserved")}
      onRelease={id=>w.run(async()=>{await w.call("/orders/"+id+"/release","POST",{});await w.load()},"Reservation released")}/>)}
    <h4>Recent stock movements</h4>
    <div className="co-table"><table><thead><tr><th>Date</th><th>Product / warehouse</th><th>On hand Δ</th><th>Reserved Δ</th><th>Reason</th><th>Balance</th><th>User</th></tr></thead><tbody>{movements.map(m=><tr key={m.id}><td>{date(m.created_at)}</td><td>{m.product}<small>{m.warehouse}</small></td><td>{m.on_hand_delta>0?"+":""}{m.on_hand_delta}</td><td>{m.reserved_delta>0?"+":""}{m.reserved_delta}</td><td>{m.reason}{m.order_id?" · Order #"+m.order_id:""}</td><td>{m.on_hand_after} on hand / {m.reserved_after} reserved</td><td>{m.username}</td></tr>)}</tbody></table></div>
    {!movements.length&&<p>No stock movements yet.</p>}
  </section>;
}

export function InvoiceManagement({token,api}){
  const w=useCommerce(token,api,"/invoices",[]);
  const [q,Q]=useState(""),[filter,F]=useState("all");
  const [allocation,setAllocation]=useState("all");
  const visible=invoiceRows(w.data,q,filter,allocation);
  const invoices=w.data.filter(r=>r.invoice_id);
  const download=async id=>{
    const r=await fetch("/api/v5/invoices/"+id+"/pdf",{headers:{Authorization:"Bearer "+token}});
    if(!r.ok)throw Error("Invoice download failed");
    const url=URL.createObjectURL(await r.blob());
    const a=document.createElement("a");a.href=url;a.download=number(id)+".pdf";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <section className="commerce-v5">
    <div className="co-heading"><div><h3>Invoice management</h3><p>Invoices are created automatically with confirmed new orders. Generate missing invoices for older orders when needed.</p></div><button onClick={()=>w.run(w.load)} disabled={w.busy}>Refresh invoices</button></div>
    <Messages {...w}/>
    <div className="co-kpis"><div><small>Invoices generated</small><strong>{invoices.length}</strong></div><div><small>Order value invoiced</small><strong>{money(invoices.reduce((n,r)=>n+Number(r.total),0))}</strong></div><div><small>Orders without invoices</small><strong>{w.data.length-invoices.length}</strong></div></div>
    <p>Commercial invoice records use accepted quotation totals. Verify billing and tax details before statutory use.</p>
    <div className="co-filters"><input value={q} onChange={e=>Q(e.target.value)} placeholder="Order, invoice, customer or warehouse" aria-label="Search invoices"/><select value={filter} onChange={e=>F(e.target.value)} aria-label="Filter invoices"><option value="all">All orders</option><option value="issued">Invoiced</option><option value="pending">Not invoiced</option></select>
      <select aria-label="Stock reservation status" value={allocation} onChange={e=>setAllocation(e.target.value)}>
        <option value="all">All stock statuses</option>
        <option value="None">No allocation record</option>
        <option>Reserved</option><option>Released</option><option>Dispatched</option>
      </select>
    </div>
    {w.data.length>0 && <p role="status">{visible.length} matching orders · {money(visible.reduce((sum,r)=>sum+Number(r.total),0))} total order value</p>}
    {visible.map(r=><article key={r.order_id}>
      <div className="co-heading"><h4>{r.invoice_id?number(r.invoice_id):"RE-ORD-"+r.order_id}</h4><span className={"co-tag "+(r.invoice_id?"co-good":"co-warning")}>{r.invoice_id?"Generated":"Not invoiced"}</span></div>
      <p>{r.customer} · {r.email}</p><p>RE-ORD-{r.order_id} · {r.status} · <strong>{money(r.total)}</strong>{r.issued_date?" · "+date(r.issued_date):""}</p>
      <p>Stock: {r.allocation_status || "No allocation record"}{r.warehouse && " · "+r.warehouse}</p>
      {r.invoice_id?<><button disabled={w.busy} onClick={()=>w.run(()=>download(r.invoice_id))}>Download PDF</button><button className="co-secondary" disabled={w.busy} onClick={()=>{if(window.confirm("Email invoice to the customer?"))w.run(()=>w.call("/invoices/"+r.invoice_id+"/email","POST",{}),"Invoice email sent")}}>Email PDF</button></>:<form onSubmit={e=>{const billing=fields(e);if(window.confirm("Generate an invoice record for this existing order?"))w.run(async()=>{await w.call("/invoices","POST",{order_id:r.order_id,billing});await w.load()},"Invoice generated")}}>
        <label>Billing address (optional)<textarea name="address" maxLength={500}/></label><label>Customer GSTIN (optional)<input name="gstin" maxLength={30}/></label><button disabled={w.busy}>Generate invoice</button>
      </form>}
    </article>)}
    {!w.data.length&&<p>No confirmed orders yet.</p>}
  </section>;
}
