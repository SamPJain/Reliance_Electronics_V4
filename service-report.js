"use strict";

const fail=message=>Object.assign(Error(message),{status:400});
const text=(value,max,label,required=false)=>{
  const v=typeof value==="string"?value.trim():"";
  if((required&&!v)||v.length>max)throw fail(label+(required?" is required":"")+" (maximum "+max+" characters)");
  return v;
};
const outcomes=["Service completed","Follow-up recommended"];
function reportDetails(body={}){
  if(!body||typeof body!=="object"||Array.isArray(body))throw fail("Enter service report details");
  const work=text(body.work_performed,2000,"Work performed",true);
  const findings=text(body.findings,1500,"Findings");
  const parts=text(body.parts_used,500,"Parts used");
  const followup=text(body.followup,1000,"Follow-up notes",body.outcome==="Follow-up recommended");
  if(!outcomes.includes(body.outcome))throw fail("Select a valid service outcome");
  const raw=body.minutes;
  let minutes=null;
  if(raw!==undefined&&raw!==null&&raw!==""){
    if(!["string","number"].includes(typeof raw)||!/^\d+$/.test(String(raw))||!Number.isSafeInteger(Number(raw))||Number(raw)>14400)throw fail("Enter valid actual labour minutes (0–14400)");
    minutes=Number(raw);
  }
  return {work_performed:work,findings,parts_used:parts,followup,outcome:body.outcome,minutes};
}
const number=id=>"RE-SR-"+String(id).padStart(6,"0");
const jobNumber=(kind,id)=>kind==="ticket"?"RE-SVC-"+String(id).padStart(6,"0"):"RE-MNT-"+String(id).padStart(6,"0");
function snapshot(job,kind,tech,details,issuedAt){
  if(!["ticket","maintenance"].includes(kind))throw fail("Invalid service job");
  return {
    kind,job_id:job.id,job_reference:jobNumber(kind,job.id),
    equipment:{product:job.product_name,serial:job.serial_number,site:job.installation_site||""},
    customer:{name:job.customer_name},technician:{id:tech.id,name:tech.display_name},
    job_description:kind==="ticket"?job.subject_line:job.task_description,
    scheduled_for:kind==="maintenance"?job.scheduled_date:null,
    issued_at:issuedAt.toISOString(),...details
  };
}
const ascii=v=>String(v??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[\u2010-\u2015]/g,"-").replace(/[^\x20-\x7e]/g,"?");
const escapePdf=v=>ascii(v).replace(/[\\()]/g,"\\$&");
function wrapLine(v,width=82){
  let line=ascii(v),lines=[];
  while(line.length>width){
    let n=line.lastIndexOf(" ",width);
    if(n<1)n=width;
    lines.push(line.slice(0,n));line=line.slice(n).trimStart();
  }
  lines.push(line);return lines;
}
function reportPdf(row){
  const s=typeof row.snapshot==="string"?JSON.parse(row.snapshot):row.snapshot;
  const body=[],ref=number(row.id);
  const add=value=>String(value??"").split(/\r?\n/).forEach(line=>body.push(...wrapLine(line)));
  add("Service job: "+s.job_reference);
  add("Issued: "+s.issued_at);
  if(s.scheduled_for)add("Scheduled visit: "+s.scheduled_for);
  add("Customer: "+s.customer.name);add("Product: "+s.equipment.product);add("Serial number: "+s.equipment.serial);
  if(s.equipment.site)add("Installation site: "+s.equipment.site);
  add("Technician: "+s.technician.name);add("Requested work: "+s.job_description);add("");
  add("WORK PERFORMED");add(s.work_performed);add("");
  add("FINDINGS");add(s.findings||"Not recorded");add("");
  add("PARTS / MATERIALS");add(s.parts_used||"Not recorded");add("");
  add("SERVICE OUTCOME: "+s.outcome);
  add("Actual labour minutes: "+(s.minutes===null?"Not recorded":s.minutes));
  add("Follow-up: "+(s.followup||"None recorded"));add("");
  add("Service activity record. Not a statutory safety certificate or product performance certification.");
  const pages=[];
  for(let i=0;i<body.length;i+=40)pages.push(body.slice(i,i+40));
  const objs=["<< /Type /Catalog /Pages 2 0 R >>","","<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
  const kids=[];
  pages.forEach((lines,i)=>{
    const stream=[
      "0.07 0.18 0.27 rg 0 750 595 92 re f",
      "1 1 1 rg BT /F2 20 Tf 42 803 Td (RELIANCE ELECTRONICS) Tj ET",
      "1 1 1 rg BT /F2 13 Tf 42 778 Td ("+escapePdf("SERVICE REPORT "+ref)+") Tj ET",
      "0.08 0.15 0.23 rg BT /F1 10 Tf 42 726 Td 16 TL "+lines.map(line=>"("+escapePdf(line)+") Tj T*").join("\n")+" ET",
      "0.7 0.76 0.8 RG 42 63 m 553 63 l S",
      "0.3 0.35 0.4 rg BT /F1 9 Tf 42 45 Td ("+escapePdf(ref+" | Page "+(i+1)+" / "+pages.length)+") Tj ET"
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
module.exports={reportDetails,snapshot,reportPdf,number,jobNumber,outcomes};
