import React, { useState, useEffect } from "react";
import "./payments.css";
const money = (n) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    n / 100,
  );
let loading;
function checkout() {
  if (window.Razorpay) return Promise.resolve();
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = () => resolve();
      s.onerror = () => {
        loading = null;
        reject(Error("Checkout unavailable. Please retry."));
      };
      document.head.append(s);
    });
  return loading;
}
function usePayments(token, path, reload) {
  const [data, D] = useState(null),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState("");
  async function call(url, body) {
    const r = await fetch("/api" + url, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.message || "Request failed");
    return d;
  }
  async function run(fn) {
    B(true);
    E("");
    N("");
    try {
      const response = fn ? await fn() : null;
      if (response?.state)
        N(
          {
            Paid: "Payment confirmed.",
            Review: "Payment requires staff review.",
            Open: "Awaiting capture. Check again before retrying.",
          }[response.state],
        );
      D(await call(path));
      if (fn && reload) await reload();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    run();
  }, [token]);
  return {
    data,
    busy,
    call,
    run,
    messages: (
      <>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </>
    ),
  };
}
const customer = "/customer/payments";
export function PaymentPanel({ token, reload }) {
  const { data, busy, call, run, messages } = usePayments(
    token,
    customer,
    reload,
  );
  const [active, setActive] = useState(false);
  async function pay(o, amount) {
    await checkout();
    const g = await call(customer + "/" + o.id + "/checkout", { amount });
    setActive(true);
    try {
      new window.Razorpay({
        key: g.key,
        order_id: g.id,
        amount: g.amount,
        currency: "INR",
        name: "Reliance Electronics",
        description: "RE-ORD-" + o.id,
        modal: {
          ondismiss: () => {
            setActive(false);
            run();
          },
        },
        handler: (response) => {
          setActive(false);
          run(() => call(customer + "/verify", response));
        },
      }).open();
    } catch (e) {
      setActive(false);
      throw e;
    }
  }
  if (
    data &&
    !data.mode &&
    !data.orders.some((o) => o.online || o.open || o.blocked)
  )
    return null;
  return (
    <div className="pay55">
      <h3>Online payments {data?.mode === "test" ? "· Test mode" : ""}</h3>
      <button type="button" disabled={busy || active} onClick={() => run()}>
        Refresh balances
      </button>
      {messages}
      {data?.orders.map((o) => (
        <div key={o.id} className="pay-entry">
          <strong>
            RE-ORD-{o.id} · Balance {money(o.due)}
          </strong>
          {o.receipts.map((r) => (
            <p key={r.ref}>
              {money(r.amount)} · {r.ref}
            </p>
          ))}
          {o.blocked ? (
            <p>Under review. Contact sales before making another payment.</p>
          ) : (
            o.due > 0 &&
            data.mode && (
              <form
                key={o.due + ":" + o.open}
                onSubmit={(e) => {
                  e.preventDefault();
                  const amount = Math.round(
                    Number(new FormData(e.currentTarget).get("amount")) * 100,
                  );
                  run(() => pay(o, amount));
                }}
              >
                <label>
                  Amount (₹)
                  <input
                    required
                    type="number"
                    min="1"
                    step=".01"
                    max={o.due / 100}
                    name="amount"
                    readOnly={!!o.open}
                    defaultValue={(o.amount || o.due) / 100}
                  />
                </label>
                <button disabled={busy || active}>
                  {o.open ? "Resume payment" : "Pay with Razorpay"}
                </button>
                {o.open && (
                  <button
                    type="button"
                    disabled={busy || active}
                    onClick={() =>
                      run(() => call(customer + "/" + o.open + "/check", {}))
                    }
                  >
                    Check status
                  </button>
                )}
              </form>
            )
          )}
          {o.due > 0 && data.mode && !o.blocked && (
            <small>
              {o.open
                ? "Already paid? Check status before resuming."
                : "Enter an advance or pay the full balance. The amount is fixed once checkout starts."}
            </small>
          )}
        </div>
      ))}
    </div>
  );
}
export function Reconciliation({ token }) {
  const path = "/v55/payments";
  const { data, busy, call, run, messages } = usePayments(token, path);
  const [q, Q] = useState(""),
    [state, S] = useState("");
  const rows = (data?.rows || []).filter(
    (r) =>
      (!state || r.state === state) &&
      [r.name, "RE-ORD-" + r.order_id, r.gateway_order, r.gateway_payment]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <section className="pay55">
      <h3>Payment reconciliation</h3>
      <p>Razorpay · {data?.mode || "Checkout disabled"}</p>
      <div className="pay-tools">
        <input
          type="search"
          placeholder="Customer, order or payment"
          aria-label="Search payments"
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        <select
          aria-label="Status"
          value={state}
          onChange={(e) => S(e.target.value)}
        >
          <option value="">All statuses</option>
          <option>Open</option>
          <option>Paid</option>
          <option>Review</option>
        </select>
        <button disabled={busy} onClick={() => run()}>
          Refresh
        </button>
      </div>
      {messages}
      <p>
        {rows.length} matching records · Open{" "}
        {money(
          rows
            .filter((r) => r.state === "Open")
            .reduce((n, r) => n + Number(r.amount), 0),
        )}{" "}
        · Confirmed{" "}
        {money(
          rows
            .filter((r) => r.state === "Paid")
            .reduce((n, r) => n + Number(r.amount), 0),
        )}
      </p>
      {rows.map((r) => (
        <div className="pay-entry" key={r.id}>
          <strong>
            RE-ORD-{r.order_id} · {r.name} · {money(r.amount)} · {r.state}
          </strong>
          <p>
            {r.gateway_mode} · {r.gateway_order} {r.gateway_payment} ·{" "}
            {r.checked_at
              ? "Checked " + new Date(r.checked_at).toLocaleString("en-IN")
              : "Not checked"}
          </p>
          {r.note && <p role="alert">{r.note}</p>}
          <button
            disabled={busy || data.mode !== r.gateway_mode}
            onClick={() =>
              run(() => call(path + "/" + r.gateway_order + "/reconcile", {}))
            }
          >
            Reconcile
          </button>
        </div>
      ))}
    </section>
  );
}
