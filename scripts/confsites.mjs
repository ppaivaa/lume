// Reads conferences from their own sites and from two calendars, so that the list in
// conferences.json keeps itself up to date: dates, deadlines and the next editions.
// Pure functions, no network.
import { isoDay, DAY } from "./lib.mjs";

const ENT = { amp: "&", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lt: "<", gt: ">" };
export const plainText = html => String(html || "").replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&(\w+);/g, (m, k) => ENT[k] ?? m).replace(/\s+/g, " ").trim();

// ---- dates as people write them ----------------------------------------------------
const MON = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const D = "(\\d{1,2})(?:st|nd|rd|th)?", TO = "\\s*(?:-|–|—|to|until|and)\\s*", WD = "(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\\s+)?";
const mon = s => "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(s.toLowerCase().slice(0, 3)) / 3;
const iso = (y, m, d) => { const t = new Date(Date.UTC(+y, m, +d)); return t.getUTCMonth() === m && t.getUTCDate() === +d ? isoDay(t) : "" };
const RANGES = [
  // July 18 - 23, 2027
  [new RegExp(`\\b(${MON})\\s+${D}${TO}${WD}${D},?\\s+(20\\d\\d)\\b`, "gi"), m => [iso(m[4], mon(m[1]), m[2]), iso(m[4], mon(m[1]), m[3])]],
  // August 29 - September 3, 2027
  [new RegExp(`\\b(${MON})\\s+${D}${TO}${WD}(${MON})\\s+${D},?\\s+(20\\d\\d)\\b`, "gi"), m => [iso(m[5], mon(m[1]), m[2]), iso(m[5], mon(m[3]), m[4])]],
  // 6-9 September 2027
  [new RegExp(`\\b${D}${TO}${WD}${D}\\s+(${MON}),?\\s+(20\\d\\d)\\b`, "gi"), m => [iso(m[4], mon(m[3]), m[1]), iso(m[4], mon(m[3]), m[2])]],
  // 31 March - 2 April 2027
  [new RegExp(`\\b${D}\\s+(${MON})${TO}${WD}${D}\\s+(${MON}),?\\s+(20\\d\\d)\\b`, "gi"), m => [iso(m[5], mon(m[2]), m[1]), iso(m[5], mon(m[4]), m[3])]],
];
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
// date ranges in the order of the page; a meeting lasts at most two weeks
function rangesAt(text) {
  const out = [];
  for (const [re, f] of RANGES) for (const m of text.matchAll(re)) {
    const [start, end] = f(m);
    if (start && end && days(start, end) >= 0 && days(start, end) <= 14) out.push({ start, end, at: m.index, to: m.index + m[0].length });
  }
  return out.sort((a, b) => a.at - b.at);
}
export function dateRanges(text) {
  const seen = new Set();
  return rangesAt(text).filter(r => !seen.has(r.start + r.end) && seen.add(r.start + r.end)).map(({ start, end }) => ({ start, end }));
}
// the words between the previous dates and these ones: what these dates are about
function about(text, r) {
  const all = rangesAt(text), i = all.findIndex(x => x.start === r.start && x.end === r.end);
  return i < 0 ? "" : text.slice(i ? all[i - 1].to : 0, all[i].at).toLowerCase();
}
const nameWords = s => String(s || "").toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(w => w.length > 2 && !/^\d+$/.test(w));
const DATE = `(?:(${MON})\\s+${D},?\\s+(20\\d\\d)|${D}\\s+(${MON}),?\\s+(20\\d\\d))`;
const dateOf = (m, i) => m[i] ? iso(m[i + 2], mon(m[i]), m[i + 1]) : iso(m[i + 5], mon(m[i + 4]), m[i + 3]);
export const hasDate = (text, day) => [...text.matchAll(new RegExp(DATE, "gi"))].some(m => dateOf(m, 1) === day);
// "abstract submission deadline: 1 March 2027", "applications must be submitted by June 20, 2027"
export function abstractDeadline(text, { start, today }) {
  const gap = "[^.!?\\d]{0,60}?";
  const res = [
    new RegExp(`\\b(?:abstracts?|poster|talks?|papers?|oral)\\b${gap}\\b(?:deadline|due|submission|submit(?:ted)?|closes?|by)\\b${gap}${DATE}`, "gi"),
    new RegExp(`\\b(?:deadline|last day)\\b${gap}\\b(?:abstracts?|submissions?)\\b${gap}${DATE}`, "gi"),
    new RegExp(`\\bapplications?\\b${gap}\\bmust be submitted by\\b${gap}${DATE}`, "gi"),
  ];
  const found = [];
  for (const re of res) for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index).split(/[.!?\d]/).pop();
    if (/notif|accept|registration|early|opens?\b|payment/i.test(before + m[0])) continue;
    const d = dateOf(m, 1); if (d && d >= today && (!start || d <= start)) found.push(d);
  }
  return found.sort()[0] || "";
}

// ---- structured data (schema.org) that many sites carry ------------------------------
export function jsonLd(html) {
  const out = [];
  const walk = x => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { out.push(x); if (x["@graph"]) walk(x["@graph"]) } };
  for (const m of String(html || "").matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1])) } catch { /* broken block */ } }
  return out;
}
const isEv = x => [].concat(x["@type"] || []).some(t => /Event$/.test(t));
const day = s => (String(s || "").match(/^\d{4}-\d\d-\d\d/) || [""])[0];
function siteDates(html, text) {
  const ld = new Map(jsonLd(html).filter(isEv).map(x => ({ start: day(x.startDate), end: day(x.endDate) || day(x.startDate) })).filter(r => r.start).map(r => [r.start, r]));
  return ld.size === 1 ? { sure: true, list: [...ld.values()] } : { sure: false, list: dateRanges(text) };
}

