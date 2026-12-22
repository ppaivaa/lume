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

// general calendars of chemistry and biology list far more than this field: there the title
// must be about computational chemistry, enzymes, protein design or plastics, or have a keyword whole
const MOLECULAR = "(?:chem\\w*|molecul\\w*|biomolec\\w*|macromolec\\w*|protein\\w*|enzym\\w*|polymer\\w*|drug|biophysic\\w*)";
const IN_SILICO = "(?:comput\\w*|theoretical|quantum|simulations?|model+ing|in silico|digital|machine learning|artificial intelligence|electronic structure)";
const CORE = new RegExp(`\\b${IN_SILICO}\\b.{0,60}\\b${MOLECULAR}\\b|\\b${MOLECULAR}\\b.{0,60}\\b${IN_SILICO}\\b|\\b(?:enzym\\w*|biocataly\\w*|biotransformations?|cheminformatics|molecular dynamics|free energy)\\b|\\bprotein (?:engineering|design|folding)\\b|\\b(?:plastics?|polymers?|polyurethanes?|polyesters?)\\b.{0,30}\\b(?:recycl|upcycl|degrad|biodegrad|depolymeri)\\w*`, "i");
export const inCore = (e, keywords = []) => CORE.test(e.name) || keywords.some(k => words(k).length > 1 && ` ${words(e.name).join(" ")} `.includes(` ${words(k).join(" ")} `));

// the same event under another number: publisher prefixes, years and acronyms in the name vary
const plain = s => words(String(s || "").replace(/^\s*[\w/&. ]{2,20}--/, "").replace(/--.*$/, "").replace(/\([^)]*\)/g, " ")
  .replace(/\b(gordon research (conference|seminar)|keystone symposi(a|um)|gr[cs])\b/gi, " ")
  .replace(/\b(19|20)\d\d\b/g, " ").replace(/\b\d+(st|nd|rd|th)\b/gi, " ")).join(" ");
const short = s => String(s || "").toLowerCase().replace(/(19|20)\d\d/g, "").replace(/[^a-z0-9]/g, "");
const subset = (a, b) => { const [p, q] = [words(plain(a.name)), words(plain(b.name))].sort((x, y) => x.length - y.length); return p.length >= 3 && p.every(w => q.includes(w)) };
// for a list that gives names and no dates; seminars and conferences of one series differ
const kind = e => /\bseminar\b|\bGRS\b/i.test(e.name);
export const sameName = (a, b) => kind(a) === kind(b) && subset(a, b);
export function sameEvent(a, b) {
  if ((a.start || "") !== (b.start || "")) return false;
  if (plain(a.name) && plain(a.name) === plain(b.name)) return true;
  if (!a.start) return false;
  // one title inside the other: "Keystone Symposia: X" and "X", "GRC X: this year's theme" and "X"
  if (subset(a, b)) return true;
  return short(a.acronym).length > 2 && short(a.acronym) === short(b.acronym);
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
