// Pure helpers for the daily job. No network here, so they can be tested offline.
import { webcrypto as crypto } from "node:crypto";

export const DAY = 864e5;
export const isoDay = t => new Date(t).toISOString().slice(0, 10);

// OpenAlex splits filters on commas, colons and pipes, so those cannot go inside a search value
export const cleanQ = q => String(q || "").replace(/[,:|]/g, " ").replace(/\s+/g, " ").trim();

export function normOrcid(s) {
  const m = String(s || "").match(/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])/i);
  return m ? m[1].toUpperCase() : "";
}

export function invAbs(inv) {
  if (!inv) return "";
  const words = [];
  for (const [w, pos] of Object.entries(inv)) for (const p of pos) words[p] = w;
  return words.filter(Boolean).join(" ");
}

export function authList(w) {
  const a = (w.authorships || []).map(x => x.author && x.author.display_name).filter(Boolean);
  return a.length > 4 ? a.slice(0, 3).join(", ") + " et al." : a.join(", ");
}

export const shortId = id => String(id || "").split("/").pop();

export function toWork(w) {
  const src = w.primary_location && w.primary_location.source;
  return {
    id: shortId(w.id),
    title: String(w.title || "Untitled").replace(/\s+/g, " ").trim(),
    doi: String(w.doi || "").replace(/^https?:\/\/doi\.org\//, ""),
    url: (w.primary_location && w.primary_location.landing_page_url) || "",
    date: w.publication_date || "",
    venue: (src && src.display_name) || "",
    type: w.type || "",
    oa: !!(w.open_access && w.open_access.is_oa),
    pdf: (w.best_oa_location && (w.best_oa_location.pdf_url || w.best_oa_location.landing_page_url)) || (w.open_access && w.open_access.oa_url) || "",
    authors: authList(w),
    cites: w.cited_by_count || 0,
    abs: invAbs(w.abstract_inverted_index).slice(0, 900),
  };
}

// ---- WikiCFP search results ------------------------------------------------
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseCfpDate(s) {
  const m = String(s || "").match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})/);
  if (!m || !(m[1].toLowerCase() in MONTHS)) return "";
  const d = new Date(Date.UTC(+m[3], MONTHS[m[1].toLowerCase()], +m[2]));
  return isoDay(d);
}
const unent = s => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

// Each event is two table rows: [acronym link][full name colspan=3] then [when][where][deadline]
export function parseWikiCfp(html, keyword) {
  const out = [];
  const re = /<a href="\/cfp\/servlet\/event\.showcfp\?eventid=(\d+)[^"]*">([\s\S]*?)<\/a>\s*<\/td>\s*<td[^>]*colspan="?3"?[^>]*>([\s\S]*?)<\/td>\s*<\/tr>\s*<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(html))) {
    const when = unent(m[4]);
    const [a, b] = when.split(/\s+-\s+/);
    const deadlineTxt = unent(m[6]);
    out.push({
      id: "cfp" + m[1],
      acronym: unent(m[2]),
      name: unent(m[3]),
      when: when === "N/A" ? "" : when,
      start: parseCfpDate(a),
      end: parseCfpDate(b || a),
      where: unent(m[5]) === "N/A" ? "" : unent(m[5]),
      deadline: parseCfpDate(deadlineTxt),
      url: "http://www.wikicfp.com/cfp/servlet/event.showcfp?eventid=" + m[1],
      source: "wikicfp",
      keywords: [keyword],
    });
  }
  return out;
}

// ---- merging ---------------------------------------------------------------
// Adds items not yet in the list. Items found on the very first run of a section are
// marked baseline, so the first run does not send a flood of notifications.
// `known` holds ids seen in earlier runs, also those since trimmed from the list,
// so an item that drops out and comes back is not announced again.
export function mergeItems(list, incoming, { now, baseline, update, known }) {
  const byId = new Map(list.map(x => [x.id, x]));
  const added = [];
  for (const it of incoming) {
    const old = byId.get(it.id);
    if (old) { update && update(old, it); continue }
    const item = { ...it, found: now };
    const quiet = baseline || (known && known.has(it.id));
    if (known) known.add(it.id);
    if (quiet) item.baseline = true;
    byId.set(it.id, item);
    list.push(item);
    if (!quiet) added.push(item);
  }
  return added;
}

