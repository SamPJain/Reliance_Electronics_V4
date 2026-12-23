"use strict";
const obj=v=>typeof v==="string"?JSON.parse(v):v;
const poNumber=id=>"RE-PO-"+String(id).padStart(6,"0");
const grnNumber=id=>"RE-GRN-"+String(id).padStart(6,"0");
const money=n=>{
  n=Number(n);return (n/100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
};
const ascii=v=>String(v??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[\u2010-\u2015]/g,"-").replace(/[^\x20-\x7e]/g,"?");
const esc=v=>ascii(v).replace(/[\\()]/g,"\\$&");
function wrap(v,width=82){
  let line=ascii(v),lines=[];
  while(line.length>width){let n=line.lastIndexOf(" ",width);if(n<1)n=width;lines.push(line.slice(0,n));line=line.slice(n).trimStart();}
  lines.push(line);return lines;
}
function render(title,ref,lines){
  const pages=[];
  for(let i=0;i<lines.length;i+=40)pages.push(lines.slice(i,i+40));
  const objs=["<< /Type /Catalog /Pages 2 0 R >>","","<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
  const kids=[];
  pages.forEach((body,i)=>{
    const stream=[
      "0.07 0.18 0.27 rg 0 750 595 92 re f",
      "1 1 1 rg BT /F2 20 Tf 42 803 Td (RELIANCE ELECTRONICS) Tj ET",
      "1 1 1 rg BT /F2 13 Tf 42 778 Td ("+esc(title+" "+ref)+") Tj ET",
      "0.08 0.15 0.23 rg BT /F1 10 Tf 42 726 Td 16 TL "+body.map(line=>"("+esc(line)+") Tj T*").join("\n")+" ET",
      "0.7 0.76 0.8 RG 42 63 m 553 63 l S",
      "0.3 0.35 0.4 rg BT /F1 9 Tf 42 45 Td ("+esc(ref+" | Page "+(i+1)+" / "+pages.length)+") Tj ET"
    ].join("\n"),id=objs.length+1;
    kids.push(id);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id+1} 0 R >>`,`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  objs[1]=`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(n=>n+" 0 R").join(" ")}] >>`;
  let out="%PDF-1.4\n",offsets=[];
  objs.forEach((o,i)=>{offsets.push(Buffer.byteLength(out));out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const start=Buffer.byteLength(out);
  out+=`xref\n0 ${offsets.length+1}\n0000000000 65535 f \n${offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")}trailer\n<< /Size ${offsets.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(out,"ascii");
}
function orderPdf(order,items){
  const s=obj(order.supplier_snapshot),b=obj(order.buyer_snapshot),body=[];
  const add=(v="")=>String(v).split(/\r?\n/).forEach(l=>body.push(...wrap(l)));
  add("Status: "+order.order_status+(order.order_status==="Draft"?" - NOT ISSUED":""));
  add("Created: "+(order.created_date||"")+"   Issued: "+(order.issued_date||"Not issued"));
  add("Expected delivery: "+(order.expected_date||"Not specified"));
  add("");add("BUYER");add(b.name);if(b.address)add(b.address);if(b.email)add(b.email);if(b.gstin)add("GSTIN: "+b.gstin);
  add("");add("SUPPLIER");add(s.company_name);if(s.contact_name)add(s.contact_name);if(s.address_text)add(s.address_text);if(s.email_address)add(s.email_address);if(s.phone_number)add(s.phone_number);if(s.tax_reference)add("Tax reference: "+s.tax_reference);
  add("");add("DELIVER TO: "+b.warehouse_name);if(b.warehouse_location)add(b.warehouse_location);
  add("");add("ORDERED PRODUCTS (INR)");
  add("Description".padEnd(33)+"Qty".padStart(7)+"Unit cost".padStart(17)+"Line value".padStart(21));add("-".repeat(78));
  for(const item of items){
    const [first,...rest]=wrap(item.product_name,31);
    add(first.padEnd(33)+String(item.ordered_qty).padStart(7)+money(item.unit_cost_paise).padStart(17)+money(Number(item.unit_cost_paise)*Number(item.ordered_qty)).padStart(21));
    rest.forEach(l=>add("  "+l));
  }
  add("-".repeat(78));add("TOTAL AGREED ORDER VALUE (INR): "+money(order.total_paise));
  if(order.terms_text){add("");add("DELIVERY / COMMERCIAL TERMS");add(order.terms_text);}
  if(order.closure_note){add("");add("Closure: "+order.closure_note);}
  add("");add("Commercial purchase order; not a supplier tax invoice or payment record.");
  return render("PURCHASE ORDER",poNumber(order.id),body);
}
function receiptPdf(receipt,order,items){
  const b=obj(order.buyer_snapshot),s=obj(order.supplier_snapshot),body=[];
  const add=(v="")=>String(v).split(/\r?\n/).forEach(l=>body.push(...wrap(l)));
  add("Purchase order: "+poNumber(order.id));add("Receipt date: "+receipt.received_date);
  add("Delivery reference: "+receipt.delivery_reference);add("Supplier: "+s.company_name);
  add("Warehouse: "+b.warehouse_name);if(b.warehouse_location)add(b.warehouse_location);
  add("");add("ACCEPTED GOODS");
  items.forEach(item=>{add(item.product_name);add("  Accepted quantity: "+item.received_qty);});
  add("");add("Total units accepted: "+items.reduce((sum,i)=>sum+Number(i.received_qty),0));
  if(receipt.receipt_note){add("");add("RECEIPT NOTES");add(receipt.receipt_note);}
  add("");add("Stock receipt record; does not certify product quality or record payment.");
  return render("GOODS RECEIPT NOTE",grnNumber(receipt.id),body);
}
module.exports={poNumber,grnNumber,orderPdf,receiptPdf};
