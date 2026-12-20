// Daily job: reads config.json, looks for new papers, new citations of your papers and
// upcoming conferences, writes data/feed.json and sends Web Push notifications.
//
//   OPENALEX_API_KEY            optional free key from openalex.org (more daily budget)
//   VAPID_PRIVATE_KEY           private half of config.push.vapidPublicKey
//   SUBSCRIPTIONS_PRIVATE_KEY   JWK that opens data/devices/*.json
//   DRY_RUN=1                   do everything except write files and send pushes
import fs from "node:fs";
import path from "node:path";
import webpush from "web-push";
import {
  DAY, isoDay, cleanQ, normOrcid, toWork, shortId, parseWikiCfp, mergeItems, trim, hIndex,
  notifications, decryptSubscription, knownSet, saveKnown,
} from "./lib.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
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
const SELECT = "id,doi,title,publication_date,primary_location,type,authorships,cited_by_count,abstract_inverted_index,open_access";

const errors = [];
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
  const prev = new Map(feed.myWorks.map(w => [w.id, w.cites]));
  // plain page numbers: cursor paging needs an API key, and 5 x 200 works is plenty
  let works = [];
  for (let page = 1; page <= 5; page++) {
    const r = await oa("/works", { filter: `author.id:${feed.author.id}`, sort: "cited_by_count:desc", "per-page": 200, page, select: "id,doi,title,publication_year,cited_by_count,primary_location,type" });
    works = works.concat(r.results || []);
    if ((r.results || []).length < 200) break;
  }
  feed.myWorks = works.map(w => ({
    id: shortId(w.id), title: (w.title || "Untitled").replace(/\s+/g, " "),
    doi: (w.doi || "").replace(/^https?:\/\/doi\.org\//, ""), year: w.publication_year,
    venue: (w.primary_location && w.primary_location.source && w.primary_location.source.display_name) || "",
    cites: w.cited_by_count || 0, prev: prev.has(shortId(w.id)) ? prev.get(shortId(w.id)) : null,
  }));
  if (!feed.author.h) feed.author.h = hIndex(feed.myWorks.map(w => w.cites));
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
  const mine = new Set(feed.myWorks.map(w => w.id));
  const titleOf = new Map(feed.myWorks.map(w => [w.id, w.title]));
  const since = isoDay(now - 365 * DAY);
  const ids = feed.myWorks.filter(w => w.cites > 0).map(w => w.id);
  const found = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await oa("/works", {
      filter: `cites:${ids.slice(i, i + 50).join("|")},from_publication_date:${since},to_publication_date:${today}`,
      sort: "publication_date:desc", "per-page": 100, select: SELECT + ",referenced_works",
    });
    for (const w of r.results || []) {
      const it = toWork(w);
      delete it.abs;
      it.cited = (w.referenced_works || []).map(shortId).filter(x => mine.has(x)).map(x => ({ id: x, title: titleOf.get(x) }));
      it.self = (w.authorships || []).some(a => a.author && shortId(a.author.id) === feed.author.id);
      found.push(it);
    }
    await sleep(200);
  }
  const baseline = !feed.seen.citations;
  const known = knownSet(feed, "citations");
  const added = mergeItems(feed.citations, found, {
    now, baseline, known,
    update: (old, it) => { old.cites = it.cites; old.cited = it.cited.length ? it.cited : old.cited },
  });
  feed.seen.citations = true;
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
  const topics = topicList();
  const seen = new Set(feed.seen.topics);
  const added = [], known = knownSet(feed, "papers");
  for (const t of topics) {
    await step(`papers "${t.label}"`, async () => {
      const r = await oa("/works", { filter: `${t.filter},from_publication_date:${since},to_publication_date:${today},type:${types}`, sort: "publication_date:desc", "per-page": per, select: SELECT });
      const hits = (r.results || [])
        .filter(w => !own || !(w.authorships || []).some(a => a.author && shortId(a.author.id) === own))
        .map(w => ({ ...toWork(w), topics: [t.label] }));
      added.push(...mergeItems(feed.papers, hits, {
        now, baseline: !seen.has(t.key), known,
        update: (old, it) => { old.cites = it.cites; if (!old.topics.includes(t.label)) old.topics.push(t.label) },
      }));
      log(`Papers "${t.label}": ${hits.length} in the last ${days} days`);
    });
    await sleep(200);
  }
  feed.seen.topics = [...new Set([...feed.seen.topics, ...topics.map(t => t.key)])];
  feed.topics = topics.map(t => t.label);
  feed.papers = trim(feed.papers, { keepDays: 120, cap: 600, now });
  saveKnown(feed, "papers", known);
  return added;
}

