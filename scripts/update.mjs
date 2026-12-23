// Daily job: reads config.json, looks for new papers, new citations of your papers and
// upcoming conferences, writes data/feed.json and sends Web Push notifications.
//
//   OPENALEX_API_KEY            optional free key from openalex.org (more daily budget)
//   VAPID_PRIVATE_KEY           private half of config.push.vapidPublicKey
//   SUBSCRIPTIONS_PRIVATE_KEY   JWK that opens data/devices/*.json
//   LUME_DATA                   folder of the private data repository, when the data is not kept
//                               next to the code; it then makes and keeps its own push keys
//   DRY_RUN=1                   do everything except write files and send pushes
import fs from "node:fs";
import path from "node:path";
import webpush from "web-push";
import {
  DAY, isoDay, cleanQ, authList, normOrcid, toWork, shortId, parseWikiCfp, mergeItems, trim, hIndex,
  notifications, decryptSubscription, makePushKeys, pushTopic, knownSet, saveKnown, invAbs,
  parseConfident, digest, publishedNote, normTitle, ogImage,
} from "./lib.mjs";
import { makeScorer } from "./score.mjs";
import { isEvent, inField, inCore, sameEvent, sameName, uniqueEvents, curatedEvents } from "./events.mjs";
import { refresh, nextUrls, nextEdition, parseIcs, worldList, worldEvent } from "./confsites.mjs";
import { extras } from "./extras-job.mjs";
import { tokenAlert } from "./health.mjs";
import { lowUpload, foldPapers, samePaper, newCiters, followedNote } from "./papers.mjs";
import { groups, altOf, foldCitations, titleKey, versionOf, applyVersion, olderCitations } from "./versions.mjs";

const PRIVATE = !!process.env.LUME_DATA;
const ROOT = PRIVATE ? path.resolve(process.env.LUME_DATA) : path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CONFIG = path.join(ROOT, "config.json");
const FEED = path.join(ROOT, "data", "feed.json");
const DEVICES = path.join(ROOT, "data", "devices");
const DRY = !!process.env.DRY_RUN;
const KEY = process.env.OPENALEX_API_KEY || "";
const now = Date.now();
const today = isoDay(now);
const log = (...a) => console.log(...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return d } };
const config = readJSON(CONFIG, {});
const feed = readJSON(FEED, {});
for (const k of ["papers", "citations", "events", "myWorks", "snaps", "runs"]) feed[k] ||= [];
feed.seen ||= { topics: [], keywords: [], citations: false };
feed.watch ||= [];
feed.pending ||= {};
let SCORE = () => null;     // paper -> 0..100, see score.mjs
let REFS = [];              // papers you cite most often (OpenAlex ids)
let WORKS = [];             // your papers as OpenAlex returned them
const RELATED = "Related to your work";

// ---- network -----------------------------------------------------------------
async function get(url, { json = true, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Lume/1.0 (research alerts; GitHub Actions)" } });
      if (r.status === 429 || r.status >= 500) { last = new Error("HTTP " + r.status); await sleep(1500 * (i + 1)); continue }
      if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200));
      return json ? r.json() : r.text();
    } catch (e) { last = e; await sleep(1000 * (i + 1)) }
  }
  throw last;
}
const OA = "https://api.openalex.org";
const oa = (p, params = {}) => {
  const u = new URL(OA + p);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, v);
  if (KEY) u.searchParams.set("api_key", KEY);
  return get(u.toString());
};
const SELECT = "id,doi,title,publication_date,primary_location,type,authorships,cited_by_count,abstract_inverted_index,open_access,best_oa_location";

const errors = [], unsent = []; // unsent: titles of alerts that did not reach a device
async function step(name, fn) {
  try { return await fn() } catch (e) { errors.push(`${name}: ${e.message}`); log(`! ${name}: ${e.message}`) }
}

