import specificationConfig from "../specifications.json";
import Business from "./Business";
import React, { createContext, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";

const Context = createContext();

export const usePortal = () => useContext(Context);

/* =========================================================
   API HELPER
========================================================= */

async function api(path, method = "GET", body, token) {
  const r = await fetch("/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  if (!r.headers.get("content-type")?.includes("application/json")) {
    throw Error("API unavailable: check server routing");
  }

  const d = await r.json();

  if (!r.ok) {
    throw Error(d.message || "Request failed");
  }

  return d;
}

export const submitEnquiry = (b) => api("/contact", "POST", b);

/* =========================================================
   PORTAL PROVIDER
========================================================= */

export function PortalProvider({ children }) {
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const [error, setError] = useState("");
  const [cart, setCart] = useState({});
  const [compare, setCompare] = useState([]);

  const refresh = async () => {
    try {
      setProducts(await api("/products"));
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  return (
    <Context.Provider
      value={{
        products, loading, error,
        refresh,
        cart,
        setCart,
        compare,
        setCompare,
      }}
    >
      {error && (
        <p role="alert" className="portal-error">
          {error} <button onClick={refresh}>Retry</button>
        </p>
      )}

      {children}
    </Context.Provider>
  );
}

/* =========================================================
   PRODUCT ACTIONS
========================================================= */

export function ProductActions({ product: p }) {
  const { cart, setCart, compare, setCompare } = usePortal();

  return (
    <div className="portal-actions">
      <button
        onClick={() =>
          setCart((c) => ({
            ...c,
            [p.slug]: Math.min(10000, (c[p.slug] || 0) + 1),
          }))
        }
      >
        Add to RFQ ({cart[p.slug] || 0})
      </button>

      <button
        disabled={!compare.includes(p.slug) && compare.length >= 3}
        onClick={() =>
          setCompare((c) =>
            c.includes(p.slug) ? c.filter((s) => s !== p.slug) : [...c, p.slug],
          )
        }
      >
        {compare.includes(p.slug) ? "Remove comparison" : "Compare"}
      </button>

      <Link to="/rfq">View RFQ</Link>

      <Link to="/compare">View comparison</Link>
    </div>
  );
}

/* =========================================================
   PANEL
========================================================= */

function Panel({ title, children }) {
  return (
    <section className="portal container">
      <h1>{title}</h1>
      {children}
    </section>
  );
}

/* =========================================================
   REQUEST FOR QUOTATION
========================================================= */

export function RFQ() {
  const { products, cart, setCart } = usePortal();

  const [status, S] = useState("");
  const [busy, B] = useState(false);

  const items = products
    .filter((p) => cart[p.slug])
    .map((p) => ({
      slug: p.slug,
      quantity: cart[p.slug],
      name: p.name,
    }));

  return (
    <Panel title="Request a quotation">
      {items.map((p) => (
        <div className="portal-row" key={p.slug}>
          <Link to={"/products/" + p.slug}>{p.name}</Link>
                {p.specifications?.model && <small>{p.specifications.model}</small>}

          <label>
            Quantity{" "}
            <input
              type="number"
              min="1"
              max="10000"
              value={p.quantity}
              onChange={(e) =>
                setCart((c) => ({
                  ...c,
                  [p.slug]: Math.max(
                    1,
                    Math.min(10000, Math.floor(Number(e.target.value) || 1)),
                  ),
                }))
              }
            />
          </label>

          <button
            onClick={() =>
              setCart((c) => {
                const n = { ...c };
                delete n[p.slug];
                return n;
              })
            }
          >
            Remove
          </button>
        </div>
      ))}

      {!items.length ? (
        <div
          className="rfq-empty-cart"
          style={{
            display: "flex",
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "baseline",
            justifyContent: "flex-start",
            gap: "8px",
          }}
        >
          <span>Your cart is empty.</span>

          <h2
            style={{
              display: "inline-block",
              margin: 0,
              padding: 0,
              width: "auto",
              whiteSpace: "nowrap",
            }}
          >
            <Link to="/products" style={{ display: "inline" }}>
              Browse products
            </Link>
          </h2>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();

            const f = e.currentTarget;

            B(true);

            try {
              const r = await submitEnquiry({
                ...Object.fromEntries(new FormData(f)),
                subject: "Request a quotation",
                items,
              });

              S("Quotation request received #" + r.id);
              setCart({});
            } catch (e) {
              S(e.message);
            } finally {
              B(false);
            }
          }}
        >
          <label>
            Name
            <input name="name" required />
          </label>

          <label>
            Email
            <input name="email" type="email" required />
          </label>

          <label>
            Company
            <input name="company" />
          </label>

          <label>
            Requirements
            <textarea name="message" />
          </label>

          <button disabled={busy}>{busy ? "Submitting…" : "Submit RFQ"}</button>
        </form>
      )}

      <p role="status">{status}</p>
    </Panel>
  );
}

/* =========================================================
   PRODUCT COMPARISON
========================================================= */

export function Compare() {
  const { products, compare, setCompare, setCart } = usePortal();
  const [differences, setDifferences] = useState(false);
  const selected = products.filter(p => compare.includes(p.slug));
  const toggle = slug => setCompare(old => {
    const valid = old.filter(s => products.some(p => p.slug === s));
    return valid.includes(slug) ? valid.filter(s => s !== slug) : valid.length < 3 ? [...valid, slug] : valid;
  });
  const value = (p, key) => key === "category" ? p.category : p.specifications?.[key];
  const known = v => v != null && String(v).trim() !== "" && !["not specified","pdf not supplied","not applicable","n/a"].includes(String(v).trim().toLowerCase());
  const differs = key => new Set(selected.map(p => value(p,key)).filter(known).map(v => String(v).trim().toLowerCase())).size > 1;
  const fields = [{group:"General",key:"category",label:"Product category",unit:""}, ...specificationConfig.fields];
  const groups = [...new Set(fields.map(f => f.group))];
  return (
    <Panel title="Technical product comparison">
      <p>Select up to three products to compare dimensions, performance and deployment specifications.</p>
      <div className="compare-picker">
        {products.map(p => <label key={p.slug}>
          <input type="checkbox" checked={compare.includes(p.slug)}
            disabled={!compare.includes(p.slug) && selected.length >= 3}
            onChange={() => toggle(p.slug)} /> {p.name}{p.specifications?.model ? ` — ${p.specifications.model}` : ""}
        </label>)}
      </div>
      <div className="portal-actions">
        <label><input type="checkbox" checked={differences} disabled={selected.length < 2}
          onChange={e => setDifferences(e.target.checked)} /> Show differences only</label>
        <button type="button" onClick={() => setCompare([])}>Clear selection</button>
      </div>
      {selected.length < 2 && <p>Select at least two products for a side-by-side comparison.</p>}
      {selected.length > 0 && <>
        <p className="compare-note">Missing values are not specified. Highlighted rows indicate differences between known values; missing values are not treated as differences.</p>
        <div className="portal-scroll technical-compare" tabIndex={0} aria-label="Technical comparison table">
          <table>
            <thead><tr><th scope="col">Specification</th>{selected.map(p =>
              <th scope="col" key={p.slug}>
                <img src={p.image} alt={p.name} />
                <Link to={"/products/" + p.slug}>{p.name}</Link>
                <button type="button" onClick={() => toggle(p.slug)}>Remove</button>
                <button type="button" onClick={() => setCart(c => ({...c,[p.slug]:Math.min(10000,(c[p.slug]||0)+1)}))}>Add to RFQ</button>
              </th>)}</tr></thead>
            <tbody>{groups.map(group => {
              const rows = fields.filter(f => f.group === group && (!differences || selected.length < 2 || differs(f.key)));
              if (!rows.length) return null;
              return <React.Fragment key={group}>
                <tr className="compare-group"><th colSpan={selected.length+1}>{group}</th></tr>
                {rows.map(f => <tr key={f.key} className={differs(f.key) ? "compare-difference" : ""}>
                  <th scope="row">{f.label}{f.unit ? ` (${f.unit})` : ""}</th>
                  {selected.map(p => <td key={p.slug}>{String(value(p,f.key) ?? "").trim() || <span className="compare-missing">Not specified</span>}</td>)}
                </tr>)}
              </React.Fragment>;
            })}
            {differences && selected.length >= 2 && !fields.some(f => differs(f.key)) &&
              <tr><td colSpan={selected.length+1}>No differences established from available specifications.</td></tr>}
            </tbody>
          </table>
        </div>
        <Link to="/rfq">View RFQ cart</Link>
      </>}
    </Panel>
  );
}

/* =========================================================
   EMPTY PRODUCT FORM
========================================================= */

const blank = {
  slug: "",
  name: "",
  category: "",
  short: "",
  description: "",
  features: "",
  image: "",
  specifications: {},
};

/* =========================================================
   ADMIN DASHBOARD
========================================================= */

export function Admin() {
  const { products, refresh } = usePortal();

  const [token, T] = useState("");
  const [user, U] = useState(null);
  const [rows, R] = useState([]);
  const [error, E] = useState("");
  const [edit, D] = useState(blank);
  const [busy, B] = useState(false);

  const [successMessage, setSuccessMessage] = useState("");
  const [deletingId, setDeletingId] = useState(null);
  const [businessVersion, setBusinessVersion] = useState(0);

  const canManage = ["admin", "manager"].includes(user?.role);

  const canDelete = user?.role === "admin";

  /* =====================================================
     LOAD ENQUIRIES
  ===================================================== */

  const load = async (t = token) => {
    try {
      R(await api("/admin/enquiries", "GET", null, t));
    } catch (e) {
      E(e.message);
    }
  };

  /* =====================================================
     COMMON ADMIN OPERATION HANDLER
  ===================================================== */

  const run = async (fn) => {
    B(true);
    E("");
    setSuccessMessage("");

    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  };

  /* =====================================================
     DELETE ENQUIRY
  ===================================================== */

  const deleteEnquiry = async (id) => {
    if (!canDelete || busy) {
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to delete enquiry #${id}?\n\n` +
        "The enquiry will be archived; CRM and quotation history will be retained.",
    );

    if (!confirmed) {
      return;
    }

    setDeletingId(id);

    try {
      await run(async () => {
        await api("/admin/enquiries/" + id, "DELETE", null, token);

        // Remove the deleted enquiry from local state
        R((previous) => previous.filter((enquiry) => enquiry.id !== id));

        // Refresh enquiries from the database
        await load();

        // Refresh CRM and analytics components
        setBusinessVersion((previous) => previous + 1);

        setSuccessMessage(`Enquiry #${id} deleted successfully.`);
      });
    } finally {
      setDeletingId(null);
    }
  };

  /* =====================================================
     ADMIN LOGIN
  ===================================================== */

  if (!token) {
    return (
      <Panel title="Admin login">
        <form
          onSubmit={(e) => {
            e.preventDefault();

            const formData = new FormData(e.currentTarget);

            const username = formData.get("username");
            const password = formData.get("password");

            run(async () => {
              const r = await api("/admin/login", "POST", {
                password,
                username,
              });

              T(r.token);
              U(r.user);

              if (["admin", "manager"].includes(r.user.role)) {
                await load(r.token);
              }
            });
          }}
        >
          <label>
            Username
            <input
              name="username"
              defaultValue="admin"
              required
              autoComplete="username"
            />
          </label>

          <label>
            Password
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
            />
          </label>

          <button disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
        </form>

        {error && (
          <p role="alert" className="portal-error">
            {error}
          </p>
        )}
      </Panel>
    );
  }

  /* =====================================================
     ADMIN DASHBOARD UI
  ===================================================== */

  return (
    <Panel title="Admin dashboard">

      {/* ADMIN ACTIONS */}

      <div className="portal-actions">
        {canManage && (
          <button disabled={busy} onClick={() => run(() => load())}>
            Refresh enquiries
          </button>
        )}

        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api("/admin/logout", "POST", {}, token);

              T("");
              U(null);
              R([]);
              D(blank);
              setSuccessMessage("");
            })
          }
        >
          Sign out
        </button>
      </div>

      {/* ERROR MESSAGE */}

      {error && (
        <p
          role="alert"
          className="portal-error"
          style={{
            color: "#b91c1c",
            padding: "12px",
            backgroundColor: "#fef2f2",
            borderRadius: "6px",
            margin: "12px 0",
          }}
        >
          {error}
        </p>
      )}

      {/* SUCCESS MESSAGE */}

      {successMessage && (
        <p
          role="status"
          style={{
            color: "#166534",
            backgroundColor: "#f0fdf4",
            border: "1px solid #bbf7d0",
            padding: "12px",
            borderRadius: "6px",
            margin: "12px 0",
          }}
        >
          {successMessage}
        </p>
      )}

      {/* BUSINESS DASHBOARD */}



      {/* ADMIN AND MANAGER SECTIONS */}

      {canManage && (
        <>
          {/* ENQUIRY SUMMARY */}

          <div className="portal-actions">
            <strong>Recent enquiries: {rows.length}</strong>

            <strong>
              New: {rows.filter((r) => r.status === "New").length}
            </strong>

            <strong>Products: {products.length}</strong>
          </div>

          {/* ENQUIRY TABLE */}
          <h2 id="customer-enquiries">Customer enquiries</h2>
          {!canDelete && <p>Only administrators can delete enquiries.</p>}
          <div className="portal-scroll enquiry-table-scroll" tabIndex={0} aria-label="Customer enquiries table">
            <table>
              <thead>
                <tr>
                  {[
                    "ID",
                    "Customer",
                    "Subject",
                    "Message / items",
                    "Email notification",
                    "Status",
                    "Action",
                  ].map((x) => (
                    <th key={x} className={x === "Action" ? "enquiry-action-column" : undefined}>{x}</th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>

                    <td>
                      {r.name}
                      <br />
                      {r.email}
                      <br />
                      {r.company}
                    </td>

                    <td>{r.subject}</td>

                    <td>
                      {r.message}
                      <br />
                      {typeof r.items === "string"
                        ? r.items
                        : JSON.stringify(r.items)}
                    </td>

                    <td>{r.notification}</td>

                    {/* Status field */}
                    <td>
                      <select
                        value={r.status}
                        disabled={busy}
                        onChange={(e) => {
                          const status = e.target.value;

                          run(async () => {
                            await api(
                              "/admin/enquiries/" + r.id,
                              "PATCH",
                              { status },
                              token,
                            );

                            await load();
                          });
                        }}
                      >
                        {["New", "Contacted", "Quoted", "Closed"].map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* Delete button */}
                    <td className="enquiry-action-column">
                      <button
                        type="button"
                        className="delete-enquiry-btn"
                        disabled={busy || !canDelete}
                        onClick={() => deleteEnquiry(r.id)}
                      >
                        {deletingId === r.id ? "Deleting..." : "Delete"}
                      </button>
                    </td>
                  </tr>
                ))}

                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center" }}>
                      No enquiries found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

        </>
      )}

      {user && (
        <Business key={businessVersion} token={token} user={user} api={api} />
      )}

      {canManage && (
        <>
          {/* PRODUCT MANAGEMENT */}

          <h2>Manage products</h2>

          {products.map((p) => (
            <div className="portal-row" key={p.id}>
              {p.name}

              <button
                disabled={busy}
                onClick={() =>
                  D({
                    ...p,
                    features: (p.features || []).join("\n"),
                  })
                }
              >
                Edit
              </button>

              <button
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Delete " + p.name + "?")) {
                    run(async () => {
                      await api(
                        "/admin/products/" + p.id,
                        "DELETE",
                        null,
                        token,
                      );

                      await refresh();
                    });
                  }
                }}
              >
                Delete
              </button>
            </div>
          ))}

          {/* ADD / EDIT PRODUCT FORM */}

          <form
            onSubmit={(e) => {
              e.preventDefault();

              run(async () => {
                await api(
                  "/admin/products" + (edit.id ? "/" + edit.id : ""),
                  edit.id ? "PUT" : "POST",
                  {
                    ...edit,
                    features: edit.features.split("\n").filter(Boolean),
                  },
                  token,
                );

                D(blank);

                await refresh();
              });
            }}
          >
            <h3>{edit.id ? "Edit product" : "Add product"}</h3>

            {Object.keys(blank).filter(k => k !== "specifications").map((k) => (
              <label key={k}>
                {k}

                {["description", "features", "short"].includes(k) ? (
                  <textarea
                    value={edit[k] || ""}
                    onChange={(e) =>
                      D((v) => ({
                        ...v,
                        [k]: e.target.value,
                      }))
                    }
                  />
                ) : (
                  <input
                    required={["slug", "name", "category"].includes(k)}
                    value={edit[k] || ""}
                    onChange={(e) =>
                      D((v) => ({
                        ...v,
                        [k]: e.target.value,
                      }))
                    }
                  />
                )}
              </label>
            ))}

            <fieldset className="spec-editor">
              <legend>Technical specifications</legend>
              <p>Enter verified model specifications only. Leave unknown values blank; enter Not applicable where appropriate. Use the units shown.</p>
              {specificationConfig.fields.map(f => (
                <label key={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ""}
                  <input maxLength={300} value={edit.specifications?.[f.key] ?? ""}
                    onChange={e => D(v => ({...v, specifications:{...v.specifications,[f.key]:e.target.value}}))}/>
                </label>
              ))}
            </fieldset>
            <small>
              Features: one per line. Image: /catalog/filename.png (upload image
              to public/catalog before build).
            </small>

            <button disabled={busy}>Save product</button>

            <button type="button" disabled={busy} onClick={() => D(blank)}>
              Clear
            </button>
          </form>
        </>
      )}
    </Panel>
  );
}

