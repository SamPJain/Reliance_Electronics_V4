import { InventoryManagement, InvoiceManagement } from "./Commerce";
import { CustomerManagement } from "./Customer";
import { ServiceManagement } from "./Service";
import {Reconciliation} from "./Payments";
import Resources from "./Resources";
import Dealer from "./Dealer";
import Procurement from "./Procurement";
import React, { useState, useEffect } from "react";
import "./business.css";
const stages = ["New", "Contacted", "Qualified", "Quoted", "Won", "Lost"];
const money = (n) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(n) / 100,
  );
const date = (v) => (v ? String(v).slice(0, 10) : "");
export default function Business({ token, user, api }) {
  const [tab, T] = useState("Analytics"),
    [data, D] = useState({}),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [search, S] = useState(""),
    [selected, L] = useState(null),
    [notes, N] = useState([]),
    [items, I] = useState([{ name: "", qty: 1, price: 0 }]);
  const [deletingQuoteId, setDeletingQuoteId] = useState(null);
  const [successMessage, setSuccessMessage] = useState("");

  const manager = ["admin", "manager"].includes(user.role),
    staff = user.role !== "viewer",
    admin = user.role === "admin";
  const call = (p, m = "GET", b) => api("/v3" + p, m, b, token);
  const run = async (fn) => {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  };
  const load = async () => {
    const next = { analytics: await call("/analytics") };
    if (staff) {
      next.leads = await call("/leads");
      next.quotes = await call("/quotes");
      next.products = await api("/products");
    }
    if (manager) next.users = await call("/users");
    if (admin) {
      next.backups = await call("/backups");
      next.audit = await call("/audit");
    }
    D(next);
  };
  useEffect(() => {
    run(load);
  }, [token]);
  const download = async (p, name) => {
    const r = await fetch("/api/v3" + p, {
      headers: { Authorization: "Bearer " + token },
    });
    if (!r.ok) throw Error("Download failed");
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const form = (e, fn) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget));
    run(() => fn(v));
  };

  /* ==========================================
     DELETE QUOTATION
  ========================================== */

  const deleteQuotation = async (id) => {
    if (!admin || busy) return;

    const confirmed = window.confirm(
      `Are you sure you want to delete quotation RE-${id}?\n\n` +
      "It will be removed from quotation history."
    );

    if (!confirmed) return;

    setDeletingQuoteId(id);
    setSuccessMessage("");

    try {
      await run(async () => {
        await call("/quotes/" + id, "DELETE");

        // Immediately remove the quotation from the UI.
        D((previous) => ({
          ...previous,
          quotes: (previous.quotes || []).filter(
            (q) => q.id !== id
          )
        }));

        setSuccessMessage(
          `Quotation RE-${id} deleted successfully.`
        );

        // Refresh quotation history, analytics and audit.
        await load();
      });
    } finally {
      setDeletingQuoteId(null);
    }
  };

  const a = data.analytics || {},
    tot = a.totals || {},
    leads = data.leads || [],
    quotes = data.quotes || [];
  return (
    <section className="business-v3">
      <h2>Business management</h2>
      <p>
        Signed in as {user.username} · {user.role}
      </p>
      <div className="bv-tabs">
        {[
          "Analytics",
          ...(staff ? ["CRM", "Quotations"] : []),
          ...(manager ? ["Customers & Orders", "Inventory", "Downloads & Excel", "Dealers", "Payments", "Procurement", "Invoices", "Service"] : []),
          ...(admin ? ["Employees", "Backups", "Audit"] : []),
        ].map((x) => (
          <button
            key={x}
            className={tab === x ? "bv-active" : ""}
            onClick={() => T(x)}
          >
            {x}
          </button>
        ))}
        <button disabled={busy} onClick={() => run(load)}>
          Refresh
        </button>
      </div>
      <p role="alert">{error}</p>
      {successMessage && (
        <p className="bv-success-message" role="status">
          {successMessage}
        </p>
      )}

      {tab === "Analytics" && (
        <>
          <div className="bv-kpis">
            {[
              [
                "Leads",
                (a.pipeline || []).reduce((s, r) => s + Number(r.count), 0),
              ],
              ["Quotations", tot.count || 0],
              ["Quotation value", money(tot.value || 0)],
              [
                "Acceptance rate",
                tot.count
                  ? ((100 * Number(tot.accepted)) / Number(tot.count)).toFixed(
                      1,
                    ) + "%"
                  : "0%",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <h3>Monthly enquiries (last 12 months)</h3>
          {(a.monthly || []).map((r) => (
            <div className="bv-bar" key={r.month}>
              <span>{r.month}</span>
              <progress
                max={Math.max(1, ...a.monthly.map((x) => Number(x.count)))}
                value={r.count}
              />
              <b>{r.count}</b>
            </div>
          ))}
          <h3>Sales pipeline</h3>
          {stages.map((s) => (
            <div className="bv-bar" key={s}>
              <span>{s}</span>
              <progress
                max={Math.max(
                  1,
                  ...(a.pipeline || []).map((x) => Number(x.count)),
                )}
                value={
                  (a.pipeline || []).find((x) => x.stage === s)?.count || 0
                }
              />
              <b>{(a.pipeline || []).find((x) => x.stage === s)?.count || 0}</b>
            </div>
          ))}
        </>
      )}
      {tab === "CRM" && (
        <>
          <input
            placeholder="Search leads"
            value={search}
            onChange={(e) => S(e.target.value)}
          />
          <div className="bv-list">
            {leads
              .filter((l) =>
                JSON.stringify(l).toLowerCase().includes(search.toLowerCase()),
              )
              .map((l) => (
                <article key={l.id}>
                  <h3>
                    #{l.id} {l.name} · {l.company}
                  </h3>
                  <p>
                    {l.email} — {l.subject}
                  </p>
                  <p>{l.message}</p>
                  <form
                    key={
                      l.id + ":" + l.stage + ":" + l.owner_id + ":" + l.followup
                    }
                    onSubmit={(e) =>
                      form(e, async (v) => {
                        await call("/leads/" + l.id, "PATCH", v);
                        await load();
                      })
                    }
                  >
                    <label>
                      Stage
                      <select name="stage" defaultValue={l.stage}>
                        {stages.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Follow-up
                      <input
                        name="followup"
                        type="date"
                        defaultValue={date(l.followup)}
                      />
                    </label>
                    {manager && (
                      <label>
                        Owner
                        <select name="owner_id" defaultValue={l.owner_id || ""}>
                          <option value="">Unassigned</option>
                          {(data.users || [])
                            .filter((u) => u.active && u.role !== "viewer")
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.username}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <button disabled={busy}>Save lead</button>
                  </form>
                  <button
                    onClick={() =>
                      run(async () => {
                        L(l.id);
                        N(await call("/leads/" + l.id + "/activities"));
                      })
                    }
                  >
                    Activity history
                  </button>
                  <button
                    onClick={() => {
                      L(l.id);
                      N([]);
                      let x = l.items;
                      try {
                        if (typeof x === "string") x = JSON.parse(x);
                      } catch {
                        x = [];
                      }
                      I(
                        x?.length
                          ? x.map((i) => ({
                              name: i.name,
                              product_id: (data.products || []).find(p => p.slug === i.slug)?.id || "",
                              qty: i.quantity,
                              price: 0,
                            }))
                          : [{ name: "", qty: 1, price: 0 }],
                      );
                      T("Quotations");
                    }}
                  >
                    Create quotation
                  </button>
                  {selected === l.id && (
                    <>
                      <form
                        onSubmit={(e) =>
                          form(e, async (v) => {
                            await call(
                              "/leads/" + l.id + "/activities",
                              "POST",
                              v,
                            );
                            N(await call("/leads/" + l.id + "/activities"));
                          })
                        }
                      >
                        <label>
                          Interaction note
                          <textarea name="note" required />
                        </label>
                        <button disabled={busy}>Add note</button>
                      </form>
                      {notes.map((n) => (
                        <p key={n.id}>
                          {date(n.created_at)} · {n.username}: {n.note}
                        </p>
                      ))}
                    </>
                  )}
                </article>
              ))}
          </div>
        </>
      )}
      {tab === "Quotations" && (
        <>
          <h3>Create quotation</h3>
          <form
            onSubmit={(e) =>
              form(e, async (v) => {
                await call("/quotes", "POST", {
                  ...v,
                  items,
                  discount: Number(v.discount),
                  gst: Number(v.gst),
                });
                await load();
              })
            }
          >
            <label>
              Lead
              <select
                name="lead_id"
                required
                value={selected || ""}
                onChange={(e) => L(Number(e.target.value))}
              >
                <option value="">Select lead</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    #{l.id} {l.name}
                  </option>
                ))}
              </select>
            </label>
            {items.map((i, j) => (
              <div className="bv-item" key={j}>
                <label>
                  Catalogue product
                  <select value={i.product_id || ""} onChange={e => {
                    const product = (data.products || []).find(p => String(p.id) === e.target.value);
                    I(old => old.map((x,n) => n === j ? {
                      ...x, product_id: product?.id || "", name: product?.name || x.name
                    } : x));
                  }}>
                    <option value="">Custom or non-stock item</option>
                    {(data.products || []).map(p => <option value={p.id} key={p.id}>{p.name}{p.specifications?.model ? " — " + p.specifications.model : ""}</option>)}
                  </select>
                </label>
                {[
                  ["name", "Product", "text"],
                  ["qty", "Quantity", "number"],
                  ["price", "Unit price INR", "number"],
                ].map(([k, label, type]) => (
                  <label key={k}>
                    {label}
                    <input
                      required
                      readOnly={k === "name" && Boolean(i.product_id)}
                      type={type}
                      min={k === "qty" ? 1 : 0}
                      step={k === "price" ? "0.01" : 1}
                      value={i[k]}
                      onChange={(e) =>
                        I((old) =>
                          old.map((x, n) =>
                            n === j ? { ...x, [k]: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  disabled={items.length === 1}
                  onClick={() => I((old) => old.filter((_, n) => n !== j))}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                I((old) => [...old, { name: "", qty: 1, price: 0 }])
              }
            >
              Add item
            </button>
            <label>
              Discount %
              <input
                name="discount"
                type="number"
                min="0"
                max="100"
                step=".01"
                defaultValue="0"
                required
              />
            </label>
            <label>
              GST % (confirm applicable rate)
              <input
                name="gst"
                type="number"
                min="0"
                max="100"
                step=".01"
                defaultValue="0"
                required
              />
            </label>
            <label>
              Valid until
              <input name="valid_until" type="date" required />
            </label>
            <button disabled={busy}>Generate quotation</button>
          </form>
          <h3>Quotation history</h3>
          {quotes.length === 0 && (
            <p>No quotations found.</p>
          )}

          {quotes.map((q) => (
            <article key={q.id}>
              <strong>
                RE-{q.id} · {money(q.total)}
              </strong>
              <p>Valid until {date(q.valid_until)}</p>
              <select
                value={q.status}
                disabled={busy}
                onChange={(e) => {
                  const status = e.target.value;
                  run(async () => {
                    await call("/quotes/" + q.id, "PATCH", { status });
                    await load();
                  });
                }}
              >
                {["Draft", "Sent", "Accepted", "Rejected", "Expired"].map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </select>
              <button
                onClick={() =>
                  run(() =>
                    download("/quotes/" + q.id + "/pdf", "RE-" + q.id + ".pdf"),
                  )
                }
              >
                Download PDF
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm("Email this quotation to the customer?"))
                    run(async () => {
                      await call("/quotes/" + q.id + "/email", "POST", {});
                      await load();
                    });
                }}
              >
                Email PDF
              </button>

              {admin && (
                <button
                  type="button"
                  className="bv-delete-quotation-btn"
                  disabled={busy}
                  onClick={() => deleteQuotation(q.id)}
                  aria-label={`Delete quotation RE-${q.id}`}
                  title={`Delete quotation RE-${q.id}`}
                >
                  {deletingQuoteId === q.id
                    ? "Deleting..."
                    : "Delete"}
                </button>
              )}
            </article>
          ))}
        </>
      )}
      {tab === "Customers & Orders" && manager && <CustomerManagement token={token} user={user} />}
      {tab === "Inventory" && manager && <InventoryManagement token={token} api={api}/>}
      {tab === "Downloads & Excel" && manager && <Resources token={token}/>}
      {tab === "Payments" && manager && <Reconciliation token={token}/>}
      {tab === "Dealers" && manager && <Dealer admin token={token}/>}
      {tab === "Procurement" && manager && <Procurement token={token} api={api}/>}
      {tab === "Invoices" && manager && <InvoiceManagement token={token} api={api}/>}
      {tab === "Service" && manager && <ServiceManagement token={token}/>}
      {tab === "Employees" && (
        <>
          <form
            onSubmit={(e) =>
              form(e, async (v) => {
                await call("/users", "POST", v);
                await load();
              })
            }
          >
            <label>
              Username
              <input name="username" required minLength={3} />
            </label>
            <label>
              Password
              <input name="password" type="password" required minLength={16} />
            </label>
            <label>
              Role
              <select name="role">
                {["sales", "manager", "viewer", "admin"].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <button disabled={busy}>Create employee</button>
          </form>
          {(data.users || []).map((u) => (
            <article key={u.id}>
              {u.username} · {u.role} · {u.active ? "Active" : "Disabled"}{" "}
              <button
                disabled={busy || u.id === user.id || u.username === "admin"}
                onClick={() =>
                  run(async () => {
                    await call("/users/" + u.id, "PATCH", {
                      active: !u.active,
                    });
                    await load();
                  })
                }
              >
                {u.active ? "Disable" : "Enable"}
              </button>
            </article>
          ))}
        </>
      )}
      {tab === "Backups" && (
        <>
          <p>
            Backups require a configured persistent storage directory. Files
            contain confidential data.
          </p>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await call("/backups", "POST", {});
                await load();
              })
            }
          >
            Create backup now
          </button>
          {(data.backups || []).map((b) => (
            <article key={b.id}>
              {b.filename} · {b.status}{" "}
              <button
                disabled={b.status !== "Complete"}
                onClick={() =>
                  run(() => download("/backups/" + b.id, b.filename))
                }
              >
                Download
              </button>
            </article>
          ))}
        </>
      )}
      {tab === "Audit" &&
        (data.audit || []).map((a) => (
          <article key={a.id}>
            {date(a.created_at)} · User {a.user_id} · {a.action}
          </article>
        ))}
    </section>
  );
}