// ---- 1. profile ----------------------------------------------------------------
async function profile() {
  const orcid = normOrcid(config.orcid);
  if (!orcid) { log("No ORCID in config.json, skipping profile and citations"); return null }
  const a = await oa(`/authors/orcid:${orcid}`);
  const inst = (a.last_known_institutions || [])[0];
  feed.author = {
    id: shortId(a.id), orcid, name: a.display_name,
    inst: inst ? inst.display_name : "",
    works: a.works_count || 0, cites: a.cited_by_count || 0,
    h: (a.summary_stats && a.summary_stats.h_index) || 0,
    i10: (a.summary_stats && a.summary_stats.i10_index) || 0,
    topics: (a.topics || []).slice(0, 8).map(t => ({ id: shortId(t.id), name: t.display_name, count: t.count })),
    byYear: (a.counts_by_year || []).map(y => ({ year: y.year, cites: y.cited_by_count, works: y.works_count })).sort((x, y) => x.year - y.year),
  };
  // your works, most cited first
  const prev = new Map(feed.myWorks.map(w => [w.id, w.cites])), hadAlt = new Map(feed.myWorks.map(w => [w.id, (w.alt || []).join()]));
  // plain page numbers: cursor paging needs an API key, and 5 x 200 works is plenty
  let works = [];
  for (let page = 1; page <= 5; page++) {
    const r = await oa("/works", { filter: `author.id:${feed.author.id}`, sort: "cited_by_count:desc", "per-page": 200, page, select: "id,doi,title,publication_year,cited_by_count,primary_location,type,abstract_inverted_index,referenced_works,authorships" });
    works = works.concat(r.results || []);
    if ((r.results || []).length < 200) break;
  }
  WORKS = works;
  feed.myWorks = works.map(w => ({
    id: shortId(w.id), title: (w.title || "Untitled").replace(/\s+/g, " "),
    doi: (w.doi || "").replace(/^https?:\/\/doi\.org\//, ""), year: w.publication_year,
    venue: (w.primary_location && w.primary_location.source && w.primary_location.source.display_name) || "",
    authors: authList(w),
    cites: w.cited_by_count || 0, prev: prev.has(shortId(w.id)) ? prev.get(shortId(w.id)) : null,
  }));
  // two records of the same work (preprint and article, two editions) are one paper, cited by
  // whoever cites any of them, each citing paper counted once
  const typeOf = new Map(works.map(w => [shortId(w.id), w.type]));
  const out = [];
  for (const g of groups(feed.myWorks.map(w => ({ ...w, type: typeOf.get(w.id) })))) {
    const { type, ...w } = g[0];
    if (g.length > 1) {
      w.alt = altOf(g);
      const r = await step("versions", () => oa("/works", { filter: `cites:${[w.id, ...w.alt].join("|")}`, "per-page": 1, select: "id" }));
      w.cites = Math.max(w.cites, (r && r.meta && r.meta.count) || 0);
      // the count changed because of the join, not because of new citations
      if (hadAlt.get(w.id) !== w.alt.join()) w.prev = null;
    }
    out.push(w);
  }
  feed.myWorks = out.sort((a, b) => b.cites - a.cites);
  if (!feed.author.h) feed.author.h = hIndex(feed.myWorks.map(w => w.cites));
  // what this person writes about, for the relevance score (score.mjs)
  feed.profileDocs ||= {};
  feed.profileDocs.mine = works.filter(w => w.type !== "peer-review" && w.title)
    .map(w => ({ id: shortId(w.id), title: w.title.replace(/\s+/g, " "), abs: invAbs(w.abstract_inverted_index).slice(0, 1500) }));
  // the literature you build on: references that two or more of your papers share
  const refCount = new Map();
  for (const w of works) for (const r of new Set((w.referenced_works || []).map(shortId))) refCount.set(r, (refCount.get(r) || 0) + 1);
  REFS = [...refCount].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 150);
  // your own preprints are watched until a journal version appears
  for (const w of works.filter(w => w.type === "preprint"))
    if (!feed.watch.some(x => x.id === shortId(w.id))) feed.watch.push({ id: shortId(w.id), title: (w.title || "").replace(/\s+/g, " "), mine: true, since: today });
  const last = feed.snaps[feed.snaps.length - 1];
  if (!last || last.date !== today) feed.snaps.push({ date: today, cites: feed.author.cites, works: feed.author.works, h: feed.author.h });
  else Object.assign(last, { cites: feed.author.cites, works: feed.author.works, h: feed.author.h });
  feed.snaps = feed.snaps.slice(-400);
  const bumps = feed.myWorks.reduce((s, w) => s + (w.prev === null ? 0 : Math.max(0, w.cites - w.prev)), 0);
  log(`Profile: ${feed.author.name}, ${feed.myWorks.length} works, ${feed.author.cites} citations (+${bumps})`);
  return { bumps };
}

