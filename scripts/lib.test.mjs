import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto as crypto } from "node:crypto";
import { parseWikiCfp, parseCfpDate, mergeItems, notifications, encryptSubscription, decryptSubscription, normOrcid, invAbs, hIndex } from "./lib.mjs";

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
