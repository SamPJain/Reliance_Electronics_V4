const test=require("node:test");
const assert=require("node:assert/strict");
const helpers=import("../src/availability.mjs");
test("rank warehouses by shortage after reservations, including missing stock",async()=>{
  const {warehouseOptions}=await helpers;
  const warehouses=[{id:1},{id:2}];
  const stocks=[{warehouse_id:1,product_id:3,on_hand:4,reserved:3},
    {warehouse_id:2,product_id:3,on_hand:2,reserved:0},
    {warehouse_id:2,product_id:4,on_hand:5,reserved:0}];
  assert.deepEqual(warehouseOptions(warehouses,stocks,new Map([["3",2],["4",3]])),
    [{id:2,missing:0},{id:1,missing:4}]);
  assert.equal(warehouseOptions(warehouses,stocks,new Map())[0].missing,null);
});
test("combine invoice, warehouse and reservation filters including legacy orders",async()=>{
  const {invoiceRows}=await helpers;
  const rows=[{invoice_id:7,warehouse:"North",allocation_status:"Reserved"},{order_id:2}];
  assert.deepEqual(invoiceRows(rows,"north","issued","Reserved"),[rows[0]]);
  assert.deepEqual(invoiceRows(rows,"RE-INV-000007","all","Released"),[]);
  assert.deepEqual(invoiceRows(rows,"","pending","None"),[rows[1]]);
});