// ---- 2. who cited you ------------------------------------------------------------
async function citations() {
  if (!feed.author || !feed.myWorks.length) return [];
  const mine = new Map(feed.myWorks.flatMap(w => [w.id, ...(w.alt || [])].map(id => [id, w.id]))); // any version -> the one shown
  const titleOf = new Map(feed.myWorks.map(w => [w.id, w.title]));
  const since = isoDay(now - 365 * DAY);
  const ids = feed.myWorks.filter(w => w.cites > 0).flatMap(w => [w.id, ...(w.alt || [])]);
  const toCitation = w => {
    const it = toWork(w);
    delete it.abs;
    it.cited = [...new Set((w.referenced_works || []).map(shortId).filter(x => mine.has(x)).map(x => mine.get(x)))].map(x => ({ id: x, title: titleOf.get(x) }));
    it.self = (w.authorships || []).some(a => a.author && shortId(a.author.id) === feed.author.id);
    return it;
  };
  const found = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await oa("/works", {
      filter: `cites:${ids.slice(i, i + 50).join("|")},from_publication_date:${since},to_publication_date:${today}`,
      sort: "publication_date:desc", "per-page": 100, select: SELECT + ",referenced_works",
    });
    found.push(...(r.results || []).map(toCitation));
    await sleep(200);
  }
  const baseline = !feed.seen.citations;
  const known = knownSet(feed, "citations");
  // a preprint keeps the date of its first version, so one from over a year ago can start citing
  // you in a new version. The first search only takes note of those that already do.
  try {
    const older = [];
    for (let i = 0; i < ids.length; i += 50) for (let page = 1; page <= 5; page++) {
      const r = await oa("/works", { filter: `cites:${ids.slice(i, i + 50).join("|")},type:preprint,to_publication_date:${isoDay(now - 366 * DAY)}`, "per-page": 100, page, select: SELECT + ",referenced_works" });
      older.push(...(r.results || []).map(toCitation));
      await sleep(200);
      if ((r.results || []).length < 100) break;
    }
    const fresh = olderCitations(older, { known, first: !feed.seen.olderPreprints });
    feed.seen.olderPreprints = true;
    found.push(...fresh);
    log(`Older preprints that cite you: ${older.length}, ${fresh.length} new`);
  } catch (e) { errors.push(`older preprints: ${e.message}`); log(`! older preprints: ${e.message}`) }
  const had = new Set(feed.citations.map(c => titleKey(c.title)));
  let added = mergeItems(feed.citations, found, {
    now, baseline, known,
    update: (old, it) => { old.cites = it.cites; old.cited = it.cited.length ? it.cited : old.cited },
  });
  feed.seen.citations = true;
  // a later version of a preprint: its own date and title, before any alert goes out
  for (const c of feed.citations.filter(c => versionOf(c.doi) > 1 && !c.ver).slice(0, 25)) {
    try { const j = await get(`https://api.crossref.org/works/${encodeURIComponent(c.doi)}`); if (applyVersion(c, j.message)) log(`Version ${c.ver} of a citing preprint: ${c.date}`) }
    catch (e) { log(`  no version date for ${c.doi}: ${e.message}`) }
    await sleep(300);
  }
  // the article of a preprint that already cited you is not a new citation
  feed.citations = foldCitations(feed.citations);
  const shown = new Set(feed.citations.map(c => c.id));
  added = added.filter(c => shown.has(c.id) && (titleKey(c.title).length < 25 || !had.has(titleKey(c.title))));
  feed.citations = trim(feed.citations, { keepDays: 400, cap: 800, now });
  saveKnown(feed, "citations", known);
  log(`Citations: ${found.length} in the last year, ${added.length} new${baseline ? " (first run, no alerts)" : ""}`);
  return added.filter(c => !c.self);
}

// ---- 3. new papers in your topics -------------------------------------------------
function topicList() {
  const t = (config.topics || []).map(q => cleanQ(q)).filter(Boolean).map(q => ({ key: "q:" + q.toLowerCase(), label: q, filter: `title_and_abstract.search:${q}` }));
  if (config.useProfileTopics !== false && feed.author)
    for (const p of feed.author.topics.slice(0, config.profileTopicCount || 3))
      t.push({ key: "t:" + p.id, label: p.name, filter: `topics.id:${p.id}` });
  return t;
}
async function papers() {
  const days = Math.max(1, Math.min(60, config.daysBack || 7));
  const since = isoDay(now - days * DAY);
  const types = (config.paperTypes && config.paperTypes.length ? config.paperTypes : ["article", "preprint", "review"]).join("|");
  const per = Math.max(5, Math.min(100, config.perTopic || 25));
  const own = feed.author && feed.author.id;
  const topics = topicList(), followed = [];
  for (const f of config.follow || []) {
    const id = String(f.id || "").split("/").pop();
    if (/^A\d+$/.test(id)) topics.push({ key: "a:" + id, label: f.name || id, filter: `authorships.author.id:${id}`, follow: true });
    if (/^I\d+$/.test(id)) topics.push({ key: "i:" + id, label: f.name || id, filter: `authorships.institutions.lineage:${id}`, follow: true });
    if (/^W\d+$/.test(id)) followed.push({ id, label: f.name || id });
  }
  // new papers that cite the same literature as you: often the closest to your work.
  // Software and textbook references that everyone cites are left out.
  if (REFS.length) await step("related refs", async () => {
    const keep = [];
    for (let i = 0; i < REFS.length; i += 50) {
      const r = await oa("/works", { filter: `openalex:${REFS.slice(i, i + 50).join("|")}`, "per-page": 50, select: "id,cited_by_count" });
      for (const w of r.results || []) if ((w.cited_by_count || 0) <= 1500) keep.push(shortId(w.id));
    }
    const ids = REFS.filter(id => keep.includes(id)).slice(0, 60);
    for (let i = 0; i < ids.length; i += 30) topics.push({ key: "r:refs", label: RELATED, filter: `cites:${ids.slice(i, i + 30).join("|")}`, related: true });
  });
  await feedbackDocs();
  rescore();
  const seen = new Set(feed.seen.topics);
  const added = [], known = knownSet(feed, "papers");
  for (const t of topics) {
    await step(`papers "${t.label}"`, async () => {
      const r = await oa("/works", { filter: `${t.filter},from_publication_date:${t.related ? isoDay(now - Math.max(days, 30) * DAY) : since},to_publication_date:${today},type:${types}`, sort: "publication_date:desc", "per-page": per, select: SELECT + ",keywords,topics" });
      const hits = (r.results || [])
        .filter(w => !own || !(w.authorships || []).some(a => a.author && shortId(a.author.id) === own))
        .map(w => { const it = { ...toWork(w), topics: [t.label] }; it.score = SCORE(it); if (t.follow) it.follow = [t.label]; return it })
        // the same paper under another id (preprint server copies, duplicates)
        .filter(it => !feed.papers.some(p => p.id !== it.id && ((it.doi && p.doi === it.doi) || normTitle(p.title) === normTitle(it.title))))
        // papers that only share references with you must also be about the same things
        .filter(it => !t.related || it.score == null || it.score >= (config.relatedMin || 45))
        // unreviewed uploads far from your work, and the same upload under two ids
        .filter((it, i, L) => !lowUpload(it) && L.findIndex(x => samePaper(x, it)) === i);
      added.push(...mergeItems(feed.papers, hits, {
        now, baseline: !seen.has(t.key), known,
        update: (old, it) => {
          old.cites = it.cites; if (it.score != null) old.score = it.score;
          if (!old.topics.includes(t.label)) old.topics.push(t.label);
          if (t.follow) old.follow = [...new Set([...(old.follow || []), t.label])];
        },
      }));
      log(`Papers "${t.label}"${t.related ? " (shared references)" : ""}: ${hits.length} in the last ${t.related ? Math.max(days, 30) : days} days`);
    });
    await sleep(200);
  }
  await followedPapers(followed, known);
  feed.seen.topics = [...new Set([...feed.seen.topics, ...topics.map(t => t.key)])];
  rescore();
  feed.topics = [...new Set(topics.filter(t => !t.follow).map(t => t.label))];
  feed.following = [...topics.filter(t => t.follow), ...followed].map(t => t.label);
  // topics removed in Settings: drop their label, and the papers that only they found
  const live = new Set([...topics, ...followed].map(t => t.label));
  for (const p of feed.papers) p.topics = (p.topics || []).filter(t => live.has(t));
  feed.papers = foldPapers(feed.papers.filter(p => p.topics.length && !lowUpload(p)));
  feed.papers = trim(feed.papers, { keepDays: 120, cap: 600, now });
  saveKnown(feed, "papers", known);
  const kept = new Set(feed.papers.map(p => p.id));
  return added.filter(p => kept.has(p.id));
}

