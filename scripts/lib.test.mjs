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