// ---- 4. conferences and events --------------------------------------------------------
async function events() {
  const kws = (config.conferenceKeywords || []).map(s => String(s).trim()).filter(Boolean);
  const seen = new Set(feed.seen.keywords);
  const added = [];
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
      // WikiCFP also lists journal calls for papers, which are not events
      const list = [...byId.values()]
        .filter(e => !/\b(journal|special issue|book chapter|call for chapters)\b/i.test(e.name + " " + e.acronym))
        .filter(e => e.start ? (e.end || e.start) >= today : e.deadline >= today);
      added.push(...mergeItems(feed.events, list, {
        now, baseline: !seen.has(kw.toLowerCase()),
        update: (old, it) => { Object.assign(old, { ...it, keywords: [...new Set([...(old.keywords || []), kw])], found: old.found, baseline: old.baseline }) },
      }));
      log(`Events "${kw}": ${list.length} upcoming`);
    });
    await sleep(1500); // be gentle with WikiCFP
  }
  feed.seen.keywords = [...new Set([...feed.seen.keywords, ...kws.map(k => k.toLowerCase())])];
  // keep events until a week after they end
  feed.events = feed.events.filter(e => (e.end || e.start || e.deadline || today) >= isoDay(now - 7 * DAY));
  feed.events.sort((a, b) => (a.start || "9999").localeCompare(b.start || "9999"));
  return added;
}

// ---- 5. push -----------------------------------------------------------------------
async function push(msgs) {
  const pub = config.push && config.push.vapidPublicKey;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subKey = process.env.SUBSCRIPTIONS_PRIVATE_KEY;
  if (!msgs.length) { log("Nothing new to notify"); return }
  if (!pub || !priv || !subKey) { log("Push keys are not set up, skipping notifications"); return }
  webpush.setVapidDetails(config.push.subject || "https://github.com/", pub, priv);
  const jwk = JSON.parse(subKey);
  const files = fs.existsSync(DEVICES) ? fs.readdirSync(DEVICES).filter(f => f.endsWith(".json")) : [];
  if (!files.length) { log("No devices registered for notifications"); return }
  for (const f of files) {
    let sub;
    try { sub = await decryptSubscription(readJSON(path.join(DEVICES, f)), jwk) }
    catch (e) { errors.push(`device ${f}: could not decrypt (${e.message})`); continue }
    for (const m of msgs) {
      if (DRY) { log(`[dry run] would send to ${f}: ${m.title}`); continue }
      try { await webpush.sendNotification(sub, JSON.stringify(m), { TTL: 86400, urgency: "normal", topic: m.tag }) ; log(`Sent "${m.title}" to ${f}`) }
      catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { log(`Device ${f} is no longer subscribed, removing it`); fs.rmSync(path.join(DEVICES, f)); break }
        errors.push(`push to ${f}: ${e.statusCode || ""} ${e.body || e.message}`);
      }
    }
  }
}

// ---- run --------------------------------------------------------------------------
const prof = await step("profile", profile);
const newCites = (await step("citations", citations)) || [];
const newPapers = (await step("papers", papers)) || [];
const newEvents = (await step("events", events)) || [];
const msgs = notifications({ papers: newPapers, citations: newCites, events: newEvents, citeBumps: newCites.length ? 0 : (prof && prof.bumps) || 0, lang: config.lang || "en" });

feed.updated = new Date(now).toISOString();
feed.runs.push({ at: feed.updated, papers: newPapers.length, citations: newCites.length, events: newEvents.length, errors });
feed.runs = feed.runs.slice(-30);
if (!DRY) { fs.mkdirSync(path.dirname(FEED), { recursive: true }); fs.writeFileSync(FEED, JSON.stringify(feed) + "\n") }
await step("push", () => push(msgs));
log(`Done: ${newPapers.length} papers, ${newCites.length} citations, ${newEvents.length} events, ${errors.length} errors`);
if (errors.length && !feed.papers.length && !feed.citations.length && !feed.events.length) process.exit(1);