// ---- 3a. papers you follow: who started citing them ---------------------------------
let newFollowed = []; // [{ paper, cited }]
async function followedPapers(list, known) {
  const own = feed.author && feed.author.id, had = feed.paperCites || {};
  feed.paperCites = {};
  for (const f of list) {
    if (had[f.id]) feed.paperCites[f.id] = had[f.id];
    await step(`papers citing "${trimTitle(f.label)}"`, async () => {
      const filter = `cites:${f.id},from_publication_date:${isoDay(now - 365 * DAY)},to_publication_date:${today}`, now_ = [];
      for (let page = 1; page <= 5; page++) {
        const r = await oa("/works", { filter, sort: "publication_date:desc", "per-page": 200, page, select: "id" });
        now_.push(...(r.results || []));
        if ((r.results || []).length < 200) break;
        await sleep(150);
      }
      const { ids, fresh } = newCiters(had[f.id], now_), found = [];
      for (let i = 0; i < fresh.length; i += 50) {
        const r = await oa("/works", { filter: `openalex:${fresh.slice(i, i + 50).join("|")}`, "per-page": 50, select: SELECT });
        found.push(...(r.results || []).filter(w => !(w.authorships || []).some(a => own && a.author && shortId(a.author.id) === own)).map(toWork));
      }
      for (const it of found) {
        let p = feed.papers.find(x => samePaper(x, it));
        if (p && (p.follow || []).includes(f.label)) continue; // another version of one already told
        if (!p) { p = { ...it, topics: [], found: now }; p.score = SCORE(p); feed.papers.push(p); known.add(p.id) }
        p.topics = [...new Set([...(p.topics || []), f.label])]; p.follow = [...new Set([...(p.follow || []), f.label])];
        newFollowed.push({ paper: p, cited: { id: f.id, title: f.label } });
      }
      feed.paperCites[f.id] = ids;
      log(`Papers citing "${trimTitle(f.label)}": ${now_.length} in the last year, ${found.length} new${had[f.id] ? "" : " (first time, no alerts)"}`);
    });
    await sleep(200);
  }
}
const trimTitle = s => s.length > 60 ? s.slice(0, 59) + "…" : s;

// ---- 3b. graphical abstracts --------------------------------------------------------
// The picture each publisher page offers for link previews (og:image), for the papers
// closest to your work. Covers and logos repeat across papers of a journal, so a picture
// shared by two papers is dropped. Pages that refuse automated visits just get none.
async function images() {
  const todo = feed.papers.filter(p => p.img === undefined && p.doi && (p.score ?? 100) >= (config.imageMin || 45))
    .sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 40);
  const tally = new Map();
  for (const p of todo) {
    let host = "?";
    try {
      const r = await fetch("https://doi.org/" + p.doi, { redirect: "follow", signal: AbortSignal.timeout(12000),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; Lume/1.0; research alerts)", Accept: "text/html" } });
      host = new URL(r.url).hostname;
      p.img = r.ok ? ogImage((await r.text()).slice(0, 400000), r.url) : "";
      const t = tally.get(host) || [0, 0, 0]; t[0]++; if (!r.ok) t[2]++; else if (p.img) t[1]++; tally.set(host, t);
    } catch { p.img = ""; const t = tally.get(host) || [0, 0, 0]; t[0]++; t[2]++; tally.set(host, t) }
    await sleep(400);
  }
  const uses = new Map();
  for (const p of feed.papers) if (p.img) uses.set(p.img, (uses.get(p.img) || 0) + 1);
  for (const p of feed.papers) if (p.img && uses.get(p.img) > 1) p.img = "";
  log(`Pictures: ${feed.papers.filter(p => p.img).length} papers have one; tried ${todo.length} (${[...tally].map(([h, [n, ok, bad]]) => `${h} ${ok}/${n}${bad ? ` (${bad} refused)` : ""}`).join(", ")})`);
}

