import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto as crypto } from "node:crypto";
import { parseWikiCfp, parseCfpDate, mergeItems, notifications, encryptSubscription, decryptSubscription, normOrcid, invAbs, hIndex, makePushKeys, pushTopic } from "./lib.mjs";

const CFP = `<table><tr bgcolor="#f6f6f6">
<td rowspan="2" align="left"><a href="/cfp/servlet/event.showcfp?eventid=187654&amp;copyownerid=12345">WATOC 2027</a></td>
<td align="left" colspan="3">World Association of Theoretical &amp; Computational Chemists Congress</td>
</tr>
<tr bgcolor="#f6f6f6">
<td align="left">Jul 4, 2027 - Jul 9, 2027</td>
<td align="left">Lisbon, Portugal</td>
<td align="left">Feb 15, 2027 (Jan 31, 2027)</td>
</tr>
<tr bgcolor="#e6e6e6">
<td rowspan="2" align="left"><a href="/cfp/servlet/event.showcfp?eventid=190001&copyownerid=1">CompChem-W 2027</a></td>
<td align="left" colspan="3">Workshop on Computational Chemistry</td>
</tr>
<tr bgcolor="#e6e6e6">
<td align="left">N/A</td>
<td align="left">N/A</td>
<td align="left">Mar 1, 2027</td>
</tr></table>`;

test("parses WikiCFP search results", () => {
  const ev = parseWikiCfp(CFP, "computational chemistry");
  assert.equal(ev.length, 2);
  assert.deepEqual(ev[0], { id: "cfp187654", acronym: "WATOC 2027", name: "World Association of Theoretical & Computational Chemists Congress",
    when: "Jul 4, 2027 - Jul 9, 2027", start: "2027-07-04", end: "2027-07-09", where: "Lisbon, Portugal", deadline: "2027-02-15",
    url: "http://www.wikicfp.com/cfp/servlet/event.showcfp?eventid=187654", source: "wikicfp", keywords: ["computational chemistry"] });
  assert.equal(ev[1].start, ""); assert.equal(ev[1].where, ""); assert.equal(ev[1].deadline, "2027-03-01");
  assert.equal(parseCfpDate("Sept 3, 2027"), "2027-09-03");
});

test("first run is a baseline, later runs report new items", () => {
  const list = [];
  assert.equal(mergeItems(list, [{ id: "a" }], { now: 1, baseline: true }).length, 0);
  const added = mergeItems(list, [{ id: "a" }, { id: "b" }], { now: 2, baseline: false });
  assert.deepEqual(added.map(x => x.id), ["b"]);
  assert.equal(list.length, 2); assert.equal(list[0].baseline, true);
});

test("notification texts", () => {
  const m = notifications({ papers: [{ title: "P1" }, { title: "P2" }], citations: [{ title: "C", venue: "JCTC" }], events: [], citeBumps: 0 });
  assert.equal(m[0].title, "New citation of your work");
  assert.equal(m[1].title, "2 new papers in your topics");
  assert.equal(notifications({ papers: [], citations: [], events: [], citeBumps: 3, lang: "pt" })[0].title, "3 novas citações");
});

test("subscription encryption round trip", async () => {
  const kp = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["wrapKey", "unwrapKey"]);
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey), priv = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "x".repeat(87), auth: "y".repeat(22) } };
  assert.deepEqual(await decryptSubscription(await encryptSubscription(sub, pub), priv), sub);
});

test("small helpers", () => {
  assert.equal(normOrcid("https://orcid.org/0000-0002-1825-009x"), "0000-0002-1825-009X");
  assert.equal(invAbs({ hello: [0], world: [1] }), "hello world");
  assert.equal(hIndex([10, 8, 5, 4, 3]), 4);
});

