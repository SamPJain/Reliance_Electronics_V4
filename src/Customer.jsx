import React, { useState, useEffect } from "react";
import "./customer.css";
const stages = [
  "Confirmed",
  "Payment received",
  "Processing",
  "Dispatched",
  "Delivered",
  "Installation completed",
];
const money = (n) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(n) / 100,
  );
const items = (v) => {
  try {
    return (typeof v === "string" ? JSON.parse(v) : v || [])
      .map((i) => `${i.name} × ${i.qty}`)
      .join(", ");
  } catch {
    return "";
  }
};
const info = (v) => (typeof v === "string" ? JSON.parse(v) : v);
async function request(path, method = "GET", body, token) {
  const res = await fetch("/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.message || "Request failed");
  return data;
}
function useWork() {
  const [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState("");
  const run = async (fn) => {
    B(true);
    E("");
    N("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  };
  return { busy, error, notice, N, run };
}
const fields = (e) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
export default function Customer() {
  const [token, T] = useState(
    () => sessionStorage.getItem("reliance-customer-token") || "",
  );
  const [data, D] = useState(null),
    [activate, A] = useState(false);
  const [resetToken, RT] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get("reset") || "",
  );
  const [forgot, F] = useState(false);
  const w = useWork();
  useEffect(() => {
    if (resetToken) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      sessionStorage.removeItem("reliance-customer-token");
      T("");
      D(null);
    }
  }, []);
  const load = async (t) =>
    D(await request("/customer/dashboard", "GET", undefined, t));
  useEffect(() => {
    if (token) w.run(() => load(token));
  }, [token]);
  const logout = () =>
    w.run(async () => {
      try {
        await request("/customer/logout", "POST", {}, token);
      } finally {
        sessionStorage.removeItem("reliance-customer-token");
        T("");
        D(null);
      }
    });
  return (
    <section className="customer-v4">
      <h1>Customer portal</h1>
      {w.error && (
        <p role="alert" className="cv-error">
          {w.error}
        </p>
      )}
      {w.notice && <p role="status">{w.notice}</p>}
      {resetToken || forgot ? (
        <>
          <h2>{resetToken ? "Reset password" : "Forgot password"}</h2>
          <form
            onSubmit={(e) => {
              const v = fields(e);
              w.run(async () => {
                if (resetToken) {
                  if (v.password !== v.confirmPassword)
                    throw Error("Passwords do not match");
                  await request("/customer/reset-password", "POST", {
                    token: resetToken,
                    password: v.password,
                  });
                  RT("");
                  F(false);
                  A(false);
                  w.N("Password updated. Sign in with your new password.");
                } else {
                  const r = await request("/customer/forgot-password", "POST", {
                    email: v.email,
                  });
                  w.N(r.message);
                }
              });
            }}
          >
            {resetToken ? (
              <>
                <label>
                  New password (at least 16 characters)
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={16}
                    maxLength={256}
                    autoComplete="new-password"
                  />
                </label>
                <label>
                  Confirm password
                  <input
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={16}
                    maxLength={256}
                    autoComplete="new-password"
                  />
                </label>
              </>
            ) : (
              <label>
                Registered email
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                />
              </label>
            )}
            <button disabled={w.busy}>
              {resetToken ? "Reset password" : "Send reset link"}
            </button>
          </form>
          <button
            disabled={w.busy}
            onClick={() => {
              RT("");
              F(false);
              A(false);
            }}
          >
            Back to sign in
          </button>
        </>
      ) : !token ? (
        <>
          <p>
            Access quotations and track your orders. Contact Reliance
            Electronics for an account invitation.
          </p>
          <button onClick={() => A(!activate)}>
            {activate ? "Back to sign in" : "Activate invitation"}
          </button>
          <form
            onSubmit={(e) => {
              const v = fields(e);
              w.run(async () => {
                if (activate) {
                  await request("/customer/activate", "POST", v);
                  A(false);
                  w.N("Account activated. Sign in with your email.");
                } else {
                  const r = await request("/customer/login", "POST", v);
                  sessionStorage.setItem("reliance-customer-token", r.token);
                  T(r.token);
                }
              });
            }}
          >
            {activate ? (
              <label>
                Invitation code
                <input name="token" required autoComplete="off" />
              </label>
            ) : (
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                />
              </label>
            )}
            <label>
              Password
              <input
                name="password"
                type="password"
                required
                minLength={activate ? 16 : 1}
                maxLength={256}
                autoComplete={activate ? "new-password" : "current-password"}
              />
            </label>
            <button disabled={w.busy}>
              {activate ? "Activate account" : "Sign in"}
            </button>
          </form>
          {!activate && (
            <button type="button" className="cv-forgot" onClick={() => F(true)}>
              Forgot password?
            </button>
          )}
        </>
      ) : (
        <>
          <div className="cv-actions">
            <button disabled={w.busy} onClick={() => w.run(() => load(token))}>
              Refresh
            </button>
            <button disabled={w.busy} onClick={logout}>
              Sign out
            </button>
          </div>
          {data && (
            <>
              <h2>Welcome, {data.customer.name}</h2>
              <div className="cv-kpis">
                <article>
                  Quotations <strong>{data.quotes.length}</strong>
                </article>
                <article>
                  Orders <strong>{data.orders.length}</strong>
                </article>
              </div>
              <h2>My quotations</h2>
              {!data.quotes.length && <p>No shared quotations yet.</p>}
              {data.quotes.map((q) => (
                <article key={q.id}>
                  <h3>
                    RE-{q.id} · {money(q.total)}
                  </h3>
                  <p>{items(q.items)}</p>
                  <p>
                    {q.status} · Valid until{" "}
                    {String(q.valid_until).slice(0, 10)}
                  </p>
                  <button
                    disabled={w.busy}
                    onClick={() =>
                      w.run(async () => {
                        const r = await fetch(
                          "/api/customer/quotes/" + q.id + "/pdf",
                          { headers: { Authorization: "Bearer " + token } },
                        );
                        if (!r.ok) throw Error("Download failed");
                        const url = URL.createObjectURL(await r.blob());
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = "RE-" + q.id + ".pdf";
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      })
                    }
                  >
                    Download PDF
                  </button>
                  {q.status === "Sent" &&
                    ["Accepted", "Rejected"].map((status) => (
                      <button
                        key={status}
                        disabled={w.busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              `${status === "Accepted" ? "Accept" : "Reject"} quotation RE-${q.id}?`,
                            )
                          )
                            w.run(async () => {
                              await request(
                                "/customer/quotes/" + q.id,
                                "PATCH",
                                { status },
                                token,
                              );
                              await load(token);
                            });
                        }}
                      >
                        {status === "Accepted"
                          ? "Accept quotation"
                          : "Reject quotation"}
                      </button>
                    ))}
                </article>
              ))}
              <h2>My orders</h2>
              {!data.orders.length && <p>No orders yet.</p>}
              {data.orders.map((o) => (
                <article key={o.id}>
                  <h3>RE-ORD-{o.id}</h3>
                  <p>
                    {items(o.items)} · {money(o.total)}
                  </p>
                  <p>
                    Current status: <strong>{o.status}</strong>
                  </p>
                  {o.tracking && <p>Tracking reference: {o.tracking}</p>}
                  <ol className="cv-timeline">
                    {stages.map((s, i) => (
                      <li
                        key={s}
                        className={
                          i <= stages.indexOf(o.status) ? "cv-done" : ""
                        }
                      >
                        {s}
                        {s === o.status ? " (current)" : ""}
                      </li>
                    ))}
                  </ol>
                  <h4>Order updates</h4>
                  {data.events
                    .filter((e) => e.order_id === o.id)
                    .map((e) => (
                      <p key={e.id}>
                        {new Date(e.created_at).toLocaleString()} · {e.status}{" "}
                        {e.note}
                      </p>
                    ))}
                </article>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
export function CustomerManagement({ token }) {
  const [data, D] = useState({ customers: [], quotes: [], orders: [] }),
    [invite, I] = useState("");
  const w = useWork();
  const call = (p, m, b) => request("/v4" + p, m, b, token);
  const load = async () => D(await call("/manage"));
  useEffect(() => {
    w.run(load);
  }, [token]);
  return (
    <section className="customer-v4 cv-admin">
      <h3>Customer and order management</h3>
      <button disabled={w.busy} onClick={() => w.run(load)}>
        Refresh
      </button>
      {w.error && (
        <p role="alert" className="cv-error">
          {w.error}
        </p>
      )}
      <h4>Invite customer</h4>
      <form
        onSubmit={(e) => {
          const v = fields(e);
          I("");
          w.run(async () => {
            const r = await call("/customers", "POST", v);
            I(r.token);
            await load();
          });
        }}
      >
        <label>
          Name
          <input name="name" required maxLength={150} />
        </label>
        <label>
          Email
          <input name="email" type="email" required />
        </label>
        <button disabled={w.busy}>Generate invitation</button>
      </form>
      {invite && (
        <article>
          <strong>Private invitation code (valid 24 hours)</strong>
          <p>
            Verify the customer's identity and send this code privately to their
            confirmed email. They activate at /customer.
          </p>
          <textarea readOnly value={invite} />
          <button onClick={() => I("")}>Hide code</button>
        </article>
      )}
      <h4>Customers</h4>
      {data.customers.map((c) => (
        <p key={c.id}>
          {c.name} · {c.email} · {c.activated ? "Activated" : "Invited"}
        </p>
      ))}
      <h4>Share quotations / create orders</h4>
      {data.quotes.map((q) => {
        const c = data.customers.find(
          (c) =>
            c.email ===
              String(info(q.customer)?.email || "")
                .trim()
                .toLowerCase() && c.active,
        );
        return (
          <article key={q.id}>
            <strong>
              RE-{q.id} · {money(q.total)} · {q.status}
            </strong>
            <p>{info(q.customer)?.email}</p>
            {!q.customer_id && ["Draft", "Sent"].includes(q.status) && (
              <button
                disabled={w.busy || !c}
                onClick={() => {
                  if (
                    window.confirm("Share this quotation with " + c.email + "?")
                  )
                    w.run(async () => {
                      await call("/quotes/" + q.id + "/share", "POST", {
                        customer_id: c.id,
                      });
                      await load();
                    });
                }}
              >
                Share with customer
              </button>
            )}
            {q.customer_id && <p>Shared with customer #{q.customer_id}</p>}
            {q.customer_id &&
              q.status === "Accepted" &&
              !data.orders.some((o) => o.quote_id === q.id) && (
                <button
                  disabled={w.busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Create order from this accepted quotation?",
                      )
                    )
                      w.run(async () => {
                        await call("/orders", "POST", { quote_id: q.id });
                        await load();
                      });
                  }}
                >
                  Create order
                </button>
              )}
          </article>
        );
      })}
      <h4>Orders</h4>
      {data.orders.map((o) => (
        <article key={o.id}>
          <h4>
            RE-ORD-{o.id} · {o.name}
          </h4>
          <p>
            {o.email} · {o.status}
          </p>
          <form
            key={o.id + ":" + o.status + ":" + o.tracking}
            onSubmit={(e) => {
              const v = fields(e);
              w.run(async () => {
                await call("/orders/" + o.id, "PATCH", v);
                await load();
              });
            }}
          >
            <label>
              Status
              <select name="status" defaultValue={o.status}>
                {stages
                  .slice(stages.indexOf(o.status), stages.indexOf(o.status) + 2)
                  .map((s) => (
                    <option key={s}>{s}</option>
                  ))}
              </select>
            </label>
            <label>
              Tracking reference
              <input
                name="tracking"
                defaultValue={o.tracking}
                maxLength={250}
              />
            </label>
            <label>
              Customer-visible update
              <input name="note" maxLength={500} />
            </label>
            <button disabled={w.busy}>Update order</button>
          </form>
        </article>
      ))}
    </section>
  );
}