// your papers, and the ones you marked "more like this" or "less like this" in the app
async function feedbackDocs() {
  feed.profileDocs ||= {};
  for (const k of ["like", "dislike"]) {
    const ids = [...new Set((config[k] || []).map(String))].filter(x => /^W\d+$/.test(x)).slice(-200);
    const have = new Map((feed.profileDocs[k] || []).map(d => [d.id, d]));
    const missing = ids.filter(id => !have.has(id));
    for (let i = 0; i < missing.length; i += 50) {
      const r = await oa("/works", { filter: `openalex:${missing.slice(i, i + 50).join("|")}`, "per-page": 50, select: "id,title,abstract_inverted_index" });
      for (const w of r.results || []) have.set(shortId(w.id), { id: shortId(w.id), title: (w.title || "").replace(/\s+/g, " "), abs: invAbs(w.abstract_inverted_index).slice(0, 1500) });
    }
    feed.profileDocs[k] = ids.map(id => have.get(id)).filter(Boolean);
  }
}
function rescore() {
  const D = feed.profileDocs || {};
  const mine = (D.mine || []).filter(d => !(config.notMine || []).includes(d.id));
  // without an ORCID, the typed topics stand in for your papers
  const typed = mine.length ? [] : (config.topics || []).map(t => ({ title: t }));
  SCORE = makeScorer({ mine: [...mine, ...typed], like: D.like || [], dislike: D.dislike || [], pool: feed.papers });
  for (const p of feed.papers) p.score = SCORE(p);
}