// What the site of a conference says now, compared with what is known: only the changes.
// Pages list other meetings and dates too, so when in doubt nothing changes.
export function refresh(e, html, today) {
  const text = plainText(html), { sure, list } = siteDates(html, text), out = {};
  const year = (e.start || "").slice(0, 4);
  if (!e.start) { const r = list.find(r => r.end >= today); if (r) Object.assign(out, { start: r.start, end: r.end }) }
  else if (!list.some(r => r.start === e.start)) {
    const same = list.filter(r => r.start.slice(0, 4) === year);
    if (same.length === 1 && (sure || Math.abs(days(e.start, same[0].start)) <= 120)) Object.assign(out, { start: same[0].start, end: same[0].end });
  } else if (e.end) { const r = list.filter(r => r.start === e.start); if (r.length === 1 && r[0].end !== e.end && r[0].end > r[0].start) out.end = r[0].end }
  const start = out.start || e.start || "";
  if (!e.deadline || !hasDate(text, e.deadline)) { const d = abstractDeadline(text, { start, today }); if (d && d !== e.deadline) out.deadline = d }
  return out;
}

// The next edition: the site of each year ("next": "https://stc{year}.de/"), or the same
// address with a later date.
export function nextUrls(e) {
  const y = +(e.start || "").slice(0, 4); if (!y) return [];
  return e.next ? [1, 2, 3].map(k => ({ year: y + k, url: e.next.replaceAll("{year}", y + k) })) : [{ year: 0, url: e.url }];
}
const roll = (s, from, to) => String(s).replaceAll(String(from), String(to));
export function nextEdition(e, { year, url }, html, today) {
  const text = plainText(html), { sure, list } = siteDates(html, text), y0 = +e.start.slice(0, 4);
  // on the page of one edition the first dates are its own; elsewhere they must be the only ones
  const later = list.filter(r => r.end >= today && (year ? +r.start.slice(0, 4) === year : +r.start.slice(0, 4) > y0));
  const r = year ? later[0] : later.length === 1 && later[0];
  if (!r) return null;
  // a page that lists several meetings: the dates must be next to the name of this one
  if (!year && !sure) { const near = about(text, r); if (!nameWords(e.acronym).every(w => near.includes(w))) return null }
  const y = r.start.slice(0, 4), series = e.series || e.id.replace(/-?\d{4}$/, "");
  return { id: `${series}-${y}`, series, acronym: roll(e.acronym, y0, y), name: roll(e.name, y0, y).replace(/^\d+(st|nd|rd|th|\.º)\s+/i, ""), start: r.start, end: r.end, where: "",
    deadline: abstractDeadline(text, { start: r.start, today }), url, ...(e.next && { next: e.next }) };
}

// ---- calendars -----------------------------------------------------------------------
export function parseIcs(ics) {
  const un = s => String(s || "").replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim();
  return String(ics || "").replace(/\r?\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1).map(b => {
    const f = k => (b.match(new RegExp(`^${k}((?:;[^:\\r\\n]*)?):(.*)$`, "m")) || []);
    const date = (k, end) => {
      const [, par, v] = f(k), m = String(v || "").match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z?))?/); if (!m) return "";
      let t = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
      if (m[6]) t += 2 * 36e5;                                      // midnight in Europe is 22h or 23h UTC
      if (end && (!m[4] || (m[6] && +m[4] >= 22))) t -= DAY;         // the end of a whole-day event is the day after
      return isoDay(t);
    };
    const start = date("DTSTART"), end = date("DTEND", true);
    const place = un(f("LOCATION")[2]).split(/\s*,\s*/).filter(Boolean), country = place.at(-1) || "";
    const city = place.filter(p => p !== country && !/\d/.test(p)).at(-1) || "";
    return { uid: un(f("UID")[2]), name: un(f("SUMMARY")[2]), url: un(f("URL")[2]), start, end: end >= start ? end : start, where: [city, country].filter(Boolean).join(", ") };
  }).filter(e => e.uid && e.name && e.start);
}
// World Wide: a page per field with the next conferences, and one page per conference
export const worldList = html => jsonLd(html).filter(x => x["@type"] === "ItemList").flatMap(x => x.itemListElement || [])
  .map(x => ({ name: x.name, url: x.url })).filter(x => x.name && /^https:\/\/world-wide\.org\/conference\/[\w-]+$/.test(x.url || ""));
export function worldEvent(html, url, today) {
  const x = jsonLd(html).find(x => isEv(x) && x.startDate); if (!x || /Cancelled/.test(x.eventStatus || "")) return null;
  const place = x.location && [].concat(x.location)[0], start = day(x.startDate);
  const site = [].concat(x.offers || []).map(o => o && o.url).find(u => /^https?:/.test(u || ""));
  return { id: "ww-" + url.split("/").pop(), acronym: x.name.slice(0, 80), name: x.name, start, end: day(x.endDate) || start,
    where: (place && place["@type"] !== "VirtualLocation" && place.name) || (place ? "Online" : ""),
    deadline: abstractDeadline(plainText(html), { start, today }), url: site || url, source: "worldwide", keywords: [] };
}
