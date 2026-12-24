import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import "./dealer.css";
const money = (v) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(v) / 100,
  );
const minor = (v) => Math.round(Number(v) * 100);
const accounts = "/v54/accounts";
function Terms({ data, save }) {
  const a = data.profile || {};
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          prices = {};
        data.products.forEach((p) => {
          if (f.get("p" + p.id)) prices[p.id] = minor(f.get("p" + p.id));
        });
        save({
          kind: f.get("kind"),
          enabled: f.has("enabled"),
          credit_limit: minor(f.get("limit")),
          tax_bps: minor(f.get("tax")),
          revision: a.revision || 0,
          prices,
        });
      }}
    >
      <h3>Account terms</h3>
      <div className="dp-row">
        <label>
          Type
          <select name="kind" defaultValue={a.kind}>
            <option>Dealer</option>
            <option>Distributor</option>
          </select>
        </label>
        <label>
          Credit limit (₹)
          <input
            type="number"
            required
            min="0"
            step=".01"
            name="limit"
            defaultValue={(a.credit_limit || 0) / 100}
          />
        </label>
        <label>
          Tax (%)
          <input
            type="number"
            required
            min="0"
            max="100"
            step=".01"
            name="tax"
            defaultValue={a.tax_bps == null ? "" : a.tax_bps / 100}
          />
        </label>
        <label>
          <input type="checkbox" name="enabled" defaultChecked={!!a.enabled} />{" "}
          Enable access
        </label>
      </div>
      <h4>Unit prices before tax (₹)</h4>
      <p>
        Leave a price blank to hide the product from this account. Existing
        requests retain their submitted prices.
      </p>
      {data.products.map((p) => (
        <label className="dp-line" key={p.id}>
          {p.name}
          <input
            type="number"
            min=".01"
            step=".01"
            name={"p" + p.id}
            placeholder="Hidden"
            defaultValue={a.prices?.[p.id] ? a.prices[p.id] / 100 : ""}
          />
        </label>
      ))}
      <button>Save terms</button>
    </form>
  );
}
function Bulk({ data, available, send }) {
  const [qty, Q] = useState({}),
    [key] = useState(() =>
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
    );
  const lines = data.products
    .filter((p) => Number(qty[p.id]) > 0)
    .map((p) => ({ product_id: p.id, qty: Number(qty[p.id]) }));
  const subtotal = lines.reduce(
    (s, i) => s + i.qty * data.profile.prices[i.product_id],
    0,
  );
  const tax = Math.round((subtotal * data.profile.tax_bps) / 10000);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (
          window.confirm(
            "Submit " +
              money(subtotal + tax) +
              " for approval and reserve credit?",
          )
        )
          send({ items: lines, key, revision: data.profile.revision });
      }}
    >
      <h3>Bulk order</h3>
      <p>
        Enter quantities for up to 50 products. Pending orders reserve credit
        until reviewed.
      </p>
      {!data.products.length && (
        <p>Contact sales to enable products for your account.</p>
      )}
      {data.products.map((p) => (
        <label className="dp-line" key={p.id}>
          <span>
            {p.name} <b>{money(data.profile.prices[p.id])} each</b>
          </span>
          <input
            aria-label={p.name + " quantity"}
            type="number"
            min="0"
            max="10000"
            placeholder="0"
            value={qty[p.id] || ""}
            onChange={(e) => Q({ ...qty, [p.id]: e.target.value })}
          />
        </label>
      ))}
      <p aria-live="polite">
        Subtotal {money(subtotal)} · Tax ({data.profile.tax_bps / 100}%){" "}
        {money(tax)} · <strong>Total {money(subtotal + tax)}</strong>
      </p>
      {subtotal + tax > available && (
        <p role="alert">Order exceeds available credit.</p>
      )}
      <button
        disabled={
          !lines.length || lines.length > 50 || subtotal + tax > available
        }
      >
        Submit order
      </button>
    </form>
  );
}
function History({ data, admin, act }) {
  return (
    <>
      <h3>Order history</h3>
      {!data.rows.length && <p>No partner orders yet.</p>}
      {data.rows.map((r) => (
        <article key={r.id}>
          <h4>
            Request #{r.id} · {r.state}{" "}
            {r.order_id && " · RE-ORD-" + r.order_id + " · " + r.status}
          </h4>
          <small>
            {new Date(r.created_at).toLocaleDateString("en-IN")} {r.tracking}
          </small>
          {(typeof r.items === "string" ? JSON.parse(r.items) : r.items).map(
            (i) => (
              <div className="dp-line" key={i.product_id}>
                {i.name} × {i.qty} <b>{money(i.price * i.qty)}</b>
              </div>
            ),
          )}
          <p>
            Tax {money(r.tax)} · Total {money(r.total)}{" "}
            {r.state === "Approved" &&
              " · Paid " + money(r.paid) + " · Due " + money(r.total - r.paid)}
          </p>
          {data.payments
            .filter((p) => p.request_id === r.id)
            .map((p) => (
              <p key={p.receipt_ref}>
                {new Date(p.created_at).toLocaleDateString("en-IN")} · Receipt{" "}
                {p.receipt_ref} · {money(p.amount)}
              </p>
            ))}
          {admin && r.state === "Pending" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (window.confirm("Approve and issue the invoice?"))
                  act(r, {
                    action: "Approved",
                    billing: Object.fromEntries(new FormData(e.currentTarget)),
                  });
              }}
            >
              <div className="dp-row">
                <label>
                  Billing address
                  <input name="address" maxLength={500} />
                </label>
                <label>
                  GSTIN
                  <input name="gstin" maxLength={30} />
                </label>
                <button>Approve & invoice</button>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm("Reject this request and release credit?")
                    )
                      act(r, { action: "Rejected" });
                  }}
                >
                  Reject
                </button>
              </div>
            </form>
          )}
          {admin && r.state === "Approved" && r.total > r.paid && (
            <form
              className="dp-row"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  window.confirm("Confirm receipt of ₹" + f.get("amount") + "?")
                )
                  act(r, {
                    action: "Payment",
                    amount: minor(f.get("amount")),
                    reference: f.get("ref"),
                  });
              }}
            >
              <label>
                Amount received (₹)
                <input
                  type="number"
                  min=".01"
                  step=".01"
                  max={(r.total - r.paid) / 100}
                  required
                  name="amount"
                />
              </label>
              <label>
                Unique receipt reference
                <input required maxLength={80} name="ref" />
              </label>
              <button>Record payment</button>
            </form>
          )}
        </article>
      ))}
    </>
  );
}
export default function Dealer({ token, admin = false }) {
  const [list, L] = useState([]),
    [id, I] = useState(""),
    [data, D] = useState(null),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState(""),
    [version, V] = useState(0);
  async function call(path, method = "GET", body) {
    const r = await fetch("/api" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.message || "Request failed");
    return d;
  }
  async function run(selected = id, mutation) {
    B(true);
    E("");
    N("");
    try {
      if (mutation) {
        await mutation();
        N("Saved successfully.");
        D(null);
      }
      if (admin) L(await call(accounts));
      if (!admin || selected)
        D(await call(admin ? accounts + "/" + selected : "/dealer/dashboard"));
      V((n) => n + 1);
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    run();
  }, [token]);
  const available =
    Number(data?.profile?.credit_limit || 0) -
    (data?.pending || 0) -
    (data?.outstanding || 0);
  return (
    <section className="dp">
      <fieldset disabled={busy}>
        <div className="dp-row">
          {admin ? (
            <label>
              Partner account
              <select
                value={id}
                onChange={(e) => {
                  const v = e.target.value;
                  I(v);
                  D(null);
                  run(v);
                }}
              >
                <option value="">Select a customer</option>
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.email}{" "}
                    {c.kind ? (c.enabled ? c.kind : "Disabled") : ""}
                    {Number(c.pending_count) > 0
                      ? " · " + c.pending_count + " pending"
                      : ""}
                    {Number(c.outstanding) > 0
                      ? " · " + money(c.outstanding) + " due"
                      : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <Link to="/customer">Pay outstanding balance or view invoices →</Link>
          )}
          <button onClick={() => run()}>Refresh</button>
        </div>
        {admin && !id && (
          <p>
            Invite new accounts under Customers & Orders, then select an account
            here to configure dealer or distributor access.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {data && (
          <div key={version}>
            <h3>
              {data.user.name} · {data.profile?.kind || "New partner"}
            </h3>
            <div className="dp-summary">
              {[
                ["Credit limit", data.profile?.credit_limit || 0],
                ["Pending", data.pending],
                ["Outstanding", data.outstanding],
                ["Available credit", available],
              ].map(([k, n]) => (
                <div key={k}>
                  {k}
                  <strong>{money(n)}</strong>
                </div>
              ))}
            </div>
            {admin ? (
              <Terms
                data={data}
                save={(body) =>
                  run(id, () => call(accounts + "/" + id, "PUT", body))
                }
              />
            ) : (
              <Bulk
                data={data}
                available={available}
                send={(body) =>
                  run(id, () => call("/dealer/orders", "POST", body))
                }
              />
            )}
            <History
              data={data}
              admin={admin}
              act={(r, body) =>
                run(id, () =>
                  call(accounts + "/" + id + "/requests/" + r.id, "POST", body),
                )
              }
            />
          </div>
        )}
      </fieldset>
    </section>
  );
}