// ---- 4. conferences and events --------------------------------------------------------
// The conferences chosen for the field: conferences.json plus what their own sites say since.
// feed.sites keeps, by id, the changes read from each site and when it was last read;
// feed.editions keeps the editions found after those in the file.
async function page(url, ms = 15000) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Lume/1.0 (research alerts; GitHub Actions)" }, signal: AbortSignal.timeout(ms) });
    return { status: r.status, text: r.ok ? await r.text() : "", wait: +r.headers.get("retry-after") || 0 };
  } catch { return { status: 0, text: "" } }
}
async function conferences() {
  feed.sites ||= {}; feed.editions ||= [];
  const file = readJSON(path.join(ROOT, "conferences.json"), []).filter(e => e && e.id && e.name);
  feed.editions = feed.editions.filter(e => !file.some(f => f.id === e.id));
  const all = () => [...file, ...feed.editions].map(e => ({ ...e, ...((feed.sites[e.id] || {}).set) }));
  const known = new Set(all().map(e => e.id));
  for (const id of Object.keys(feed.sites)) if (!known.has(id)) delete feed.sites[id];
  const series = e => e.series || e.id.replace(/-?\d{4}$/, "");
  const tally = { read: 0, changed: 0, refused: 0, editions: 0 };
  for (const e of all()) {
    const s = feed.sites[e.id] ||= {};
    // each site once a week is enough; one still without dates, every day
    if (now - (s.at || 0) < (e.start ? 6.5 : 0.8) * DAY || !/^https?:/.test(e.url || "")) continue;
    s.at = now;
    const last = !all().some(x => x !== e && x.id !== e.id && series(x) === series(e) && (x.start || "") > (e.start || ""));
    let html = "";
    if (!e.start || (e.end || e.start) >= today) {
      const p = await page(e.url); html = p.text;
      if (html) {
        tally.read++; s.ok = today;
        const set = refresh(e, html, today);
        if (Object.keys(set).length) { s.set = { ...s.set, ...set }; tally.changed++; log(`  ${e.id}: ${JSON.stringify(set)}`) }
      } else { tally.refused++; log(`  ${e.id}: site not read (${p.status || "no answer"})`); s.at = now - 5.7 * DAY } // again tomorrow
      await sleep(1000);
    }
    // looking for the next edition once a month is enough
    if (!last || !e.start || now - (s.nextAt || 0) < 28 * DAY) continue;
    s.nextAt = now;
    for (const n of nextUrls(e)) {
      if (n.year) await sleep(1500);
      const h = n.year ? (await page(n.url, 8000)).text : html || (await page(n.url)).text;
      const ed = h && nextEdition(e, n, h, today);
      if (ed && !known.has(ed.id)) { feed.editions.push(ed); known.add(ed.id); tally.editions++; log(`  new edition: ${ed.id} ${ed.start} ${ed.url}`); break }
    }
  }
  // editions that are over and have a newer one are no longer needed
  feed.editions = feed.editions.filter(e => (e.end || "9") >= today || !feed.editions.some(x => series(x) === series(e) && x.start > e.start));
  log(`Conference sites: ${tally.read} read, ${tally.changed} changed, ${tally.refused} not read, ${tally.editions} new editions`);
  return curatedEvents(all().map(({ next, series, ...e }) => e), today);
}
async function events() {
  const kws = (config.conferenceKeywords || []).map(s => String(s).trim()).filter(Boolean);
  const seen = new Set(feed.seen.keywords);
  const added = [];
  const fits = e => isEvent(e) && (e.keywords.includes("field") || inField(e, kws));
  // an event already in the list under another number keeps the entry it has
  const fresh = list => uniqueEvents(list).filter(e => !feed.events.some(x => x.id !== e.id && sameEvent(x, e)));
  // the meetings of the field, kept by hand in conferences.json, come first
  const curated = await conferences(), ids = new Set(curated.map(e => e.id));
  feed.events = feed.events.filter(e => e.source === "curated" ? ids.has(e.id) : (["worldwide", "euchems"].includes(e.source) ? inCore(e, kws) : fits(e)) && !curated.some(c => sameEvent(c, e)));
  added.push(...mergeItems(feed.events, curated, { now, baseline: !feed.seen.curated, update: (old, it) => Object.assign(old, it) }));
  feed.seen.curated = true;
  feed.events = uniqueEvents(feed.events);
  log(`Events curated: ${curated.length} upcoming`);
  for (const kw of kws) {
    await step(`events "${kw}"`, async () => {
      // the keyword search and the category of the same name find different events
      const pages = [
        await get(`http://www.wikicfp.com/cfp/servlet/tool.search?q=${encodeURIComponent(kw)}&year=f`, { json: false }),
        await get(`http://www.wikicfp.com/cfp/call?conference=${encodeURIComponent(kw.toLowerCase())}`, { json: false }).catch(() => ""),
      ];
      const byId = new Map();
      for (const html of pages) for (const e of parseWikiCfp(html, kw)) byId.set(e.id, e);
      // only events that have not happened yet; undated ones only if their deadline is still ahead
      const all = [...byId.values()].filter(e => e.start ? (e.end || e.start) >= today : e.deadline >= today);
      // WikiCFP answers with events that have only one of the words, and with journal calls
      const list = fresh(all.filter(fits));
      added.push(...mergeItems(feed.events, list, {
        now, baseline: !seen.has(kw.toLowerCase()),
        update: (old, it) => { Object.assign(old, { ...it, keywords: [...new Set([...(old.keywords || []), kw])], found: old.found, baseline: old.baseline }) },
      }));
      log(`Events "${kw}": ${list.length} of ${all.length} upcoming are in the field`);
    });
    await sleep(1500); // be gentle with WikiCFP
  }
  // ConfIDent (TIB): curated, small but reliable; by academic field and by keyword in the title
  await step("events ConfIDent", async () => {
    const fields = (config.eventFields && config.eventFields.length ? config.eventFields : ["Chemistry", "Biochemistry", "Biophysics", "Biotechnology", "Molecular Biology", "Structural Biology", "Physical Chemistry", "Theoretical Chemistry", "Computational Chemistry", "Polymer Science", "Materials Science"]);
    const ask = async (cond, kw) => {
      const q = `[[Category:Event]][[Start_Date::>${today}]]${cond}|?Title|?Acronym|?Start_Date|?End_Date|?City|?Country|?Official_Website|?Submission_Deadline|?Paper_Deadline|limit=100`;
      return parseConfident(await get(`https://www.confident-conference.org/api.php?action=ask&format=json&query=${encodeURIComponent(q)}`), kw);
    };
    const byId = new Map();
    for (const e of await ask(`[[Academic_Field::${fields.map(f => "Academic Field:" + f).join("||")}]]`, "field")) byId.set(e.id, e);
    for (const kw of kws) { for (const e of await ask(`[[Title_Search::~*${kw.toLowerCase().replace(/[\[\]|*]/g, "")}*]]`, kw)) byId.set(e.id, e); await sleep(300) }
    const list = fresh([...byId.values()].filter(fits));
    added.push(...mergeItems(feed.events, list, { now, baseline: !feed.seen.confident, update: (old, it) => Object.assign(old, { ...it, found: old.found, baseline: old.baseline }) }));
    feed.seen.confident = true;
    log(`Events ConfIDent: ${list.length} upcoming`);
  });
  // EuChemS: the calendar of the European chemical societies
  await step("events EuChemS", async () => {
    const all = parseIcs(await get("https://www.euchems.eu/events/?ical=1", { json: false })).filter(e => e.end >= today);
    const list = fresh(all.filter(e => isEvent({ ...e, acronym: "" }) && inCore(e, kws)).map(({ uid, ...e }) => ({ id: "eu-" + uid.split("@")[0], acronym: e.name.slice(0, 80), deadline: "", source: "euchems", keywords: [], ...e })));
    added.push(...mergeItems(feed.events, list, { now, baseline: !feed.seen.euchems, update: (old, it) => Object.assign(old, it) }));
    feed.seen.euchems = true;
    log(`Events EuChemS: ${list.length} of ${all.length} upcoming are in the field`);
  });
  // World Wide (world-wide.org): conferences by field. It limits how fast it is read, so this
  // goes slowly, stops when told to, and opens only the pages of conferences not yet known.
  // Once a day: "Check for news now" does not wait for it.
  if (now - (feed.worldAt || 0) > 20 * 36e5) await step("events World Wide", async () => {
    feed.worldAt = now;
    const seenW = new Map(); let stop = false, waits = 0;
    const read = async url => {
      let p = await page(url);
      if (p.status === 429 && p.wait <= 90 && waits++ < 2) { await sleep((p.wait || 60) * 1000 + 1000); p = await page(url) }
      if (p.status === 429) stop = true;
      await sleep(5000); return p;
    };
    for (const f of config.worldFields || ["computational-chemistry", "biochemistry", "structural-biology", "molecular-biophysics"]) {
      if (stop) break;
      const p = await read(`https://world-wide.org/${f}/conferences`);
      for (const x of worldList(p.text)) seenW.set(x.url, x);
    }
    const want = [...seenW.values()].filter(x => inCore(x, kws)), list = [];
    for (const x of want) {
      const old = feed.events.find(e => e.id === "ww-" + x.url.split("/").pop());
      if (!old && feed.events.some(e => sameName(e, x))) continue;   // already here from another source
      if (stop || (old && now - (old.checked || 0) < 6.5 * DAY)) continue;
      const p = await read(x.url);
      const e = p.text && worldEvent(p.text, x.url, today);
      if (e && e.end >= today) list.push({ ...e, checked: now });
    }
    const L = fresh(list);
    added.push(...mergeItems(feed.events, L, { now, baseline: !feed.seen.worldwide, update: (old, it) => Object.assign(old, it) }));
    if (seenW.size) feed.seen.worldwide = true;
    for (const e of L) log(`  ${e.start} ${e.name}`);
    log(`Events World Wide: ${want.length} of ${seenW.size} are in the field, ${L.length} new or updated${stop ? " (asked to slow down)" : ""}`);
  });
  feed.seen.keywords = [...new Set([...feed.seen.keywords, ...kws.map(k => k.toLowerCase())])];
  // keep events until a week after they end
  feed.events = feed.events.filter(e => (e.end || e.start || e.deadline || today) >= isoDay(now - 7 * DAY));
  feed.events.sort((a, b) => (a.start || "9999").localeCompare(b.start || "9999"));
  return added;
}

