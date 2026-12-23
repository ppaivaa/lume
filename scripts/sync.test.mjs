import test from "node:test";
import assert from "node:assert/strict";
import { record, join, setsOf, tidyLog } from "./state.mjs";
import { groups, foldCitations, altOf, versionOf, applyVersion, olderCitations } from "./versions.mjs";

test("two devices end up the same, whatever the order", () => {
  const phone = {}, mac = {};
  record(phone, { read: { W1: 1, W2: 1 }, hidden: { W3: 1 } }, 10);
  record(mac, { read: { W4: 1 } }, 11);
  join(mac, phone); // the Mac hears of W3 archived...
  const s = setsOf(mac); delete s.hidden.W3; s.saved.cf1 = 1;
  assert.equal(record(mac, s, 20), true); // ...and restores it
  const a = structuredClone(phone), b = structuredClone(mac);
  join(a, mac); join(b, phone);
  assert.deepEqual(setsOf(a), setsOf(b));
  assert.deepEqual(setsOf(a), { read: { W1: 1, W2: 1, W4: 1 }, hidden: {}, saved: { cf1: 1 }, retOk: {} });
  assert.equal(join(a, mac), false); assert.equal(record(a, setsOf(a), 30), false);
  assert.equal(join({}, { read: { W1: "bad" } }), false);
  assert.deepEqual(setsOf(tidyLog({ read: { old: [1, 0], now: [1, 864e5 * 600] } }, 864e5 * 600)).read, { now: 1 });
});

test("versions of a work are one entry", () => {
  const T = "Structural and functional characterization of an amidase";
  const L = [{ id: "W1", title: T, type: "preprint", venue: "bioRxiv", found: 5, baseline: true, date: "2026-01-01", cited: [{ id: "A" }] }, { id: "W2", title: T + ".", type: "article", venue: "ACS Catalysis", found: 9, date: "2026-06-01", cited: [{ id: "A" }, { id: "B" }] },
    { id: "W3", title: "Editorial", found: 1 }, { id: "W4", title: "Editorial", found: 1 }];
  const f = foldCitations(L);
  assert.equal(f.length, 3);
  assert.equal(f[0].id, "W2"); assert.deepEqual(f[0].alt, ["W1"]); assert.equal(f[0].found, 5); assert.equal(f[0].baseline, true);
  assert.deepEqual(f[0].cited.map(c => c.id), ["A", "B"]);
  // the next day the preprint is found again: same result
  assert.deepEqual(foldCitations([...f, L[0]])[0].alt, ["W1"]);
  assert.deepEqual(altOf(groups([{ id: "X", title: T, cites: 1 }, { id: "Y", title: T, cites: 9 }])[0]), ["X"]);
});

test("a later version of a preprint is dated by itself", () => {
  assert.deepEqual(["10.26434/chemrxiv.15004871/v2", "10.20944/preprints202401.0001.v3", "10.26434/chemrxiv-2024-abcde-v2", "10.1021/acs.jctc.6c00001", "10.1101/2026.01.01.123456", ""].map(versionOf), [2, 3, 2, 0, 0, 0]);
  const c = { id: "W1", title: "First title", date: "2026-06-17", doi: "10.26434/chemrxiv.15004871/v2" };
  assert.equal(applyVersion(c, { posted: { "date-parts": [[2026, 12, 21]] }, title: ["Second  title"] }), true);
  assert.deepEqual([c.date, c.firstDate, c.title, c.ver], ["2026-12-21", "2026-06-17", "Second title", 2]);
  const d = { id: "W2", title: "T", date: "2026-06-17", doi: "10.1/x/v2" };
  assert.equal(applyVersion(d, { posted: { "date-parts": [[2026]] } }), false); assert.equal(d.date, "2026-06-17"); assert.ok(!d.ver);
});

test("an older preprint that starts citing you is new, those that already did are not", () => {
  const known = new Set(["W9"]), a = { id: "W1" }, b = { id: "W2" };
  assert.deepEqual(olderCitations([a], { known, first: true }), []);
  assert.deepEqual(olderCitations([a, b, b], { known, first: false }), [b]);
});
