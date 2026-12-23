const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function searchProducts(products, query, category, sort) {
  const words = query.split(/\s+/).map(normalize).filter(Boolean);
  const results = products.filter(p => {
    if (category && p.category !== category) return false;
    const fields = [p.name, p.category, p.short, p.description, p.slug, p.specifications?.model]
      .filter(Boolean).map(value => normalize(String(value)));
    return words.every(word => fields.some(field => field.includes(word)));
  });
  if (sort === "asc" || sort === "desc") {
    const direction = sort === "asc" ? 1 : -1;
    results.sort((a,b) => direction * a.name.localeCompare(b.name, "en", { numeric: true }));
  }
  return results;
}
