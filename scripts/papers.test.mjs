import test from "node:test";
import assert from "node:assert/strict";
import { lowUpload, foldPapers, newCiters, followedNote } from "./papers.mjs";

const T = "Quantum simulation under classical scrutiny: a benchmark";
test("uploads with a low match are hidden, preprints and followed people are not", () => {
  const z = { venue: "Zenodo (CERN European Organization for Nuclear Research)", score: 12 };
  assert.equal(lowUpload(z), true);
  assert.equal(lowUpload({ ...z, score: 47 }), false);
  assert.equal(lowUpload({ ...z, score: null }), false);
  assert.equal(lowUpload({ ...z, follow: ["Someone"] }), false);
  assert.equal(lowUpload({ venue: "ChemRxiv", score: 5 }), false);
});
test("the same paper twice is one entry, with the topics of both", () => {
  const L = foldPapers([{ id: "W2", title: T, doi: "10.1/b", found: 2, topics: ["b"], follow: ["X"] }, { id: "W1", title: T.toUpperCase(), doi: "10.1/a", found: 1, topics: ["a"] }, { id: "W3", title: "Editorial", found: 1 }, { id: "W4", title: "Editorial", found: 1 }]);
  assert.deepEqual(L.map(p => p.id).sort(), ["W1", "W3", "W4"]);
  const w = L.find(p => p.id === "W1"); assert.deepEqual([w.topics, w.follow], [["a", "b"], ["X"]]);
});
test("a followed paper: the first search only notes, later ones report each citing paper once", () => {
  const w = id => ({ id: "https://openalex.org/" + id });
  const a = newCiters(undefined, [w("W1"), w("W2")]); assert.deepEqual(a.fresh, []);
  const b = newCiters(a.ids, [w("W3"), w("W1")]); assert.deepEqual(b.fresh, ["W3"]);
  assert.deepEqual(newCiters(b.ids, [w("W3"), w("W1")]).fresh, []);
  assert.deepEqual(newCiters([], [w("W9")]).fresh, ["W9"]); // nobody cited it before
});
test("alert for followed papers", () => {
  const x = (p, c) => ({ paper: { title: p }, cited: { id: c, title: "Key" } });
  assert.equal(followedNote([]), null);
  assert.equal(followedNote([x("A", "W1")]).url, "./#artigos/W1");
  assert.match(followedNote([x("A", "W1")]).body, /«A»\nCites: Key/);
  assert.equal(followedNote([x("A", "W1"), x("B", "W2")], "pt").url, "./#artigos");
});
