// Pure helpers for who cites you most, retractions, the month in review, citation
// sentences and the calendar feed. No network here; extras-job.mjs does the fetching.
import { shortId, normTitle } from "./lib.mjs";

const bareDoi = d => String(d || "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase();
const clean = s => String(s || "").replace(/\s+/g, " ").trim();

// ---- who cites you most ------------------------------------------------------------
// works: citing papers as OpenAlex returns them (authorships, referenced_works).
// Self-citations do not count. People you have published with are kept but marked `co`,
// and so is any institution of yours, so the app can leave them out.
export function rankCiters(works, { me, mine, coauthors = new Set(), home = new Set(), people: maxP = 60, groups: maxG = 30 }) {
  const P = new Map(), G = new Map(), used = new Map();
  let total = 0, self = 0;
  const add = (map, id, base, w) => {
    const e = map.get(id) || { id, ...base, n: 0, last: "", works: [] };
    e.n++; e.works.push([w.publication_date || "", shortId(w.id)]);
    if ((w.publication_date || "") > e.last) { e.last = w.publication_date; if (base.inst) e.inst = base.inst }
    map.set(id, e);
  };
  for (const w of works) {
    const au = (w.authorships || []).filter(a => a.author && a.author.id);
    if (au.some(a => shortId(a.author.id) === me)) { self++; continue }
    total++;
    used.set(shortId(w.id), w);
    const people = new Map(), insts = new Map();
    for (const a of au) {
      people.set(shortId(a.author.id), { name: a.author.display_name, inst: ((a.institutions || [])[0] || {}).display_name || "" });
      for (const i of a.institutions || []) if (i.id) insts.set(shortId(i.id), { name: i.display_name, country: i.country_code || "" });
    }
    // once per paper, however many authors come from the same place
    for (const [id, b] of people) add(P, id, b, w);
    for (const [id, b] of insts) add(G, id, b, w);
  }
  const order = (a, b) => b.n - a.n || b.last.localeCompare(a.last) || a.name.localeCompare(b.name);
  const finish = (map, known, max) => {
    const all = [...map.values()].filter(e => e.n >= 2).sort(order).map(e => {
      const x = { ...e, works: e.works.sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(p => p[1]) };
      if (known.has(e.id)) x.co = true;
      return x;
    });
    // the two kinds have separate room, so frequent co-authors do not push the others out
    return [...all.filter(e => !e.co).slice(0, max), ...all.filter(e => e.co).slice(0, 20)].sort(order);
  };
  const people = finish(P, coauthors, maxP), groups = finish(G, home, maxG);
  const list = {};
  for (const id of new Set([...people, ...groups].flatMap(e => e.works))) {
    const w = used.get(id);
    list[id] = { title: clean(w.title || "Untitled"), date: w.publication_date || "", doi: bareDoi(w.doi),
      venue: ((w.primary_location || {}).source || {}).display_name || "",
      cited: (w.referenced_works || []).map(shortId).filter(x => mine.has(x)) };
  }
  return { total, self, people, groups, works: list };
}

// ---- retractions -------------------------------------------------------------------
// found: [{id, title, doi, venue, date}] now marked as retracted; kinds: id -> ["mine"|"cited"|"saved"].
// A paper stays on the list while it is still marked; `found` (first seen) is kept.
export function mergeRetractions(old, found, { kinds, by, now, baseline }) {
  const prev = new Map((old || []).map(r => [r.id, r]));
  const list = [], added = [];
  for (const f of found) {
    const k = kinds.get(f.id); if (!k || !k.length) continue;
    const was = prev.get(f.id);
    const r = { ...(was || {}), ...f, kinds: k, by: by.get(f.id) || [], found: was ? was.found : now };
    if (!was && baseline) r.baseline = true;
    list.push(r);
    if (!was && !baseline) added.push(r);
  }
  const rank = r => r.kinds.includes("mine") ? 0 : r.kinds.includes("cited") ? 1 : 2;
  return { list: list.sort((a, b) => rank(a) - rank(b) || b.found - a.found), added };
}
export function retractionNote(list, lang = "en") {
  if (!list.length) return null;
  const pt = lang === "pt", f = list[0];
  const why = r => r.kinds.includes("mine") ? (pt ? "um artigo teu" : "one of your papers")
    : r.kinds.includes("cited") ? (pt ? "um artigo que citas" : "a paper you cite") : (pt ? "um artigo que guardaste" : "a paper you saved");
  return {
    title: list.length === 1 ? (pt ? "Foi retratado " : "Retracted: ") + why(f) : (pt ? `${list.length} artigos retratados` : `${list.length} papers retracted`),
    body: list.length === 1 ? `«${f.title}»` : list.slice(0, 3).map(r => "• " + r.title).join("\n"),
    tag: "retractions", url: "./#hoje",
  };
}
// Crossref's record of a paper lists the notices about it
export function noticeOf(message) {
  const u = (message && message["updated-by"] || []).filter(x => /retract|withdraw|removal/i.test(x.type || ""));
  if (!u.length) return null;
  const best = u.find(x => x.source === "publisher") || u[0];
  const p = ((best.updated || {})["date-parts"] || [])[0] || [];
  return { doi: bareDoi(best.DOI), date: p.length ? p.map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-") : "" };
}

// ---- the month in review -------------------------------------------------------------
// Items count in the month Lume found them. What was already there on the first run has
// no such date, so it counts in the month it was published.
export const monthOf = x => x.baseline ? String(x.date || "").slice(0, 7) : new Date(x.found).toISOString().slice(0, 7);
export const prevMonth = ym => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}` };
// Built only from the public feed. Reading list, notes and archive never enter here.
export function monthReview(feed, ym, { notMine = [], minScore = 0 } = {}) {
  const pick = x => ({ title: x.title, authors: x.authors || "", venue: x.venue || "", date: x.date || "", doi: x.doi || "", ...(x.doi ? {} : { url: x.url || "" }) });
  const inMonth = (feed.citations || []).filter(c => monthOf(c) === ym);
  const drop = new Set(notMine);
  const cites = inMonth.map(c => ({ ...c, cited: (c.cited || []).filter(w => !drop.has(w.id)) })).filter(c => !c.self && c.cited.length)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const count = new Map();
  for (const c of cites) for (const w of c.cited) { const e = count.get(w.id) || { title: w.title, n: 0 }; e.n++; count.set(w.id, e) }
  const papers = (feed.papers || []).filter(p => monthOf(p) === ym && p.score != null && p.score >= minScore).sort((a, b) => b.score - a.score).slice(0, 8);
  const snaps = (feed.snaps || []).filter(s => s.date.slice(0, 7) === ym), before = (feed.snaps || []).filter(s => s.date.slice(0, 7) < ym).pop();
  const end = snaps[snaps.length - 1], start = before || snaps[0];
  return {
    month: ym, name: (feed.author || {}).name || "", inst: (feed.author || {}).inst || "",
    totals: end ? { cites: end.cites, h: end.h, works: end.works, ...(before ? { up: end.cites - start.cites, hUp: end.h - start.h } : {}) } : null,
    cites: cites.slice(0, 60).map(c => ({ ...pick(c), cited: c.cited.map(w => w.title) })),
    citesN: cites.length,
    venues: new Set(cites.map(c => c.venue).filter(Boolean)).size,
    most: [...count.values()].sort((a, b) => b.n - a.n).slice(0, 5),
    papers: papers.map(p => ({ ...pick(p), score: p.score })),
  };
}
const MONTHS = { en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  pt: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"] };
export function monthNote(r, lang = "en") {
  if (!r || (!r.citesN && !r.papers.length)) return null;
  const pt = lang === "pt", name = MONTHS[pt ? "pt" : "en"][+r.month.slice(5) - 1];
  const c = r.citesN;
  return {
    title: pt ? `O teu mês de ${name}` : `Your ${name} in review`,
    body: pt ? `${c === 1 ? "1 citação nova" : c + " citações novas"}. Vê quem te citou e os artigos mais próximos.` : `${c === 1 ? "1 new citation" : c + " new citations"}. See who cited you and the closest papers.`,
    tag: "month", url: `./month.html?m=${r.month}&lang=${pt ? "pt" : "en"}`,
  };
}

// ---- why they cite you: the sentence around the citation ---------------------------------
const entities = s => s.replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch { return m } })
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(+n) } catch { return m } })
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
export const MAXS = 420;
export function tidy(list, max = 3) {
  const out = [], seen = new Set();
  for (const raw of list || []) {
    let s = clean(raw).replace(/\s+([,.;:)\]])/g, "$1").replace(/([([])\s+/g, "$1");
    const k = normTitle(s).slice(0, 90);
    if (s.length < 40 || s.split(" ").length < 7 || seen.has(k)) continue;
    seen.add(k);
    if (s.length > MAXS) s = s.slice(0, MAXS).replace(/\s+\S*$/, "") + "…";
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
// Sentences of an open-access article (JATS XML, as Europe PMC serves it) that cite the
// paper with this DOI or title.
export function jatsContexts(xml, { doi, title }) {
  const src = String(xml || "");
  const refs = [...src.matchAll(/<ref\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/ref>/g)].map(m => ({ id: m[1], body: m[2] }));
  const strip = s => entities(s.replace(/<[^>]+>/g, " "));
  const want = bareDoi(doi), wantT = normTitle(title);
  const hit = refs.findIndex(r => {
    const t = strip(r.body);
    if (want && t.toLowerCase().split(/[\s;,]+/).some(x => bareDoi(x.replace(/^doi:/, "")).replace(/\.$/, "") === want)) return true;
    return wantT.length > 25 && normTitle(t).includes(wantT);
  });
  if (hit < 0) return [];
  const pos = new Map(refs.map((r, i) => [r.id, i]));
  const body = (src.match(/<body\b[^>]*>([\s\S]*)<\/body>/) || [])[1] || "";
  const out = [];
  for (const m of body.replace(/<(table-wrap|disp-formula|fig)\b[\s\S]*?<\/\1>/g, " ").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
    // citations become \u0001index\u0002 so that ranges such as 12–15 can be opened
    let t = m[1].replace(/<xref\b([^>]*)>([\s\S]*?)<\/xref>/g, (all, attrs, text) => {
      const ids = ((attrs.match(/\brid="([^"]+)"/) || [])[1] || "").split(/\s+/).filter(i => pos.has(i));
      return ids.length ? ids.map(i => `\u0001${pos.get(i)}\u0002`).join("") + `\u0003${strip(text)}\u0004` : text;
    });
    t = clean(entities(t.replace(/<[^>]+>/g, "")));
    if (!t.includes("\u0001")) continue;
    // "et al.", "Fig. 2", "e.g." and initials do not end a sentence
    const S = t.replace(/\b(al|e\.g|i\.e|cf|vs|Figs?|Refs?|Eqs?|ca|approx|Dr|sp|spp|No|[A-Z])\.(?=[\s,;)])/g, "$1\u0005")
      .split(/(?<=[.!?](?:["”’)\]]|\u0001\d+\u0002|\u0003[^\u0004]*\u0004|(?<=[\u0002\u0004])[,–-])*)\s+(?=[A-Z0-9"“(\[])/);
    for (const s of S) {
      const cited = new Set([...s.matchAll(/\u0001(\d+)\u0002/g)].map(x => +x[1]));
      for (const r of s.matchAll(/\u0001(\d+)\u0002\u0003[^\u0004]*\u0004\s*[–—-]\s*\u0001(\d+)\u0002/g)) for (let i = +r[1]; i <= +r[2] && i - r[1] < 40; i++) cited.add(i);
      if (cited.has(hit)) out.push(s.replace(/\u0001\d+\u0002/g, "").replace(/[\u0003\u0004]/g, "").replace(/\u0005/g, "."));
    }
  }
  return tidy(out);
}

// ---- calendar to subscribe to ------------------------------------------------------------
const icsText = s => String(s || "").replace(/[\\;,]/g, m => "\\" + m).replace(/\r?\n/g, "\\n");
// lines longer than 75 bytes continue on the next one, after a space
export function icsFold(line) {
  const out = []; let cur = "", n = 0;
  for (const ch of line) { const b = Buffer.byteLength(ch); if (n + b > 74) { out.push(cur); cur = " "; n = 1 } cur += ch; n += b }
  return [...out, cur].join("\r\n");
}
export function icsFeed(events, { lang = "en" } = {}) {
  const pt = lang === "pt", d = s => s.replace(/-/g, "");
  const next = s => { const x = new Date(s + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return d(x.toISOString().slice(0, 10)) };
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Lume//Events//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${pt ? "Lume: conferências" : "Lume: conferences"}`, "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H"];
  for (const e of events) {
    // the stamp is when the event was found, so the file only changes when the events do
    const stamp = new Date(e.found || 0).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z", url = /^https?:\/\/\S+$/.test(e.url || "") ? e.url : "";
    const base = [`DTSTAMP:${stamp}`, "TRANSP:TRANSPARENT", ...(url ? [`URL:${url}`] : [])];
    const name = e.acronym || e.name;
    if (e.start) L.push("BEGIN:VEVENT", `UID:${e.id}@lume`, ...base, `DTSTART;VALUE=DATE:${d(e.start)}`, `DTEND;VALUE=DATE:${next(e.end && e.end >= e.start ? e.end : e.start)}`,
      `SUMMARY:${icsText(name)}`, ...(e.where ? [`LOCATION:${icsText(e.where)}`] : []), `DESCRIPTION:${icsText([e.name, url].filter(Boolean).join("\n"))}`, "END:VEVENT");
    if (e.deadline) L.push("BEGIN:VEVENT", `UID:${e.id}-deadline@lume`, ...base, `DTSTART;VALUE=DATE:${d(e.deadline)}`, `DTEND;VALUE=DATE:${next(e.deadline)}`,
      `SUMMARY:${icsText((pt ? "Prazo: " : "Deadline: ") + name)}`, `DESCRIPTION:${icsText([e.name, url].filter(Boolean).join("\n"))}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P7D", `DESCRIPTION:${icsText(pt ? `Prazo de ${name} daqui a 7 dias` : `${name} deadline in 7 days`)}`, "END:VALARM", "END:VEVENT");
  }
  return [...L, "END:VCALENDAR"].map(icsFold).join("\r\n") + "\r\n";
}
