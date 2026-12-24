import React, {useState} from "react";
import {Link, useSearchParams} from "react-router-dom";
import {usePortal} from "./Portal";
import {searchProducts} from "./catalog-search.mjs";
import "./shop.css";
import {Downloads} from "./Resources";

function ShopItem({product:p}) {
  const {cart,setCart,compare,setCompare}=usePortal();
  const [qty,setQty]=useState("1");
  const [broken,setBroken]=useState(false);
  const selected=compare.includes(p.slug);
  const count=cart[p.slug] || 0;
  const remaining=10000-count;
  function add(e) {
    e.preventDefault();
    const n=Number(qty);
    if (!Number.isInteger(n) || n<1 || n>remaining) return;
    setCart(old=>({...old,[p.slug]:Math.min(10000,(old[p.slug]||0)+n)}));
    setQty("1");
  }
  return <article>
    <Link className="shop-detail" to={"/products/"+p.slug}>
      <div className="shop-photo">
        {p.image && !broken ? <img src={p.image} alt="" loading="lazy" onError={()=>setBroken(true)}/> : "Image unavailable"}
        {p.specifications?.model && <strong>{p.specifications.model}</strong>}
      </div>
      <small>{p.category}</small>
      <h2>{p.name} <span>↗</span></h2>
    </Link>
    <p>{p.short}</p>
    <Downloads product={p}/>
    <div className="shop-meta">
      <label><input type="checkbox" checked={selected} disabled={!selected && compare.length>=3}
        onChange={()=>setCompare(old=>old.includes(p.slug)?old.filter(s=>s!==p.slug):[...old,p.slug].slice(0,3))}/> Compare</label>
      <span aria-live="polite">{count ? count+" in RFQ" : "Price on request"}</span>
    </div>
    <form onSubmit={add}>
      <input aria-label={"Quantity for "+p.name} type="number" required min="1" max={remaining||1} disabled={!remaining} value={qty} onChange={e=>setQty(e.target.value)}/>
      <button disabled={!remaining}>{remaining?"Add to RFQ +":"Limit reached"}</button>
    </form>
  </article>;
}

export default function Shop(){
  const {products,loading,error,cart,compare}=usePortal();
  const [params,setParams]=useSearchParams();
  const q=params.get("q")||"";
  const categories=[...new Set(products.map(p=>p.category).filter(Boolean))].sort();
  const category=categories.includes(params.get("category"))?params.get("category"):"";
  const sort=params.get("sort")||"";
  const items=searchProducts(products,q,category,sort);
  function update(key,value){
    const next=new URLSearchParams(params);
    if(value) next.set(key,value); else next.delete(key);
    setParams(next,{replace:true,preventScrollReset:true});
  }
  return <div className="re-shop">
    <div className="shop-head"><div className="container">
      <small>Reliance Electronics / Shop</small>
      <h1>Security <em>equipment</em></h1>
      <p>Compare up to three products. Add quantities to your RFQ cart to request pricing and delivery details.</p>
    </div></div>
    <div className="container">
      <div className="shop-tools">
        <input type="search" aria-label="Search equipment" placeholder="Search by product or model" value={q} onChange={e=>update("q",e.target.value)}/>
        <select aria-label="Product category" value={category} onChange={e=>update("category",e.target.value)}>
          <option value="">All categories</option>
          {categories.map(c=><option key={c}>{c}</option>)}
        </select>
        <select aria-label="Sort equipment" value={sort} onChange={e=>update("sort",e.target.value)}>
          <option value="">Catalogue order</option><option value="asc">Name A–Z</option><option value="desc">Name Z–A</option>
        </select>
      </div>
      <div className="shop-bar">
        <span role="status">{error?"Catalogue unavailable":loading?"Loading products…":items.length+" of "+products.length+" products"}</span>
        {(q||category||sort)&&<button onClick={()=>setParams({})}>Clear filters</button>}
        <Link to="/compare">Compare ({compare.length}/3)</Link>
        <Link to="/rfq">RFQ cart ({Object.values(cart).reduce((a,b)=>a+b,0)}) →</Link>
      </div>
      {!items.length&&!loading&&!error&&<p>{products.length?"No matches. Try another model or clear the filters.":"No products available."} <Link to="/contact">Contact sales →</Link></p>}
      <div className="shop-grid">{items.map(p=><ShopItem key={p.slug} product={p}/>)}</div>
    </div>
  </div>;
}
