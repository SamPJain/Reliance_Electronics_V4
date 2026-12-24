const PDFDocument = require("pdfkit");
const path = require("node:path"),
  fs = require("node:fs");
const { fields } = require("./specifications.json");
const font = (weight) =>
  require.resolve(
    "@fontsource/noto-sans/files/noto-sans-latin-" + weight + "-normal.woff",
  );
function generate(product, kind) {
  const brochure = kind === "brochure",
    title = brochure ? "Product brochure" : "Technical datasheet";
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: product.name + " | " + title,
      Author: "Reliance Electronics",
    },
  });
  const ink = "#0D2037",
    blue = "#255993",
    green = "#D7F75A";
  doc.registerFont("regular", font(400)).registerFont("bold", font(700));
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on("data", (x) => chunks.push(x));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  let y,
    page = 0;
  const style = (size, bold = false, color = ink) =>
    doc
      .font(bold ? "bold" : "regular")
      .fontSize(size)
      .fillColor(color);
  const label = (s, x, top, w, size = 10, bold = false, color = ink) =>
    style(size, bold, color).text(String(s), x, top, { width: w, lineGap: 2 });
  function start() {
    doc.addPage();
    page++;
    doc.rect(0, 0, 596, 70).fill(ink).rect(40, 26, 7, 20).fill(green);
    label("Reliance Electronics", 56, 21, 280, 16, true, "white");
    label(title.toUpperCase(), 388, 28, 175, 10, true, green);
    doc.rect(40, 779, 515, 1).fill("#BDCBD9");
    label(
      "reliance-india.com   /   " +
        (product.specifications?.model || product.slug).slice(0, 45),
      40,
      792,
      460,
      9,
      true,
      blue,
    );
    label(String(page).padStart(2, "0"), 530, 792, 25, 9, true);
    y = 92;
  }
  function room(h) {
    if (y + h > 760) start();
  }
  function para(text, size = 11, bold = false, color = ink) {
    if (!text) return;
    for (const part of String(text)
      .replace(/\s+/g, " ")
      .match(/.{1,650}(?:\s|$)|.{1,650}/g) || []) {
      const h = style(size, bold).heightOfString(part, {
        width: 515,
        lineGap: 2,
      });
      room(h);
      label(part, 40, y, 515, size, bold, color);
      y += h + 9;
    }
  }
  start();
  para(product.category.toUpperCase(), 10, true, blue);
  para(product.name, 23, true);
  if (product.specifications?.model)
    para("Model  /  " + product.specifications.model, 11, true, blue);
  if (brochure) {
    if (/^\/catalog\/[a-z0-9._-]+\.(png|jpg|jpeg)$/i.test(product.image)) {
      const file = path.join(__dirname, "public", product.image);
      if (fs.existsSync(file)) {
        room(225);
        try {
          doc.image(file, 40, y, {
            fit: [515, 215],
            align: "center",
            valign: "center",
          });
          y += 230;
        } catch {
          /* Catalogue text is still available. */
        }
      }
    }
    para(product.short, 12, true);
    para(product.description);
    if (product.features?.length) {
      room(70);
      para("Key features", 15, true, blue);
      for (const f of product.features) para("•  " + f);
    }
    room(72);
    para("Request a quotation", 14, true, blue);
    para("https://reliance-india.com/products/" + product.slug, 10);
  } else {
    let group;
    const groups = [...new Set(fields.map((f) => f.group))];
    for (const f of groups.flatMap((group) =>
      fields.filter((f) => f.group === group),
    )) {
      const value = String(product.specifications?.[f.key] ?? "").trim();
      if (
        !value ||
        /^(not specified|pdf not supplied|not applicable|n\/a)$/i.test(value)
      )
        continue;
      const name = f.label + (f.unit ? " (" + f.unit + ")" : "");
      const h =
        16 +
        Math.max(
          style(10, true).heightOfString(name, { width: 185, lineGap: 2 }),
          style(10).heightOfString(value, { width: 295, lineGap: 2 }),
        );
      if (y + h + (group !== f.group ? 29 : 0) > 760) {
        start();
        group = null;
      }
      if (group !== f.group) {
        group = f.group;
        doc.rect(40, y, 515, 26).fill("#E7F0F7");
        label(group, 48, y + 5, 490, 10, true, blue);
        y += 28;
      }
      label(name, 48, y + 6, 185, 10, true);
      label(value, 247, y + 6, 295);
      y += h;
      doc.rect(40, y, 515, 0.5).fill("#D5E1E9");
    }
    if (!group)
      para("Contact Reliance Electronics for technical specifications.");
    y += 16;
    para(
      "Confirm the required configuration and specifications with Reliance Electronics before purchase.",
      10,
      false,
      blue,
    );
  }
  doc.end();
  return output;
}
module.exports = generate;