import { parseConfident, digest, ogImage } from "./lib.mjs";
import { makeScorer, terms } from "./score.mjs";
test("relevance ranks papers about your subject higher", () => {
  const mine = [
    { title: "Hydrolysis of the urethane bond catalysed by a lipase: a QM/MM mechanistic insight", abs: "QM/MM calculations reveal the rate limiting step of urethane bond hydrolysis by the enzyme." },
    { title: "Decoding polyurethane breakdown: a QM/MM MD exploration of urethanase catalysis", abs: "Urethanase degrades polyurethane; the free energy barrier of the acylation step is computed." },
  ];
  const good = { title: "QM/MM study of a new urethanase that degrades polyurethane foam", abs: "We compute the barrier of urethane bond hydrolysis." };
  const bad = { title: "Bird migration routes over the Atlantic", abs: "Tracking data of migrating birds." };
  const mid = { title: "Thermal stability of a cold-adapted amylase", abs: "Enzyme engineering improved catalysis." };
  const s = makeScorer({ mine, pool: [good, bad, mid] });
  assert.ok(s(good) > 60 && s(bad) < 10 && s(mid) < s(good), `${s(good)} ${s(mid)} ${s(bad)}`);
  // "less like this" on the urethanase paper lowers similar papers
  const s2 = makeScorer({ mine, dislike: [good], pool: [good, bad, mid] });
  assert.ok(s2(good) < s(good));
  assert.ok(terms("QM/MM studies").includes("qmmm"));
});
test("finds the picture of a paper page", () => {
  assert.equal(ogImage('<meta property="og:image" content="/cms/a/toc.gif">', "https://pubs.example.org/doi/x"), "https://pubs.example.org/cms/a/toc.gif");
  assert.equal(ogImage('<meta property="og:image" content="https://x.org/journal-cover.jpg"><meta name="twitter:image" content="https://x.org/fig1.png">'), "https://x.org/fig1.png");
  assert.equal(ogImage('<p>nothing</p>'), "");
});
test("parses ConfIDent results", () => {
  const ev = parseConfident({ query: { results: { "Event:abc-123": { fullurl: "u", printouts: { Title: ["Big Chem 2027"], Acronym: [], "Start Date": [{ raw: "1/2027/7/4" }], "End Date": [{ raw: "1/2027/7/9" }], City: ["Lisbon"], Country: [{ fulltext: "Country:PT" }], "Official Website": ["https://x"] } } } } }, "field");
  assert.equal(ev[0].start, "2027-07-04"); assert.equal(ev[0].where, "Lisbon, PT"); assert.equal(ev[0].source, "confident");
});
test("weekly digest", () => {
  assert.equal(digest({}, "en"), null);
  assert.equal(digest({ papers: [{ title: "A" }, { title: "B" }], citations: [{ title: "C" }] }, "en").title, "Your week: 2 papers, 1 citation");
});
test("50% means close to your work, also when you write about several subjects", () => {
  const subj = {
    pu: ["urethanase polyurethane hydrolysis", "The urethanase cleaves the urethane bond of polyurethane; the hydrolysis barrier was computed with QM/MM for the serine active site."],
    fas: ["fatty acid synthase transferase", "The acyl transferase domain of fatty acid synthase moves the malonyl moiety to the carrier protein; the catalytic serine was simulated."],
  };
  const extra = ["barrier", "loop", "mutant", "dynamics", "kinetics"];
  const mine = Object.entries(subj).flatMap(([k, [t, a]]) => extra.map((e, i) => ({ id: k + i, title: `${e} of ${t}`, abs: `${a} ${e} ${extra[(i + 1) % 5]} were examined.` })));
  const close = { id: "c", title: "A urethanase for polyurethane foam", abs: "Hydrolysis of the urethane bond by a serine urethanase was measured, and the loop near the active site was changed." };
  const far = [
    { id: "x", title: "Polyurethane boots for railway sleepers", abs: "Castable boots were tested for stiffness and fatigue under train loads." },
    { id: "y", title: "Bird migration over the Atlantic", abs: "Tracking of migrating birds." },
  ];
  const s = makeScorer({ mine, pool: [close, ...far] });
  assert.ok(s(close) >= 50, `close ${s(close)}`);
  for (const w of far) assert.ok(s(w) < 50, `${w.title} ${s(w)}`);
});
import { sealNotes, openNotes, publicItem } from "./notes.mjs";
test("notes: never published as written, and shared only through the password", async () => {
  const pass = "correct horse battery", copy = x => JSON.parse(JSON.stringify(x));
  const phone = [{ id: "a", title: "A", note: "secret idea", noteAt: 1, noteDirty: true }];
  await sealNotes(phone, "");
  assert.deepEqual(phone.map(publicItem), [{ id: "a", title: "A" }]);          // no password: device only
  const same = copy(phone.map(publicItem)); await openNotes(same, phone, "");
  assert.equal(same[0].note, "secret idea");                                    // and a reload keeps it
  await sealNotes(phone, pass);
  const pub = copy(phone.map(publicItem));
  assert.ok(!JSON.stringify(pub).includes("secret") && pub[0].noteEnc && !phone[0].noteDirty);
  const locked = copy(pub); await openNotes(locked, [], "another password!");
  assert.equal(locked[0].note, undefined); assert.ok(locked[0].noteEnc);
  const mac = copy(pub); await openNotes(mac, [], pass);
  assert.equal(mac[0].note, "secret idea");
  // deleting the note on the Mac reaches the phone, but not over a newer note written there
  Object.assign(mac[0], { note: "", noteAt: 5, noteDirty: true }); await sealNotes(mac, pass);
  const p1 = copy(mac.map(publicItem)); await openNotes(p1, phone, pass); assert.equal(p1[0].note, "");
  const p2 = copy(mac.map(publicItem)); await openNotes(p2, [{ ...phone[0], note: "newer", noteAt: 9, noteDirty: true }], pass); assert.equal(p2[0].note, "newer");
  // a note published by an old version is taken in and the list redone without it
  const old = [{ id: "b", note: "old" }]; assert.equal(await openNotes(old, [], ""), true);
  assert.equal(old[0].note, "old"); assert.deepEqual(publicItem(old[0]), { id: "b" });
});
import fs from "node:fs";
import { isEvent, inField, uniqueEvents, curatedEvents } from "./events.mjs";
test("events: only the field, each once", () => {
  const kws = ["enzyme engineering", "computational chemistry", "structural biology", "plastic recycling"];
  const ok = n => inField({ name: n, acronym: "" }, kws);
  for (const n of ["10th International Conference on Civil Engineering", "Conference on Software Engineering", "Computational Intelligence Symposium", "Recycling of Concrete Structures", "Biomedical Engineering and Science"]) assert.ok(!ok(n), n);
  for (const n of ["Enzyme Engineering XXIX", "Theoretical Chemistry Symposium", "Bioinformatics and Computational Biology", "Biocatalysis Meeting", "Plastic Recycling Forum"]) assert.ok(ok(n), n);
  assert.ok(!isEvent({ name: "Er(r)go journal next issue", acronym: "" }));
  const u = uniqueEvents([
    { id: "1", acronym: "ICBCB 2027", name: "IEEE--2027 15th International Conference on Bioinformatics (ICBCB 2027)", start: "2027-03-01", keywords: ["a"] },
    { id: "2", acronym: "ICBCB--IEEE", name: "2027 15th International Conference on Bioinformatics (ICBCB)--EI", start: "2027-03-01", deadline: "2027-01-05", keywords: ["b"] },
    { id: "3", acronym: "ICBCB 2028", name: "16th International Conference on Bioinformatics", start: "2028-03-01", keywords: ["a"] },
  ]);
  assert.deepEqual(u.map(e => e.id), ["1", "3"]); assert.deepEqual(u[0].keywords, ["a", "b"]); assert.equal(u[0].deadline, "2027-01-05");
});
test("conferences.json can be read", () => {
  const list = JSON.parse(fs.readFileSync(new URL("../conferences.json", import.meta.url)));
  assert.equal(new Set(list.map(e => e.id)).size, list.length);
  for (const e of list) {
    assert.ok(/^https:/.test(e.url) && e.acronym && e.where, e.id);
    for (const k of ["start", "end", "deadline"]) assert.ok(e[k] === "" || /^\d{4}-\d\d-\d\d$/.test(e[k]), `${e.id} ${k}`);
    assert.ok(e.start <= e.end && e.deadline <= e.start, e.id);
  }
  assert.equal(curatedEvents(list, "9999-01-01").length, 0);
});
import { dateRanges, abstractDeadline, refresh, nextUrls, nextEdition, parseIcs, worldList, worldEvent } from "./confsites.mjs";
import { inCore, sameEvent } from "./events.mjs";
test("reads the dates of a conference site as people write them", () => {
  const one = s => { const [r] = dateRanges(s); return r && [r.start, r.end] };
  assert.deepEqual(one("July 18 - 23, 2027"), ["2027-07-18", "2027-07-23"]);
  assert.deepEqual(one("August 29 – September 3, 2027"), ["2027-08-29", "2027-09-03"]);
  assert.deepEqual(one("6–9 September 2027"), ["2027-09-06", "2027-09-09"]);
  assert.deepEqual(one("from 31 March to 2 April 2027 in Porto"), ["2027-03-31", "2027-04-02"]);
  assert.equal(one("between 2 and 60 May 2027"), undefined);
  const o = { start: "2027-07-01", today: "2026-12-22" };
  assert.equal(abstractDeadline("Oral abstract submission deadline: 1 March 2027. Notification of accepted abstracts by 5 January 2027", o), "2027-03-01");
  assert.equal(abstractDeadline("Applications for this meeting must be submitted by June 20, 2027 .", o), "2027-06-20");
  assert.equal(abstractDeadline("Early registration deadline January 28, 2027", o), "");
});
test("a site changes what is known only when it is clear", () => {
  const e = { id: "x-2027", acronym: "X 2027", name: "3rd X Meeting", start: "2027-07-18", end: "2027-07-23", deadline: "", url: "https://x.org/2027/", next: "https://x.org/{year}/" }, t = "2026-12-22";
  assert.deepEqual(refresh(e, "<p>July 18 - 23, 2027</p> related: June 6 - 11, 2027", t), {});
  assert.deepEqual(refresh(e, "<p>New dates: July 25 - 30, 2027</p>", t), { start: "2027-07-25", end: "2027-07-30" });
  assert.deepEqual(refresh(e, "July 25 - 30, 2027 or June 6 - 11, 2027", t), {});
  assert.deepEqual(refresh({ ...e, start: "", end: "" }, '<script type="application/ld+json">{"@type":"Event","startDate":"2027-07-18T09:00","endDate":"2027-07-20"}</script>', t), { start: "2027-07-18", end: "2027-07-20" });
  assert.deepEqual(nextUrls(e).map(u => u.url), ["https://x.org/2028/", "https://x.org/2029/", "https://x.org/2030/"]);
  const n = nextEdition(e, nextUrls(e)[1], "X Meeting July 15 - 20, 2029. Next to it: Y, June 3 - 8, 2029", t);
  assert.deepEqual([n.id, n.acronym, n.name, n.start, n.next], ["x-2029", "X 2029", "X Meeting", "2029-07-15", e.next]);
  // a page that lists several meetings
  const c = { id: "comp-2027", acronym: "CompChem 2027", name: "CompChem", start: "2027-09-06", end: "2027-09-09", url: "https://e.eu/" };
  assert.equal(nextEdition(c, nextUrls(c)[0], "CompChem 2027 6 – 9 September 2027 11th Chemistry Congress 2 – 6 July 2028", t), null);
  assert.equal(nextEdition(c, nextUrls(c)[0], "CompChem 2027 6 – 9 September 2027 CompChem 2029 Lisbon 2 – 6 July 2029", t).id, "comp-2029");
  assert.equal(nextEdition(e, nextUrls(e)[0], "July 18 - 23, 2027", t), null);
});
test("reads the EuChemS and World Wide calendars", () => {
  const [a, b] = parseIcs("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:4@e.eu\r\nDTSTART;VALUE=DATE:20270905\r\nDTEND;VALUE=DATE:20270910\r\nURL:https://e.eu/x\r\nSUMMARY:Computational\r\n  Chemistry\\, Days\r\nLOCATION:Hall 3\\, Barcelona\\, Spain\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:5@e.eu\r\nDTSTART:20270130T230000Z\r\nDTEND:20270204T230000Z\r\nSUMMARY:W\r\nEND:VEVENT");
  assert.deepEqual([a.name, a.start, a.end, a.where], ["Computational Chemistry, Days", "2027-09-05", "2027-09-09", "Barcelona, Spain"]);
  assert.deepEqual([b.start, b.end], ["2027-01-31", "2027-02-04"]);
  const u = "https://world-wide.org/conference/comp-x", ld = x => `<script type="application/ld+json">${JSON.stringify(x)}</script>`;
  assert.deepEqual(worldList(ld({ "@type": "ItemList", itemListElement: [{ name: "Comp X", url: u }, { name: "bad", url: "javascript:1" }] })), [{ name: "Comp X", url: u }]);
  const w = worldEvent(ld({ "@type": "EducationEvent", name: "Comp X", startDate: "2027-05-01", endDate: "2027-05-03", location: { "@type": "Place", name: "Lisbon" }, offers: [{ url: "https://x.org" }] }), u, "2026-12-22");
  assert.deepEqual([w.id, w.start, w.end, w.where, w.url], ["ww-comp-x", "2027-05-01", "2027-05-03", "Lisbon", "https://x.org"]);
});
test("general calendars: only the core of the field", () => {
  const ok = n => inCore({ name: n }, ["structural biology", "computational chemistry"]);
  for (const n of ["Computational Design and Modeling of Biomolecules", "Quantum Chemistry School", "Biocatalysis Days", "Plastics Recycling and Upcycling GRC 2027", "CCP4 Study Weekend 2027: Structural Biology on the Move"]) assert.ok(ok(n), n);
  for (const n of ["8th European Inorganic Chemistry Conference", "Cancer Biology Across Scales", "International Mass Spectrometry School", "EuroFoodChem XXIV", "Receptor Tyrosine Kinase Signaling"]) assert.ok(!ok(n), n);
  const s = "2027-03-29";
  assert.ok(sameEvent({ name: "Keystone Symposia: Computational Design and Modeling of Biomolecules", start: s }, { name: "Computational Design and Modeling of Biomolecules", start: s }));
  assert.ok(!sameEvent({ name: "Gordon Research Conference: Protein Engineering", start: "2027-07-25" }, { name: "Protein Engineering — Gordon Research Seminar", start: "2027-07-24" }));
});

test("push keys made by the job open what the app encrypts", async () => {
  const k = await makePushKeys(), sub = { endpoint: "https://push.example/1", keys: { p256dh: "a", auth: "b" } };
  assert.ok(k.privateKey.d && !k.publicKey.d);
  assert.deepEqual(await decryptSubscription(await encryptSubscription(sub, k.publicKey), k.privateKey), sub);
});

test("push topics are valid base64url", () => {
  for (const t of ["citations", "papers", "events", "retractions", "digest", "published", "month"]) {
    const x = pushTopic(t);
    assert.match(x, /^[\w-]{1,32}$/); assert.equal(Buffer.from(x, "base64url").toString(), t);
  }
});
