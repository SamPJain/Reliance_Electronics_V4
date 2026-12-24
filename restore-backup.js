require("dotenv").config();
const fs=require("fs/promises"),mysql=require("mysql2/promise");
const tables=["products","enquiries","v3_users","v3_leads","v3_activities","v3_quotes","v3_audit","v3_backups","v4_customers","v4_customer_quotes","v4_orders","v4_order_events","reliance_catalog_migrations",...require("./commerce").backupTables,...require("./service").backupTables,...require("./technician").backupTables,...require("./procurement").backupTables,...require("./dealer").backupTables,...require("./payments").backupTables,...require("./resources").backupTables];
async function main(){
 if(process.env.RESTORE_CONFIRM!=="EMPTY_STAGING_ONLY"||!process.argv[2])throw Error("Set RESTORE_CONFIRM=EMPTY_STAGING_ONLY and supply backup filename");
 const data=JSON.parse(await fs.readFile(process.argv[2],"utf8"));
 if(data.version!==1||!tables.slice(0,8).every(t=>Array.isArray(data.tables[t])))throw Error("Invalid backup");
 const c=await mysql.createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
 try{await c.beginTransaction();for(const t of tables){const [[r]]=await c.query("SELECT COUNT(*) n FROM `"+t+"`");if(Number(r.n)!==0)throw Error("Target table not empty: "+t);}
 for(const t of tables){const [cols]=await c.query("SHOW COLUMNS FROM `"+t+"`");const allowed=new Set(cols.map(x=>x.Field));for(const row of (data.tables[t]||[])){const keys=Object.keys(row);if(!keys.length||keys.some(k=>!allowed.has(k)))throw Error("Unexpected backup columns");const vals=keys.map(k=>{const v=row[k];if(v===null)return null;const type=cols.find(x=>x.Field===k).Type;if(type==="json")return typeof v==="string"?v:JSON.stringify(v);if(/^(datetime|timestamp|date)/.test(type)&&typeof v==="string"&&v.includes("T"))return type==="date"?v.slice(0,10):new Date(v);return v;});await c.execute("INSERT INTO `"+t+"` ("+keys.map(k=>"`"+k+"`").join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")",vals);}}await c.commit();console.log("Restore complete. Sessions intentionally excluded.");}catch(e){await c.rollback();throw e;}finally{await c.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
