const test = require("node:test"),
  assert = require("node:assert/strict");
const dealer = require("../dealer");
const products = [{ id: 1, name: "Detector" }],
  profile = { prices: { 1: 105 }, tax_bps: 1800 };
const item = { product_id: 1, qty: 3, price: 1 };
test("dealer totals use assigned prices and rounded paise", () => {
  const r = dealer.calculate([item], products, profile, 372);
  assert.equal(r.items[0].price, 105);
  assert.deepEqual([r.subtotal, r.tax, r.total], [315, 57, 372]);
  assert.throws(
    () => dealer.calculate([item], products, profile, 371),
    /credit/,
  );
});
test("bulk orders reject invalid quantities, unpriced and duplicate products", () => {
  for (const items of [
    [],
    [item, item],
    [{ ...item, product_id: 3 }],
    ...[0, -1, 1.4, 10001].map((qty) => [{ ...item, qty }]),
  ])
    assert.throws(() => dealer.calculate(items, products, profile, 10000));
  assert.throws(() =>
    dealer.calculate([item], products, { prices: {} }, 10000),
  );
});
test("pending holds, payment releases and limit changes", () => {
  assert.deepEqual(
    dealer.exposure([
      { state: "Pending", total: 45 },
      { state: "Approved", total: 60, paid: 10 },
      { state: "Rejected", total: 50 },
    ]),
    { pending: 45, outstanding: 50 },
  );
  const terms = {
    ...profile,
    enabled: true,
    kind: "Distributor",
    credit_limit: 95,
  };
  assert.throws(() => dealer.terms(terms, products, 96));
  assert.throws(() =>
    dealer.terms({ ...terms, prices: { 2: 100 } }, products, 0),
  );
  assert.equal(dealer.terms(terms, products, 95)[0], "Distributor");
});
test("dealer routes enforce account and staff middleware", () => {
  const routes = {},
    auth = () => {},
    managers = () => {},
    customer = () => {};
  const app = Object.fromEntries(
    ["get", "put", "post"].map((m) => [
      m,
      (url, ...handlers) => (routes[m + url] = handlers.slice(0, -1)),
    ]),
  );
  dealer(app, {}, { auth, managers }, { auth: customer }, {});
  assert.equal(Object.keys(routes).length, 6);
  for (const [name, handlers] of Object.entries(routes))
    assert.deepEqual(
      handlers,
      name.includes("/dealer/") ? [customer] : [auth, managers],
    );
});
