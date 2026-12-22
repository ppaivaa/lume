// Which events are worth showing, and which are the same one listed twice.
// Pure functions, no network.
import { isoDay } from "./lib.mjs";

// words in a title that place an event in chemistry, enzymes, proteins or polymers
const FIELD = /\b((electro|photo|geo|bio|petro)?chem(?!o(?!inf|metr))\w*|enzym\w*|(bio|electro|photo)?cataly\w*|biotrans\w*|protein\w*|proteom\w*|(bio|macro)?molec\w*|biophysic\w*|structural biology|computational biology|bioinformatic\w*|biotechnolog\w*|synthetic biology|(bio)?polymer\w*|bioplastic\w*|plastics|drug (design|discovery))/i;
// words of a keyword that say nothing by themselves: "enzyme engineering" must not bring in
// every engineering conference, which is what WikiCFP's search answers
const GENERIC = new Set(("engineering computational computing computer structural structure structures biology biological mechanism mechanisms " +
  "degradation biodegradation recycling plastic science sciences technology technologies theory theoretical applied advanced analysis design " +
  "modeling modelling simulation simulations model models data system systems methods method material materials energy environmental environment " +
  "sustainable sustainability research development general international and for the of in on with learning machine artificial intelligence " +
  "physical physics medical medicine health process processes industrial dynamics quantum theory").split(" "));
const words = s => String(s || "").toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(w => w.length > 2);

// journal calls for papers are listed as if they were events
export const isEvent = e => !/\b(journals?|special issue|next issue|book chapters?|call for chapters)\b/i.test(`${e.name} ${e.acronym}`);
export function inField(e, keywords = []) {
  const text = `${e.name} ${e.acronym}`, flat = " " + words(text).join(" ") + " ";
  if (FIELD.test(text)) return true;
  return keywords.some(k => {
    const w = words(k); if (!w.length) return false;
    return flat.includes(" " + w.join(" ") + " ") || w.some(x => !GENERIC.has(x) && flat.includes(" " + x + " "));
  });
}

// the same event under another number: publisher prefixes, years and acronyms in the name vary
const plain = s => words(String(s || "").replace(/^\s*[\w/&. ]{2,20}--/, "").replace(/--.*$/, "").replace(/\([^)]*\)/g, " ")
  .replace(/\b(19|20)\d\d\b/g, " ").replace(/\b\d+(st|nd|rd|th)\b/gi, " ")).join(" ");
const short = s => String(s || "").toLowerCase().replace(/(19|20)\d\d/g, "").replace(/[^a-z0-9]/g, "");
export function sameEvent(a, b) {
  if ((a.start || "") !== (b.start || "")) return false;
  if (plain(a.name) && plain(a.name) === plain(b.name)) return true;
  return !!a.start && short(a.acronym).length > 2 && short(a.acronym) === short(b.acronym);
}
// keeps the first of each, with the keywords and the deadline of the others
export function uniqueEvents(list) {
  const out = [];
  for (const e of list) {
    const o = out.find(x => x.id === e.id || sameEvent(x, e));
    if (!o) { out.push(e); continue }
    o.keywords = [...new Set([...(o.keywords || []), ...(e.keywords || [])])];
    o.deadline ||= e.deadline;
  }
  return out;
}

// conferences.json: the field's own meetings, chosen by hand
export function curatedEvents(list, today = isoDay(Date.now())) {
  return (Array.isArray(list) ? list : []).filter(e => e && e.id && e.name && (e.end || e.start || "9") >= today)
    .map(e => ({ ...e, id: "cur-" + e.id, source: "curated", keywords: [] }));
}
