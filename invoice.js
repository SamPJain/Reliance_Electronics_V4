"use strict";

const fail = message => Object.assign(new Error(message),{status:400});
const parseJson = value => typeof value === "string" ? JSON.parse(value) : value;
const txt=(v,max=250)=>typeof v==="string"?v.trim().slice(0,max):"";
const cents=(v,label)=>{
  const n=Number(v);
  if(v==null||v===""||!Number.isSafeInteger(n)||n<0)throw fail("Invalid invoice "+label);
  return n;
};
const invoiceNumber = id => "RE-INV-"+String(id).padStart(6,"0");
const formatMoney = n => (n/100).toFixed(2);

// Immutable snapshot: no mutable catalogue prices or client-supplied totals.
function invoiceSnapshot(q,billing={},env={}){
  billing=billing||{};
  const buyer=parseJson(q.customer), rawItems=parseJson(q.items);
  if(!buyer||!Array.isArray(rawItems)||!rawItems.length||rawItems.length>50)throw fail("Invalid quotation for invoice");
  const items=rawItems.map(i=>{
    const name=txt(i.name,200),qty=Number(i.qty),price=cents(i.price,"unit price");
    if(!name||!Number.isSafeInteger(qty)||qty<1||qty>10000||!Number.isSafeInteger(qty*price))throw fail("Invalid invoice item");
    return {name,qty,price,amount:qty*price};
  });
  const subtotal=cents(q.subtotal,"subtotal"),discount=cents(q.discount,"discount"),tax=cents(q.tax,"tax"),total=cents(q.total,"total");
  if(items.reduce((s,i)=>s+i.amount,0)!==subtotal||discount>subtotal||subtotal-discount+tax!==total)
    throw fail("Quotation totals do not reconcile; check the quotation before generating an invoice");
  return {
    currency:"INR",order_id:q.order_id,quote_id:q.quote_id,
    seller:{name:txt(env.INVOICE_SELLER_NAME,150)||"Reliance Electronics",
      email:txt(env.INVOICE_SELLER_EMAIL,254)||"info@reliance-india.com",
      address:txt(env.INVOICE_SELLER_ADDRESS,500),gstin:txt(env.INVOICE_SELLER_GSTIN,30)},
    customer:{name:txt(buyer.name,150),company:txt(buyer.company,200),email:txt(buyer.email,254),
      address:txt(billing.address,500),gstin:txt(billing.gstin,30)},
    items,subtotal,discount,tax,total
  };
}

// Standard PDF fonts, no network or external service required.
// ASCII fallback matches the existing quotation PDF engine; amounts use INR.
const ascii = v => String(v??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[\u2010-\u2015]/g,"-").replace(/[^\x20-\x7e]/g,"?");
const escapePdf = v => ascii(v).replace(/[\\()]/g,"\\$&");
function wrapLine(v,max=82){
  const a=ascii(v);
  if(!a)return [""];
  const lines=[];
  let current=a;
  while(current.length>max){
    let cut=current.lastIndexOf(" ",max);
    if(cut<1)cut=max;
    lines.push(current.slice(0,cut));
    current=current.slice(cut).trimStart();
  }
  lines.push(current);return lines;
}
function invoicePdf(row){
  const s=parseJson(row.snapshot);
  const number=invoiceNumber(row.id);
  const body=[];
  const add=(value,limit=82)=>{for(const line of String(value??"").split(/\r?\n/))body.push(...wrapLine(line,limit));};
  add("Order: RE-ORD-"+s.order_id+"   Quotation: RE-"+s.quote_id);
  add("Invoice date: "+String(row.issued_date||row.created_at||"").slice(0,10)+"   Currency: INR");
  add("");
  add("SELLER");add(s.seller.name);
  if(s.seller.address)add(s.seller.address);
  add(s.seller.email);
  if(s.seller.gstin)add("GSTIN: "+s.seller.gstin);
  add("");
  add("BILL TO");add(s.customer.name);
  if(s.customer.company)add(s.customer.company);
  add(s.customer.email);
  if(s.customer.address)add(s.customer.address);
  if(s.customer.gstin)add("GSTIN: "+s.customer.gstin);
  add("");
  add("ITEMS (INR)");
  const tableHeader="Description".padEnd(38)+"Qty".padStart(6)+"Unit price".padStart(16)+"Amount".padStart(18);
  add(tableHeader);add("-".repeat(78));
  for(const item of s.items){
    const [first,...rest]=wrapLine(item.name,36);
    body.push(first.padEnd(38)+String(item.qty).padStart(6)+formatMoney(item.price).padStart(16)+formatMoney(item.amount).padStart(18));
    body.push(...rest.map(line=>"  "+line));
  }
  add("-".repeat(78));
  add("Subtotal (INR): "+formatMoney(s.subtotal));
  add("Discount (INR): "+formatMoney(s.discount));
  add("Tax from quotation (INR): "+formatMoney(s.tax));
  add("TOTAL (INR): "+formatMoney(s.total));
  add("");
  add("Commercial invoice / billing record. Payment status is tracked on the order.");
  add("Tax details are based on the accepted quotation. Verify statutory invoice requirements before use.");
  const pages=[];
  for(let i=0;i<body.length;i+=40)pages.push(body.slice(i,i+40));
  const objs=["<< /Type /Catalog /Pages 2 0 R >>","","<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
  const kids=[];
  pages.forEach((lines,i)=>{
    const cmds=[
      "0.07 0.18 0.27 rg 0 750 595 92 re f",
      "1 1 1 rg BT /F2 20 Tf 42 803 Td (RELIANCE ELECTRONICS) Tj ET",
      "1 1 1 rg BT /F2 13 Tf 42 778 Td ("+escapePdf("INVOICE "+number)+") Tj ET",
      "0.08 0.15 0.23 rg BT /F1 10 Tf 42 726 Td 16 TL "+lines.map(line=>"("+escapePdf(line)+") Tj T*").join("\n")+" ET",
      "0.7 0.76 0.8 RG 42 63 m 553 63 l S",
      "0.3 0.35 0.4 rg BT /F1 9 Tf 42 45 Td ("+escapePdf(number+" | Page "+(i+1)+" / "+pages.length)+") Tj ET"
    ];
    const stream=cmds.join("\n"), id=objs.length+1;
    kids.push(id);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id+1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  objs[1]=`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(n=>n+" 0 R").join(" ")}] >>`;
  let out="%PDF-1.4\n", offsets=[];
  objs.forEach((o,i)=>{offsets.push(Buffer.byteLength(out));out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const start=Buffer.byteLength(out);
  out+=`xref\n0 ${offsets.length+1}\n0000000000 65535 f \n${offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")}trailer\n<< /Size ${offsets.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(out,"ascii");
}

module.exports={parseJson,invoiceSnapshot,invoicePdf,invoiceNumber};
