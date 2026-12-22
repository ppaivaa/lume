// The daily job's extra steps: who cites you most, retractions, the month in review,
// citation sentences and the calendar feed. Called by update.mjs after the main search.
import fs from "node:fs";
import path from "node:path";
import { DAY, isoDay, shortId, normTitle } from "./lib.mjs";
import { groups } from "./versions.mjs";
import { rankCiters, mergeRetractions, retractionNote, noticeOf, monthReview, monthNote, prevMonth, tidy, jatsContexts, icsFeed } from "./extras.mjs";

// ctx: {feed, config, now, oa, sleep, log, step, DATA, ROOT, DRY, works}
//   works: your papers as OpenAlex returned them, with referenced_works and authorships
export async function extras(ctx) {
  const { feed, config, now, oa, sleep, log, step, DATA, ROOT, DRY, works } = ctx;
  const today = isoDay(now), lang = config.lang || "en", msgs = [];
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return d } };
  const write = (name, text) => { if (DRY) { log(`[dry run] ${name}: ${text.length} bytes`); return } const f = path.join(DATA, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) };
  let citing = new Map(); // every paper that cites yours, as OpenAlex returned it
  const notMine = new Set((config.notMine || []).map(String));
  const own = (works || []).filter(w => !notMine.has(shortId(w.id)));
  const shown = new Map((feed.myWorks || []).flatMap(w => [w.id, ...(w.alt || [])].map(id => [id, w.id]))); // any version of a paper -> the one shown
  const ownDoi = w => String(w.doi || "").replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();

  // ---- who cites you most ----
  if (own.length && feed.author) await step("citers", async () => {
    const ids = own.filter(w => w.cited_by_count > 0).map(w => shortId(w.id)), all = new Map();
    for (let i = 0; i < ids.length; i += 50) for (let page = 1; page <= 10; page++) {
      const r = await oa("/works", { filter: `cites:${ids.slice(i, i + 50).join("|")}`, sort: "publication_date:desc", "per-page": 200, page, select: "id,doi,title,type,publication_date,primary_location,authorships,referenced_works" });
      for (const w of r.results || []) all.set(shortId(w.id), w);
      await sleep(200);
      if ((r.results || []).length < 200) break;
    }
    citing = all;
    const coauthors = new Set(), home = new Set();
    for (const w of own) for (const a of w.authorships || []) if (a.author && a.author.id) {
      const id = shortId(a.author.id);
      if (id !== feed.author.id) coauthors.add(id); else for (const i of a.institutions || []) if (i.id) home.add(shortId(i.id));
    }
    // a preprint and its article count once
    const once = groups([...all.values()].map(w => ({ id: shortId(w.id), title: w.title, type: w.type, date: w.publication_date, w }))).map(g => g.length === 1 ? g[0].w
      : { ...g[0].w, referenced_works: [...new Set(g.flatMap(x => x.w.referenced_works || []))], authorships: g[0].w.authorships });
    const res = rankCiters(once, { me: feed.author.id, mine: new Set(own.map(w => shortId(w.id))), coauthors, home });
    write("citers.json", JSON.stringify({ at: today, ...res }) + "\n");
    log(`Citers: ${res.total} citing papers (${res.self} self), ${res.people.length} people and ${res.groups.length} groups cite you more than once`);
  });

  // ---- retractions: your papers, what they cite, and what you saved ----
  if (own.length) await step("retractions", async () => {
    const kinds = new Map(), by = new Map();
    const mark = (id, k) => { if (!/^W\d+$/.test(id)) return; const a = kinds.get(id) || []; if (!a.includes(k)) a.push(k); kinds.set(id, a) };
    for (const w of own) {
      const me = shortId(w.id); mark(me, "mine");
      for (const r of (w.referenced_works || []).map(shortId)) { mark(r, "cited"); by.set(r, [...new Set([...(by.get(r) || []), shown.get(me) || me])]) }
    }
    // only the ids of the saved papers are read, never the notes
    for (const x of read(path.join(ROOT, "library.json"), {}).items || []) if (x && x.id) mark(String(x.id), "saved");
    const ids = [...kinds.keys()], found = [];
    for (let i = 0; i < ids.length; i += 100) {
      const r = await oa("/works", { filter: `openalex:${ids.slice(i, i + 100).join("|")},is_retracted:true`, "per-page": 100, select: "id,doi,title,publication_date,primary_location" });
      for (const w of r.results || []) found.push({ id: shortId(w.id), title: (w.title || "Untitled").replace(/\s+/g, " "), doi: ownDoi(w), date: w.publication_date || "", venue: ((w.primary_location || {}).source || {}).display_name || "" });
      await sleep(150);
    }
    const { list, added } = mergeRetractions(feed.retractions, found, { kinds, by, now, baseline: !feed.retractions });
    // the notice itself, from Crossref
    for (const r of list) if (r.doi && !r.notice) {
      try { const j = await grab(`https://api.crossref.org/works/${encodeURIComponent(r.doi)}`); const n = noticeOf(j && j.message); if (n) r.notice = n } catch (e) { log(`  no notice for ${r.doi}: ${e.message}`) }
      await sleep(300);
    }
    feed.retractions = list;
    const note = retractionNote(added, lang); if (note) msgs.push(note);
    log(`Retractions: ${ids.length} papers checked, ${list.length} retracted, ${added.length} new`);
  });

  // ---- the month in review ----
  await step("month", async () => {
    const cur = today.slice(0, 7), prev = prevMonth(cur), opt = { notMine: [...notMine], minScore: 50 };
    const file = m => `months/${m}.json`, save = m => { const r = monthReview(feed, m, opt); write(file(m), JSON.stringify(r) + "\n"); return r };
    save(cur);
    // last month is final once written on its last day; on the very first run it is still missing
    let p = read(path.join(DATA, file(prev)), null);
    if (!p) p = save(prev);
    feed.months = [...new Set([...(feed.months || []), prev, cur])].sort();
    if (feed.monthNote && feed.monthNote < prev) { const n = monthNote(p, lang); if (n) msgs.push(n) }
    feed.monthNote = prev;
    log(`Months: ${feed.months.length}`);
  });

  // ---- calendar feed ----
  await step("calendar", async () => write("lume.ics", icsFeed(feed.events || [], { lang })));
  // ---- why they cite you ----
  // slow sources: a search asked for in the app should still take a minute or two, so this
  // runs only in the daily search (and the first time)
  const manual = process.env.GITHUB_ACTIONS && process.env.GITHUB_EVENT_NAME !== "schedule" && process.env.FULL !== "true" && fs.existsSync(path.join(DATA, "contexts.json"));
  if (own.length && !manual) await step("contexts", () => contexts());
  async function contexts() {
    const C = read(path.join(DATA, "contexts.json"), {});
    C.by ||= {}; C.asked ||= {}; C.tried ||= {};
    const put = (wid, item) => {
      const L = C.by[wid] ||= [], k = x => x.doi || normTitle(x.title);
      const i = L.findIndex(x => k(x) === k(item)); if (i >= 0) { if (L[i].src === "s2" || item.src === "epmc") L[i] = item } else L.push(item);
    };
    // open-access papers: read the text in Europe PMC, newest citations first, within a time limit
    const byId = new Map(own.map(w => [shortId(w.id), w]));
    const has = (wid, doi) => (C.by[wid] || []).some(x => x.doi === doi);
    const todo = [...citing.values()].filter(w => w.doi && !(w.authorships || []).some(a => a.author && shortId(a.author.id) === feed.author.id))
      .map(w => ({ doi: ownDoi(w), title: (w.title || "").replace(/\s+/g, " "), date: w.publication_date || "", cited: (w.referenced_works || []).map(shortId).filter(id => byId.has(id)) }))
      .filter(c => (!C.tried[c.doi] || C.tried[c.doi] < isoDay(now - 30 * DAY)) && c.cited.some(id => !has(id, c.doi)))
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
    let open = 0, sent = 0, seen = 0;
    const stop = Date.now() + 150e3;
    for (let i = 0; i < todo.length && Date.now() < stop; i += 20) {
      const part = todo.slice(i, i + 20), free = new Map();
      try {
        const q = part.map(c => `DOI:"${c.doi.replace(/"/g, "")}"`).join(" OR ");
        const j = await grab(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&resultType=lite&format=json&pageSize=100`);
        for (const r of (j.resultList || {}).result || []) if (r.doi && r.isOpenAccess === "Y" && r.pmcid) free.set(r.doi.toLowerCase(), r.pmcid);
      } catch (e) { log(`  Europe PMC search: ${e.message}`); continue }
      // Europe PMC takes 5 to 60 seconds per text, so four are read at a time
      const queue = [...part];
      await Promise.all([1, 2, 3, 4].map(async () => { for (let c; Date.now() < stop && (c = queue.shift());) {
        const pmc = free.get(c.doi);
        if (pmc) try {
          const xml = await grab(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmc}/fullTextXML`, { json: false, tries: 1, limit: 70000 });
          open++;
          for (const id of c.cited) {
            if (has(id, c.doi)) continue;
            const w = byId.get(id), s = jatsContexts(xml, { doi: ownDoi(w), title: w.title });
            if (s.length) { put(id, { doi: c.doi, title: c.title, s, src: "epmc" }); sent++ }
          }
          await sleep(300);
        } catch (e) { log(`  Europe PMC, ${c.doi}: ${e.message}`); if (e.status !== 404) { C.tried[c.doi] = isoDay(now - 27 * DAY); continue } } // again in a few days
        C.tried[c.doi] = today; seen++;
      } }));
    }
    // Semantic Scholar has the sentences for many papers; ask again when a paper gets a
    // new citation, and every three weeks for sentences that arrive later. Without a key it often
    // refuses, so it gets a few minutes a day and carries on the next day
    const due = own.filter(w => w.doi && w.cited_by_count > 0).filter(w => { const a = C.asked[shortId(w.id)]; return !a || a.n !== w.cited_by_count || a.at < isoDay(now - 21 * DAY) }).sort((a, b) => (C.asked[shortId(a.id)] ? 1 : 0) - (C.asked[shortId(b.id)] ? 1 : 0));
    // with a key about half of the requests still get a 429 at first, and the next one usually works
    const KEY = process.env.SEMANTIC_SCHOLAR_KEY || "", until = Date.now() + (KEY ? 240e3 : 120e3);
    let asked = 0, got = 0, pause = 1500;
    for (const w of due) {
      if (Date.now() > until) break;
      try {
        const j = await grab(`https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(ownDoi(w))}/citations?fields=contexts,title,externalIds&limit=500`, { tries: KEY ? 4 : 3, wait: KEY ? 2000 : 4000, headers: KEY ? { "x-api-key": KEY } : {} });
        for (const c of j.data || []) {
          const s = tidy(c.contexts), p = c.citingPaper || {}; if (!s.length) continue;
          put(shortId(w.id), { doi: String((p.externalIds || {}).DOI || "").toLowerCase(), title: p.title || "", s, src: "s2" }); got++;
        }
        C.asked[shortId(w.id)] = { n: w.cited_by_count, at: today };
        asked++; pause = 1500;
      } catch (e) {
        if (e.status === 404) C.asked[shortId(w.id)] = { n: w.cited_by_count, at: today };
        else if (e.status === 429) pause = Math.min(pause * 2, KEY ? 8000 : 60000); // still refusing: slow down
        else log(`  Semantic Scholar, ${ownDoi(w)}: ${e.message}`);
      }
      await sleep(pause);
    }
    for (const k of Object.keys(C.tried)) if (C.tried[k] < isoDay(now - 400 * DAY)) delete C.tried[k];
    for (const k of Object.keys(C.by)) if (notMine.has(k)) delete C.by[k];
    write("contexts.json", JSON.stringify(C) + "\n");
    log(`Sentences: Semantic Scholar ${KEY ? "(with key) " : ""}${got} from ${asked} of your papers (${due.length} due); Europe PMC ${sent} from ${open} open papers (${seen} of ${todo.length} looked up); ${Object.values(C.by).flat().length} kept`);
  }

  return msgs;

  async function grab(url, { json = true, tries = 3, wait = 1500, limit = 30000, headers = {} } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(url, { headers: { "User-Agent": "Lume/1.0 (research alerts; GitHub Actions)", ...headers }, signal: AbortSignal.timeout(limit) });
        if (r.ok) return json ? await r.json() : await r.text();
        last = Object.assign(new Error("HTTP " + r.status), { status: r.status });
        if (r.status !== 429 && r.status < 500) break;
      } catch (e) { last = e }
      if (i < tries - 1) await sleep(wait * 2 ** i); // exponential backoff
    }
    throw last;
  }
}
