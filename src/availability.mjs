export function warehouseOptions(warehouses, stocks, requirements) {
  const balances = new Map(stocks.map(s => [
    s.warehouse_id + ":" + s.product_id, Number(s.on_hand) - Number(s.reserved)
  ]));
  return warehouses.map(w => {
    let missing = 0;
    for (const [id, qty] of requirements) {
      missing += Math.max(0, qty - (balances.get(w.id + ":" + id) ?? 0));
    }
    return { ...w, missing: requirements.size ? missing : null };
  }).sort((a,b) => a.missing - b.missing);
}

export function invoiceRows(rows, query, issued, allocation) {
  const search = query.trim().toLowerCase();
  return rows.filter(r => {
    if (issued !== "all" && (issued === "issued") !== Boolean(r.invoice_id)) return false;
    if (allocation !== "all" && (r.allocation_status || "None") !== allocation) return false;
    return [r.customer, r.email, "RE-ORD-"+r.order_id, r.warehouse,
      r.invoice_id ? "RE-INV-"+String(r.invoice_id).padStart(6,"0") : ""]
      .join(" ").toLowerCase().includes(search);
  });
}
