// Keep the three featured detector models first without modifying stored product IDs.
const preferredSlugs = [
  "hand-held-metal-detectors",
  "door-frame-metal-detectors",
  "portable-door-frame-metal-detector-sm-2512",
];
const priority = new Map(preferredSlugs.map((slug, index) => [slug, index]));

function orderCatalog(rows) {
  return [...rows].sort((a, b) =>
    (priority.get(a.slug) ?? preferredSlugs.length) -
    (priority.get(b.slug) ?? preferredSlugs.length)
  );
}

module.exports = { orderCatalog };
