// Pure functions about the list of new papers: uploads that nobody reviewed, the same paper
// twice, and who cites the papers you follow.
import { normTitle, shortId } from "./lib.mjs";

// general repositories, where anyone can upload anything. Preprint servers are not here.
const UPLOADS = /zenodo|figshare|dryad|mendeley data|open science framework|\bosf\b/i;
export const UPLOAD_MIN = 40;   // match an upload needs to be shown
export const lowUpload = p => UPLOADS.test(p.venue || "") && !(p.follow || []).length && p.score != null && p.score < UPLOAD_MIN;

// short titles ("Editorial") say too little to be the same paper
const key = p => { const t = normTitle(p.title); return t.length >= 25 ? t : "" };
export const samePaper = (a, b) => a.id === b.id || !!(a.doi && a.doi === b.doi) || !!(key(a) && key(a) === key(b));

// one entry for each paper: the first one found stays, with the topics of all
export function foldPapers(list) {
  const out = [], by = new Map();
  for (const p of [...list].sort((a, b) => (a.found || 0) - (b.found || 0))) {
    const keys = ["i:" + p.id, p.doi && "d:" + p.doi, key(p) && "t:" + key(p)].filter(Boolean);
    const old = keys.map(k => by.get(k)).find(Boolean);
    if (old) {
      old.topics = [...new Set([...(old.topics || []), ...(p.topics || [])])];
      if (p.follow) old.follow = [...new Set([...(old.follow || []), ...p.follow])];
    } else out.push(p);
    for (const k of keys) if (!by.has(k)) by.set(k, old || p);
  }
  return out;
}

// papers that started citing one you follow. rec: ids already seen, or nothing the first time,
// when the ones that exist are only noted. list: who cites it now, as OpenAlex returns them.
export function newCiters(rec, list) {
  const ids = list.map(w => shortId(w.id)), had = new Set(rec || []);
  return { ids: [...new Set([...had, ...ids])].slice(-3000), fresh: rec ? [...new Set(ids)].filter(id => !had.has(id)) : [] };
}

// list: [{ paper, cited: { id, title } }]
export function followedNote(list, lang = "en") {
  if (!list.length) return null;
  const pt = lang === "pt", n = list.length, one = new Set(list.map(x => x.cited.id)).size === 1;
  return {
    title: n === 1 ? (pt ? "Um artigo que segues foi citado" : "A paper you follow was cited") : pt ? `${n} citações novas de artigos que segues` : `${n} new citations of papers you follow`,
    body: n === 1 ? `«${list[0].paper.title}»\n${pt ? "Cita" : "Cites"}: ${list[0].cited.title}` : list.slice(0, 3).map(x => "• " + x.paper.title).join("\n"),
    tag: "followed", url: "./#artigos" + (one ? "/" + list[0].cited.id : ""),
  };
}
