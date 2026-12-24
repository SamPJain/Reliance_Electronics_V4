const assert = require("node:assert/strict"),
  test = require("node:test");
const { createHmac } = require("node:crypto");
const mount = require("../payments");
const env = {
  RAZORPAY_MODE: "test",
  RAZORPAY_KEY_ID: "rzp_test_example",
  RAZORPAY_KEY_SECRET: "test_secret",
  RAZORPAY_WEBHOOK_SECRET: "test_webhook",
};
const sign = (body, key = env.RAZORPAY_KEY_SECRET) =>
  createHmac("sha256", key).update(body).digest("hex");
test("payments default off and require matching mode and distinct secrets", () => {
  assert.equal(mount.config({}), null);
  assert.equal(mount.config({ ...env, RAZORPAY_MODE: "live" }), null);
  assert.equal(
    mount.config({ ...env, RAZORPAY_WEBHOOK_SECRET: env.RAZORPAY_KEY_SECRET }),
    null,
  );
  assert.equal(mount.config(env).mode, "test");
});
test("webhook signatures cover the exact payload", () => {
  const raw = Buffer.from('{"a": 1}');
  assert(mount.signature("key", raw, sign(raw, "key")));
  assert(!mount.signature("key", '{"a":1}', sign(raw, "key")));
  assert(!mount.signature("key", raw, "invalid"));
});
test("online amount rejects fractional paise, excess and unusable remainders", () => {
  for (const n of [0, -1, 99, 120.3, 999, 1001, "100"])
    assert.throws(() => mount.validateAmount(n, 1000));
  for (const n of [100, 900, 1000]) mount.validateAmount(n, 1000);
});
test("only captured matching INR payments qualify", () => {
  const r = { gateway_order: "order_1", amount: 120 };
  const p = {
    id: "pay_1",
    order_id: "order_1",
    currency: "INR",
    amount: 120,
    status: "captured",
    captured: true,
  };
  assert.equal(mount.classify(r, p, 120), "Paid");
  for (const v of [
    { order_id: "order_2" },
    { amount: 100 },
    { currency: "USD" },
    { captured: false },
    { status: "authorized" },
    { amount_refunded: 1 },
  ])
    assert.notEqual(mount.classify(r, { ...p, ...v }, 120), "Paid");
  assert.notEqual(mount.classify(r, p, 100), "Paid");
});
test("dealer balance already includes online receipts", () => {
  const rows = [{ applied: 1, amount: 250 }];
  assert.equal(
    mount.balance({ status: "Confirmed", total: 1000 }, rows).due,
    750,
  );
  assert.equal(
    mount.balance({ status: "Dispatched", partner_due: 500 }, rows).due,
    500,
  );
  assert.equal(
    mount.balance({ status: "Processing", total: 1000 }, rows).due,
    0,
  );
});
let sqlite;
try {
  sqlite = require("node:sqlite");
} catch {}
test(
  "checkout, capture, replay, partial credit and reconciliation using a simulated gateway",
  { skip: !sqlite },
  async () => {
    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(`CREATE TABLE v4_customers(id INTEGER PRIMARY KEY,name TEXT);
 INSERT INTO v4_customers VALUES (1,'Example');
 CREATE TABLE v4_orders(id INTEGER PRIMARY KEY,customer_id INT,status TEXT);
 INSERT INTO v4_orders VALUES (1,1,'Confirmed'),(2,1,'Dispatched');
 CREATE TABLE v5_invoices(order_id INT,snapshot TEXT);
 INSERT INTO v5_invoices VALUES (1,'{"total":1000}'),(2,'{"total":1000}');
 CREATE TABLE v54_requests(id INTEGER PRIMARY KEY,order_id INT,total INT,paid INT);
 INSERT INTO v54_requests VALUES(1,2,1000,200);
 CREATE TABLE v4_order_events(order_id,status,note);
 CREATE TABLE v3_audit(user_id,action);`);
    const c = {
      beginTransaction: () => db.exec("BEGIN"),
      commit: () => db.exec("COMMIT"),
      rollback: () => db.exec("ROLLBACK"),
      release() {},
      execute(q, args = []) {
        const s = db.prepare(
          q
            .replaceAll(" FOR UPDATE", "")
            .replaceAll("NOW()", "CURRENT_TIMESTAMP"),
        );
        return [q.startsWith("SELECT") ? s.all(...args) : s.run(...args)];
      },
    };
    const pool = {
      getConnection: () => c,
      execute: c.execute,
      query: (q) =>
        db.exec(
          q
            .replace("INT PRIMARY KEY AUTO_INCREMENT", "INTEGER PRIMARY KEY")
            .replaceAll(" CHARACTER SET ascii COLLATE ascii_bin", ""),
        ),
    };
    const routes = {};
    const app = Object.fromEntries(
      ["get", "post"].map((method) => [
        method,
        (path, ...handlers) => (routes[path] = handlers),
      ]),
    );
    const auth = () => {},
      managers = () => {},
      customer = () => {};
    const captures = {},
      created = [];
    const api = mount(
      app,
      pool,
      { auth, managers },
      { auth: customer },
      env,
      async (url, options) => {
        let data;
        if (options.body) {
          data = {
            ...JSON.parse(options.body),
            id: "order_" + (created.length + 1),
          };
          created.push(data);
        } else data = { items: captures[url.split("/").at(-2)] || [] };
        return { ok: true, json: async () => data };
      },
    );
    await api.init();
    await api.init();
    const checkout = "/api/customer/payments/:id/checkout",
      verify = "/api/customer/payments/verify",
      reconcile = "/api/v55/payments/:ref/reconcile";
    assert.deepEqual(routes[reconcile].slice(0, -1), [auth, managers]);
    assert.equal(routes[checkout][0], customer);
    async function send(path, b = {}, id = 1, owner = 1, ref = "order_1") {
      let reply;
      const rawPayment = Buffer.from(JSON.stringify(b));
      await routes[path].at(-1)(
        {
          body: b,
          customer: { id: owner },
          params: { id, ref },
          user: { id: 3 },
          rawPayment,
          get: () => sign(rawPayment, env.RAZORPAY_WEBHOOK_SECRET),
        },
        {
          set() {
            return this;
          },
          json(r) {
            reply = r;
          },
        },
        (e) => {
          throw e;
        },
      );
      return reply;
    }
    await assert.rejects(send(checkout, { amount: 200 }, 1, 2), /unavailable/);
    for (let i = 0; i < 2; i++)
      assert.equal((await send(checkout, { amount: 200 })).id, "order_1");
    assert.equal(created.length, 1);
    const callback = {
      razorpay_order_id: "order_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: sign("order_1|pay_1"),
    };
    await assert.rejects(
      send(verify, { ...callback, razorpay_signature: "bad" }),
      /signature/,
    );
    assert.equal((await send(verify, callback)).state, "Open");
    function capture(i, amount) {
      captures["order_" + i] = [
        {
          id: "pay_" + i,
          order_id: "order_" + i,
          currency: "INR",
          status: "captured",
          captured: true,
          amount,
        },
      ];
    }
    capture(1, 200);
    assert.equal((await send(verify, callback)).state, "Paid");
    await send("/api/v55/webhook", {
      event: "payment.captured",
      payload: { payment: { entity: captures.order_1[0] } },
    });
    await send(reconcile);
    assert.equal(
      db.prepare("SELECT COUNT(*) n FROM v4_order_events").get().n,
      1,
    );
    assert.equal((await send("/api/customer/payments")).orders[0].due, 800);
    await send(checkout, { amount: 800 });
    capture(2, 800);
    await send(reconcile, {}, 1, 1, "order_2");
    assert.equal(
      db.prepare("SELECT status FROM v4_orders WHERE id=1").get().status,
      "Payment received",
    );
    await send(checkout, { amount: 800 }, 2);
    capture(3, 800);
    for (let i = 0; i < 2; i++) await send(reconcile, {}, 1, 1, "order_3");
    assert.equal(db.prepare("SELECT paid FROM v54_requests").get().paid, 1000);
    assert.equal(
      db.prepare("SELECT status FROM v4_orders WHERE id=2").get().status,
      "Dispatched",
    );
    captures.order_3[0].amount_refunded = 200;
    assert.equal((await send(reconcile, {}, 1, 1, "order_3")).state, "Review");
    db.close();
  },
);
