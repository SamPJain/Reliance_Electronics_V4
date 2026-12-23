const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const commerce = require("../commerce");

test("V5 startup DDL quotes MySQL reserved identifiers and keeps the existing table names",async()=>{
  const queries=[];
  const db={async query(sql){
    // The real MySQL parser rejects an unquoted LINES column declaration.
    // This regression test guards that exact syntax, without needing credentials.
    assert.doesNotMatch(sql,/(?:^|[,\s])lines\s+JSON\b/i);
    queries.push(sql);
  }};
  const auth=(_req,_res,next)=>next();
  const mounted=commerce(express(),db,{auth,managers:auth});
  await mounted.init();
  assert.equal(queries.length,5);
  assert.match(queries[1],/`reserved` INT/);
  assert.match(queries[2],/`lines` JSON NOT NULL/);
  assert.deepEqual(queries.map(q=>q.match(/CREATE TABLE IF NOT EXISTS (\w+)/)[1]),commerce.backupTables);
});

test("V5 table initialization reports the exact table on a parse error",async()=>{
  const error=Object.assign(new Error("simulated SQL parse error"),{code:"ER_PARSE_ERROR"});
  const db={async query(sql){if(sql.includes("CREATE TABLE IF NOT EXISTS v5_order_allocations"))throw error;}};
  const auth=(_req,_res,next)=>next();
  const mounted=commerce(express(),db,{auth,managers:auth});
  await assert.rejects(mounted.init(),e=>e.code==="ER_PARSE_ERROR"&&e.startupStep==="V5 schema: v5_order_allocations");
});