// ---- 5. preprints that became journal papers -----------------------------------------
async function preprints() {
  const ids = [...new Set([...feed.watch.filter(w => !w.done).map(w => w.id), ...(config.watch || []).map(String)])].filter(x => /^W\d+$/.test(x));
  for (const id of config.watch || []) if (!feed.watch.some(w => w.id === id)) feed.watch.push({ id, title: "", since: today });
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await oa("/works", { filter: `openalex:${ids.slice(i, i + 50).join("|")}`, "per-page": 50, select: "id,title,type,publication_date,primary_location,locations,doi" });
    for (const w of r.results || []) {
      const entry = feed.watch.find(x => x.id === shortId(w.id)); if (!entry || entry.done) continue;
      entry.title ||= (w.title || "").replace(/\s+/g, " ");
      let journal = (w.locations || []).map(l => l.source).find(s => s && s.type === "journal");
      let doi = "";
      if (!journal) {
        // sometimes the journal version is a separate record: look for the same title
        const q = normTitle(w.title).split(" ").slice(0, 12).join(" ");
        if (q.length > 20) {
          const m = await oa("/works", { filter: `title.search:${q},type:article|review,from_publication_date:${(w.publication_date || today).slice(0, 10)}`, "per-page": 5, select: "id,title,doi,primary_location" });
          const hit = (m.results || []).find(x => normTitle(x.title) === normTitle(w.title) && x.primary_location && x.primary_location.source && x.primary_location.source.type === "journal");
          if (hit) { journal = hit.primary_location.source; doi = (hit.doi || "").replace(/^https?:\/\/doi\.org\//, "") }
        }
      }
      if (journal) { Object.assign(entry, { done: today, venue: journal.display_name, doi: doi || (w.doi || "").replace(/^https?:\/\/doi\.org\//, "") }); out.push(entry) }
      await sleep(150);
    }
  }
  feed.watch = feed.watch.filter(w => !w.done || w.done >= isoDay(now - 120 * DAY));
  log(`Preprints watched: ${ids.length}, newly published: ${out.length}`);
  return out;
}

// The private repository makes its keys once, so there is nothing to set up by hand. The private
// halves stay in data/keys.json: whoever can read them can already read everything else there.
const KEYFILE = path.join(ROOT, "data", "keys.json");
let KEYS = null;
if (PRIVATE) {
  KEYS = readJSON(KEYFILE, null);
  if (!KEYS) {
    if (fs.existsSync(KEYFILE)) throw new Error("data/keys.json is damaged");
    const v = webpush.generateVAPIDKeys(), k = await makePushKeys();
    KEYS = { vapidPrivateKey: v.privateKey, subscriptionsPrivateKey: k.privateKey, public: { vapidPublicKey: v.publicKey, subscriptionsPublicKey: k.publicKey } };
    if (!DRY) { fs.mkdirSync(path.dirname(KEYFILE), { recursive: true }); fs.writeFileSync(KEYFILE, JSON.stringify(KEYS) + "\n") }
    log("Push keys created");
  }
  feed.push = KEYS.public;
}

// ---- 6. push -----------------------------------------------------------------------
async function push(msgs) {
  const pub = (feed.push || config.push || {}).vapidPublicKey;
  const priv = KEYS ? KEYS.vapidPrivateKey : process.env.VAPID_PRIVATE_KEY;
  const subKey = KEYS ? JSON.stringify(KEYS.subscriptionsPrivateKey) : process.env.SUBSCRIPTIONS_PRIVATE_KEY;
  if (!msgs.length) { log("Nothing new to notify"); return }
  if (!pub || !priv || !subKey) { log("Push keys are not set up, skipping notifications"); return }
  webpush.setVapidDetails((config.push && config.push.subject) || "https://github.com/", pub, priv);
  const jwk = JSON.parse(subKey);
  const files = fs.existsSync(DEVICES) ? fs.readdirSync(DEVICES).filter(f => f.endsWith(".json")) : [];
  if (!files.length) { log("No devices registered for notifications"); return }
  for (const f of files) {
    let sub;
    try { sub = await decryptSubscription(readJSON(path.join(DEVICES, f)), jwk) }
    catch (e) { errors.push(`device ${f}: could not decrypt (${e.message})`); unsent.push(...msgs.map(m => m.title)); continue }
    for (const m of msgs) {
      if (DRY) { log(`[dry run] would send to ${f}: ${m.title}`); continue }
      try { await webpush.sendNotification(sub, JSON.stringify(m), { TTL: 86400, urgency: "normal", topic: pushTopic(m.tag) }) ; log(`Sent "${m.title}" to ${f}`) }
      catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { log(`Device ${f} is no longer subscribed, removing it`); fs.rmSync(path.join(DEVICES, f)); break }
        unsent.push(m.title);
        errors.push(`push to ${f}: ${e.statusCode || ""} ${e.body || e.message}`);
        log(`! "${m.title}" was not sent to ${f}: ${e.statusCode || ""} ${e.body || e.message}`);
      }
    }
  }
}

// ---- run --------------------------------------------------------------------------
const prof = await step("profile", profile);
const newCites = (await step("citations", citations)) || [];
const newPapers = (await step("papers", papers)) || [];
await step("pictures", images);
const newEvents = (await step("events", events)) || [];
const newPublished = (await step("preprints", preprints)) || [];
const lang = config.lang || "en";
const mode = (config.notify && config.notify.mode) || "daily";
const minScore = (config.notify && config.notify.minScore) || 0;
// those that cite a paper you follow have their own alert, unless they also cite you
const told = new Set([...newFollowed.map(x => x.paper.id), ...newCites.map(c => c.id)]);
newFollowed = newFollowed.filter((x, i, L) => !newCites.some(c => c.id === x.paper.id) && L.findIndex(y => y.paper === x.paper) === i);
const alertPapers = newPapers.filter(p => !told.has(p.id)).filter(p => p.follow || p.score == null || p.score >= minScore);
let msgs = [];
if (mode === "weekly") {
  // collect everything and send one summary on the chosen day; citations can still come at once
  const P = feed.pending, keep = x => ({ id: x.id, title: x.title || x.acronym, venue: x.venue || x.where || "" });
  const citeNow = !config.notify || config.notify.citationsNow !== false;
  P.papers = [...(P.papers || []), ...newFollowed.map(x => keep(x.paper)), ...alertPapers.map(keep)].slice(-300);
  P.events = [...(P.events || []), ...newEvents.map(keep)].slice(-100);
  P.published = [...(P.published || []), ...newPublished.map(keep)];
  if (citeNow) msgs.push(...notifications({ papers: [], citations: newCites, events: [], citeBumps: 0, lang }));
  else P.citations = [...(P.citations || []), ...newCites.map(keep)];
  const day = (config.notify && config.notify.day != null) ? +config.notify.day : 1;
  const lisbon = new Date(new Date(now).toLocaleString("en-US", { timeZone: "Europe/Lisbon" }));
  if (lisbon.getDay() === day && feed.lastDigest !== today) {
    const d = digest(P, lang);
    if (d) msgs.push(d);
    feed.pending = {}; feed.lastDigest = today;
  }
} else {
  msgs = notifications({ papers: alertPapers, citations: newCites, events: newEvents, citeBumps: newCites.length ? 0 : (prof && prof.bumps) || 0, lang });
  const pub = publishedNote(newPublished, lang); if (pub) msgs.unshift(pub);
  const fol = followedNote(newFollowed, lang); if (fol) msgs.push(fol);
}

// who cites you most, retractions, the month in review, citation sentences, calendar
msgs.push(...((await step("extras", () => extras({ feed, config, now, oa, sleep, log, step, DATA: path.dirname(FEED), ROOT, DRY, works: WORKS }))) || []));

const tokenNote = tokenAlert(config, feed, now, lang); if (tokenNote) msgs.push(tokenNote);

feed.updated = new Date(now).toISOString();
feed.runs.push({ at: feed.updated, papers: newPapers.length, citations: newCites.length, events: newEvents.length, published: newPublished.length, errors, unsent });
feed.runs = feed.runs.slice(-30);
const saveFeed = () => { if (!DRY) { fs.mkdirSync(path.dirname(FEED), { recursive: true }); fs.writeFileSync(FEED, JSON.stringify(feed) + "\n") } };
saveFeed();
await step("push", () => push(msgs));
saveFeed(); // again, with the alerts that failed
log(`Done: ${newPapers.length} papers, ${newCites.length} citations, ${newEvents.length} events, ${newPublished.length} published, ${errors.length} errors`);
if (errors.length && !feed.papers.length && !feed.citations.length && !feed.events.length) process.exit(1);
