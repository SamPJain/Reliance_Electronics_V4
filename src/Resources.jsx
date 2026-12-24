import React, { useState } from "react";
import { usePortal } from "./Portal";
import "./resources.css";
const names = {
  brochure: "Brochure",
  datasheet: "Datasheet",
  manual: "Manual",
};
export function Downloads({ product: p }) {
  if (!p?.id) return null;
  return (
    <div className="re-documents" aria-label={"PDF downloads for " + p.name}>
      {Object.keys(names)
        .filter((k) => k !== "manual" || p.documents?.includes(k))
        .map((k) => (
          <a
            key={k}
            href={"/api/products/" + p.id + "/documents/" + k}
            download
            aria-label={"Download " + p.name + " " + k + " PDF"}
          >
            ↓ {names[k]} PDF
          </a>
        ))}
    </div>
  );
}
export default function Resources({ token }) {
  const { products, refresh } = usePortal();
  const [id, setId] = useState(""),
    [kind, K] = useState("brochure"),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [message, M] = useState(""),
    [file, F] = useState(null),
    [preview, P] = useState(null);
  const product = products.find((p) => String(p.id) === id) || products[0];
  const uploaded = product?.documents?.includes(kind);
  async function call(path, method = "GET", body, revision) {
    const r = await fetch("/api/v56/" + path, {
      method,
      body,
      headers: {
        Authorization: "Bearer " + token,
        ...(body ? { "Content-Type": "application/octet-stream" } : {}),
        ...(revision ? { "X-Preview": revision } : {}),
      },
    });
    if (!r.ok)
      throw Error(
        (await r.json().catch(() => ({}))).message ||
          "Request failed. Check file size and permissions.",
      );
    return path === "workbook" ? r.blob() : r.json();
  }
  async function run(fn) {
    B(true);
    E("");
    M("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  async function publish(pdf) {
    if (pdf && (pdf.size > 4194304 || !pdf.size))
      throw Error("Choose a PDF up to 4 MB.");
    if (
      !window.confirm(
        (pdf ? "Publish" : "Remove") +
          " the public " +
          kind +
          " for " +
          product.name +
          "?",
      )
    )
      return;
    await call(
      "documents/" + product.id + "/" + kind,
      pdf ? "PUT" : "DELETE",
      pdf,
    );
    await refresh();
    M(pdf ? "Document published." : "Uploaded PDF removed.");
  }
  async function download() {
    const url = URL.createObjectURL(await call("workbook")),
      a = document.createElement("a");
    a.href = url;
    a.download = "Reliance-Electronics.xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  async function check() {
    P(null);
    if (!file || file.size > 4194304)
      throw Error("Select a .xlsx file up to 4 MB.");
    const result = await call("workbook/preview", "POST", file);
    P(result);
  }
  async function apply() {
    if (
      !window.confirm(
        "Apply all " +
          preview.updates.length +
          " changed rows to the live database?",
      )
    )
      return;
    const r = await call("workbook/apply", "POST", file, preview.revision);
    P(null);
    await refresh();
    M(
      "Updated " +
        r.count +
        " rows. Export a fresh workbook before your next edit.",
    );
  }
  return (
    <section className="re-files">
      <fieldset disabled={busy}>
        <h3>Product downloads</h3>
        <p>
          Brochures and datasheets use the latest catalogue values. Upload an
          approved PDF to replace either one or publish a manual.
        </p>
        {product && (
          <>
            <div className="file-row">
              <label>
                Product
                <select
                  value={product.id}
                  onChange={(e) => setId(e.target.value)}
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Document
                <select value={kind} onChange={(e) => K(e.target.value)}>
                  {Object.entries(names).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p>
              {uploaded
                ? "Uploaded PDF"
                : kind === "manual"
                  ? "No manual published"
                  : "Generated from catalogue"}
            </p>
            <Downloads product={product} />
            <form
              key={product.id + kind + uploaded}
              className="file-row"
              onSubmit={(e) => {
                e.preventDefault();
                const pdf = e.currentTarget.elements.pdf.files[0];
                run(() => publish(pdf));
              }}
            >
              <label>
                Approved PDF · 4 MB maximum
                <input name="pdf" type="file" accept=".pdf" required />
              </label>
              <button>Publish PDF</button>
              {uploaded && (
                <button type="button" onClick={() => run(() => publish())}>
                  Remove uploaded PDF
                </button>
              )}
            </form>
          </>
        )}
        <hr />
        <h3>Excel bulk updates</h3>
        <p>
          Export the current products, specifications and inventory. Edit white
          cells only. Use one feature per line and enter final stock counts, not
          adjustments. Clearing optional text removes it.
        </p>
        <p>
          Keep the sheet names, headers, IDs and hidden revision columns. Use
          plain text and numbers. Only existing rows can be updated. Omitted
          rows stay unchanged.
        </p>
        <div className="file-row">
          <button onClick={() => run(download)}>Export Excel</button>
          <label>
            Edited workbook · 4 MB maximum
            <input
              type="file"
              accept=".xlsx"
              onChange={(e) => {
                F(e.target.files[0]);
                P(null);
                E("");
                M("");
              }}
            />
          </label>
          <button disabled={!file} onClick={() => run(check)}>
            Preview changes
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {busy && <p role="status">Processing…</p>}
        {preview && (
          <>
            <h4>{preview.updates.length} changed rows</h4>
            {!!preview.updates.length && (
              <>
                <div className="file-preview">
                  <table>
                    <thead>
                      <tr>
                        <th>Sheet / record</th>
                        <th>Field</th>
                        <th>Current</th>
                        <th>Proposed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.updates.map((r) =>
                        r.diff.map((d) => (
                          <tr key={r.sheet + r.id + d.field}>
                            <td>
                              {r.sheet} · {r.label}
                            </td>
                            <td>{d.field}</td>
                            <td>{d.before === "" ? "(blank)" : d.before}</td>
                            <td>{d.after === "" ? "(clear)" : d.after}</td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
                <button onClick={() => run(apply)}>
                  Apply reviewed changes
                </button>
              </>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