/* =========================================================
   AI PRODUCT CHATBOT
========================================================= */

export function Chat() {
  const [open, O] = useState(false);
  const [question, Q] = useState("");
  const [reply, R] = useState(null);
  const [busy, B] = useState(false);

  return (
    <aside className="portal-chat">
      <button onClick={() => O(!open)} aria-expanded={open}>
        {open ? "Close assistant" : "Product assistant"}
      </button>

      {open && (
        <div className="portal-chat-body">
          <p>
            Ask about our product catalogue. Do not enter personal information.
          </p>

          <form
            onSubmit={async (e) => {
              e.preventDefault();

              B(true);

              try {
                R(
                  await api("/chat", "POST", {
                    question,
                  }),
                );
              } catch (e) {
                R({
                  answer: e.message,
                  suggestions: [],
                });
              } finally {
                B(false);
              }
            }}
          >
            <input
              aria-label="Product question"
              value={question}
              maxLength={500}
              required
              onChange={(e) => Q(e.target.value)}
            />

            <button disabled={busy}>{busy ? "Thinking…" : "Ask"}</button>
          </form>

          {reply && (
            <div role="status">
              <p>{reply.answer}</p>

              {(reply.suggestions || []).map((s) => (
                <p key={s}>
                  <Link to={"/products/" + s}>{s.replaceAll("-", " ")}</Link>
                </p>
              ))}

              <Link to="/contact">Contact sales</Link>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