// keeps the newest items (by publication date, then by when they were found)
export function trim(list, { keepDays, cap, now }) {
  let L = list.filter(x => !keepDays || now - (x.found || now) < keepDays * DAY);
  if (cap && L.length > cap) L = L.sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.found - a.found).slice(0, cap);
  return L;
}
export const knownSet = (feed, key) => new Set([...((feed.known && feed.known[key]) || []), ...((feed[key] || []).map(x => x.id))]);
export const saveKnown = (feed, key, set) => { feed.known ||= {}; feed.known[key] = [...set].slice(-6000) };

export function hIndex(cites) {
  const s = [...cites].sort((a, b) => b - a);
  let h = 0;
  while (h < s.length && s[h] >= h + 1) h++;
  return h;
}

// ---- notification text -------------------------------------------------------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const TEXT = {
  en: {
    oneCite: "New citation of your work", cites: n => plural(n, "new citation", "new citations"),
    bumpBody: "Your papers were cited again.", papers: n => plural(n, "new paper", "new papers") + " in your topics",
    events: n => plural(n, "new event", "new events"),
  },
  pt: {
    oneCite: "Nova citação de um artigo teu", cites: n => plural(n, "nova citação", "novas citações"),
    bumpBody: "Os teus artigos foram citados de novo.", papers: n => plural(n, "artigo novo", "artigos novos") + " nos teus temas",
    events: n => plural(n, "evento novo", "eventos novos"),
  },
};
export function notifications({ papers, citations, events, citeBumps, lang = "en" }) {
  const T = TEXT[lang] || TEXT.en, out = [];
  if (citations.length) {
    const first = citations[0];
    out.push({
      title: citations.length === 1 ? T.oneCite : T.cites(citations.length),
      body: citations.length === 1 ? `«${first.title}»${first.venue ? " — " + first.venue : ""}` : citations.slice(0, 3).map(c => "• " + c.title).join("\n"),
      tag: "citations", url: "./#citacoes",
    });
  } else if (citeBumps > 0) {
    out.push({ title: T.cites(citeBumps), body: T.bumpBody, tag: "citations", url: "./#citacoes" });
  }
  if (papers.length) out.push({ title: T.papers(papers.length), body: papers.slice(0, 3).map(p => "• " + p.title).join("\n"), tag: "papers", url: "./#artigos" });
  if (events.length) out.push({ title: T.events(events.length), body: events.slice(0, 3).map(e => `• ${e.acronym}${e.where ? " · " + e.where : ""}`).join("\n"), tag: "events", url: "./#eventos" });
  return out;
}

// ---- push subscriptions ------------------------------------------------------
// The app encrypts each device's subscription with the repository's public RSA key
// (RSA-OAEP wraps a fresh AES-GCM key), so the files in data/devices/ are unreadable
// without the SUBSCRIPTIONS_PRIVATE_KEY secret.
const b64 = s => Uint8Array.from(Buffer.from(s, "base64"));
export async function decryptSubscription(env, privateJwk) {
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["unwrapKey"]);
  const aes = await crypto.subtle.unwrapKey("raw", b64(env.key), key, { name: "RSA-OAEP" }, { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, aes, b64(env.data));
  return JSON.parse(Buffer.from(plain).toString("utf8"));
}
// Same algorithm the app uses, for tests and for adding a device by hand
export async function encryptSubscription(sub, publicJwk) {
  const key = await crypto.subtle.importKey("jwk", publicJwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, Buffer.from(JSON.stringify(sub)));
  const wrapped = await crypto.subtle.wrapKey("raw", aes, key, { name: "RSA-OAEP" });
  const enc = u => Buffer.from(new Uint8Array(u)).toString("base64");
  return { v: 1, key: enc(wrapped), iv: enc(iv), data: enc(data) };
}

// Apple reads the Topic header as base64url and refuses words that cannot be one, such as
// "citations" (9 letters), so the tag goes encoded
export const pushTopic = tag => Buffer.from(String(tag)).toString("base64url").slice(0, 32);
export async function makePushKeys() {
  const k = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["wrapKey", "unwrapKey"]);
  const [publicKey, privateKey] = await Promise.all([k.publicKey, k.privateKey].map(x => crypto.subtle.exportKey("jwk", x)));
  return { publicKey, privateKey };
}

