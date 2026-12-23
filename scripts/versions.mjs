// The same work under several records: preprint and article, or two editions of a journal.
// Pure functions, shared by the daily job and the app.
export const titleKey = s => String(s || "").toLowerCase().replace(/<[^>]+>/g, "").replace(/^\s*(retracted|withdrawn)\s*:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
const isPre = x => x.type === "preprint" || /rxiv|preprint|research square|ssrn/i.test(x.venue || "");
// short titles ("Editorial", "Introduction") say too little to be sure
const sameKey = x => { const k = titleKey(x.title); return k.length >= 25 ? k : "" };

// Preprint servers such as ChemRxiv give each version its own DOI (".../v2"). OpenAlex keeps the
// date and title of the first one, but a later version may be the one that cites you.
export const versionOf = doi => +((String(doi || "").match(/[./-]v(\d{1,2})$/i) || [])[1] || 0);
// it: a citation; m: what Crossref says about its DOI
export function applyVersion(it, m) {
  const p = (((m && (m.posted || m.issued)) || {})["date-parts"] || [])[0] || [];
  if (p.length < 3 || p.some(n => !Number.isInteger(n))) return false;
  const date = p.map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-"), title = String((m.title || [])[0] || "").replace(/\s+/g, " ").trim();
  if (it.date && it.date !== date) it.firstDate = it.date;
  it.date = date; it.ver = versionOf(it.doi);
  if (title) it.title = title;
  return true;
}

// of the older preprints that cite you, those not seen before; the first time all are only noted
export function olderCitations(list, { known, first }) {
  if (first) { for (const x of list) known.add(x.id); return [] }
  return list.filter((x, i) => !known.has(x.id) && list.findIndex(y => y.id === x.id) === i);
}

// lists of records of the same work, each with the version to show first:
// the article before the preprint, then the most cited, then the newest
export function groups(list) {
  const by = new Map();
  for (const x of list) { const k = sameKey(x) || "#" + x.id; by.set(k, [...(by.get(k) || []), x]) }
  return [...by.values()].map(g => g.length === 1 ? g : g.slice().sort((a, b) => isPre(a) - isPre(b) || (b.cites || 0) - (a.cites || 0) || String(b.date || b.year || "").localeCompare(String(a.date || a.year || "")) || a.id.localeCompare(b.id)));
}
export const altOf = g => [...new Set(g.flatMap(x => [x.id, ...(x.alt || [])]))].filter(id => id !== g[0].id);

// papers that cite you: one entry per work, found when the first version was found
export function foldCitations(list) {
  return groups(list).map(g => {
    if (g.length === 1) return g[0];
    const cited = new Map(g.flatMap(x => x.cited || []).map(c => [c.id, c]));
    const first = g.slice().sort((a, b) => a.found - b.found)[0], out = { ...g[0], alt: altOf(g), found: first.found, cited: [...cited.values()] };
    if (first.baseline) out.baseline = true; else delete out.baseline;
    out.self = g.some(x => x.self);
    return out;
  });
}