// ---- pictures -------------------------------------------------------------------
// The picture a publisher puts in a paper's page for link previews (og:image). For many
// journals it is the graphical abstract (TOC graphic) or the first figure; for others it is
// the journal cover or logo, which the caller drops when many papers share it.
export function ogImage(html, base = "") {
  const metas = String(html || "").match(/<meta\b[^>]*>/gi) || [];
  const attr = (m, k) => { const x = m.match(new RegExp(`\\b${k}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i")); return x ? (x[2] ?? x[3]) : "" };
  for (const want of ["og:image", "twitter:image", "citation_graphical_abstract", "dc.image"]) {
    const m = metas.find(m => (attr(m, "property") || attr(m, "name")).toLowerCase() === want);
    const c = m && attr(m, "content").replace(/&amp;/g, "&").trim();
    if (!c || /logo|cover|default|placeholder|favicon|sprite|banner|social[-_]?share|\.svg(\?|$)/i.test(c)) continue;
    try { return new URL(c, base || undefined).href } catch { continue }
  }
  return "";
}

// ---- ConfIDent (TIB) -------------------------------------------------------------
const smwDate = v => {
  const raw = v && (v.raw || v);
  const m = String(raw || "").match(/^\d+\/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : "";
};
export function parseConfident(json, keyword) {
  const res = json && json.query && json.query.results;
  if (!res || Array.isArray(res)) return [];
  return Object.entries(res).map(([page, v]) => {
    const p = v.printouts || {}, first = k => (p[k] || [])[0];
    const country = String((first("Country") || {}).fulltext || first("Country") || "").replace(/^Country:/, "");
    const city = first("City") || "";
    const title = String(first("Title") || v.displaytitle || page).replace(/^"|"$/g, "");
    return {
      id: "cf-" + page.split(":").pop().slice(0, 12),
      acronym: String(first("Acronym") || title).slice(0, 80),
      name: title,
      start: smwDate(first("Start Date")), end: smwDate(first("End Date")),
      where: [city, country].filter(Boolean).join(", "),
      deadline: smwDate(first("Submission Deadline")) || smwDate(first("Paper Deadline")),
      url: first("Official Website") || v.fullurl,
      source: "confident",
      keywords: [keyword],
    };
  });
}

// ---- weekly digest ---------------------------------------------------------------
export function digest(pending, lang = "en") {
  const n = k => (pending[k] || []).length;
  if (!n("papers") && !n("citations") && !n("events") && !n("published")) return null;
  const pt = lang === "pt";
  const parts = [
    n("papers") && (pt ? plural(n("papers"), "artigo", "artigos") : plural(n("papers"), "paper", "papers")),
    n("citations") && (pt ? plural(n("citations"), "citação", "citações") : plural(n("citations"), "citation", "citations")),
    n("events") && (pt ? plural(n("events"), "evento", "eventos") : plural(n("events"), "event", "events")),
    n("published") && (pt ? plural(n("published"), "preprint publicado", "preprints publicados") : plural(n("published"), "preprint published", "preprints published")),
  ].filter(Boolean);
  const top = [...(pending.published || []), ...(pending.citations || []), ...(pending.papers || [])].slice(0, 3).map(x => "• " + x.title);
  return { title: (pt ? "A tua semana: " : "Your week: ") + parts.join(", "), body: top.join("\n"), tag: "digest", url: "./#hoje" };
}
export function publishedNote(list, lang = "en") {
  if (!list.length) return null;
  const pt = lang === "pt", f = list[0];
  return {
    title: list.length === 1 ? (pt ? "Um preprint foi publicado" : "A preprint was published") : (pt ? `${list.length} preprints foram publicados` : `${list.length} preprints were published`),
    body: list.length === 1 ? `«${f.title}»${f.venue ? (pt ? " em " : " in ") + f.venue : ""}` : list.slice(0, 3).map(x => "• " + x.title).join("\n"),
    tag: "published", url: "./#artigos",
  };
}
export const normTitle = s => String(s || "").toLowerCase().replace(/<[^>]+>/g, "").replace(/[^a-z0-9]+/g, " ").trim();
