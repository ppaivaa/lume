import test from "node:test";
import assert from "node:assert/strict";
import { rankCiters, mergeRetractions, retractionNote, noticeOf, monthReview, monthNote, prevMonth, tidy, jatsContexts, icsFeed, icsFold } from "./extras.mjs";

const O = "https://openalex.org/";
const cw = (id, date, authors, refs = ["W1"]) => ({ id: O + id, title: "T " + id, publication_date: date, doi: "https://doi.org/10.1/" + id, referenced_works: refs.map(r => O + r),
  authorships: authors.map(([a, i]) => ({ author: { id: O + a, display_name: "N" + a }, institutions: i ? [{ id: O + i, display_name: "Inst " + i }] : [] })) });

test("ranks who cites you, without self-citations, co-authors marked", () => {
  const r = rankCiters([cw("W10", "2026-01-01", [["A1", "I1"], ["A2", "I1"]]), cw("W11", "2026-02-01", [["A1", "I1"], ["A3"]], ["W1", "W99"]), cw("W12", "2026-03-01", [["A3"], ["A1", "I2"]]), cw("W13", "2026-04-01", [["ME"], ["A3"]])],
    { me: "ME", mine: new Set(["W1"]), coauthors: new Set(["A3"]) });
  assert.equal(r.total, 3); assert.equal(r.self, 1);
  assert.deepEqual(r.people.map(p => [p.id, p.n, !!p.co]), [["A1", 3, false], ["A3", 2, true]]);
  assert.equal(r.people[0].inst, "Inst I2"); // the most recent one
  assert.deepEqual(r.people[0].works, ["W12", "W11", "W10"]);
  assert.deepEqual(r.groups.map(g => [g.id, g.n]), [["I1", 2]]); // two authors, one paper: counted once
  assert.deepEqual(r.works.W11.cited, ["W1"]);
});

test("retractions: quiet first run, then only new ones", () => {
  const kinds = new Map([["W1", ["mine"]], ["W2", ["cited"]], ["W3", ["saved"]]]), by = new Map([["W2", ["W1"]]]);
  const a = mergeRetractions(undefined, [{ id: "W2", title: "Old" }], { kinds, by, now: 1, baseline: true });
  assert.equal(a.added.length, 0); assert.equal(a.list[0].baseline, true);
  const b = mergeRetractions(a.list, [{ id: "W2", title: "Old" }, { id: "W3", title: "New" }, { id: "W9", title: "Not yours" }], { kinds, by, now: 2, baseline: false });
  assert.deepEqual(b.added.map(x => x.id), ["W3"]); assert.equal(b.list.length, 2); assert.equal(b.list[0].found, 1);
  assert.equal(retractionNote(b.added, "pt").title, "Foi retratado um artigo que guardaste");
  assert.equal(retractionNote([], "en"), null);
  assert.deepEqual(noticeOf({ "updated-by": [{ type: "correction", DOI: "10.1/c" }, { type: "retraction", DOI: "10.1/R", source: "retraction-watch", updated: { "date-parts": [[2025, 3, 4]] } }] }), { doi: "10.1/r", date: "2025-03-04" });
});

test("month in review counts by when it was found and never carries private fields", () => {
  const found = Date.UTC(2027, 0, 5);
  const feed = { author: { name: "X" }, snaps: [{ date: "2026-12-31", cites: 10, h: 2 }, { date: "2027-01-30", cites: 14, h: 3 }],
    citations: [{ title: "a", date: "2026-12-30", found, note: "secret", cited: [{ id: "W1", title: "Mine" }] }, { title: "b", date: "2027-01-02", found, baseline: true, cited: [{ id: "W1", title: "Mine" }] }, { title: "c", date: "2027-01-02", found, self: true, cited: [{ id: "W1", title: "Mine" }] }, { title: "d", date: "2027-01-03", found, cited: [{ id: "W7", title: "Not mine" }] }],
    papers: [{ title: "p", date: "2027-01-04", found, score: 60, tags: ["secret"] }, { title: "q", date: "2026-11-04", found, baseline: true, score: 90 }] };
  const r = monthReview(feed, "2027-01", { notMine: ["W7"] });
  assert.equal(r.citesN, 2); assert.deepEqual(r.most, [{ title: "Mine", n: 2 }]); assert.equal(r.totals.up, 4);
  assert.deepEqual(r.papers.map(p => p.title), ["p"]);
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.equal(prevMonth("2027-01"), "2026-12");
  assert.equal(monthNote(r, "pt").title, "O teu mês de janeiro");
});

test("finds the citing sentences in open-access text, ranges included", () => {
  const xml = `<article><body><sec><p>Plastics are everywhere. Urethanases cleave carbamates (Fig. 2), as shown by Paiva et al.<sup><xref ref-type="bibr" rid="B2">2</xref></sup> Other work is unrelated to this one.<xref ref-type="bibr" rid="B4">4</xref></p>
    <p>Several groups studied the mechanism in detail with QM/MM methods.<xref rid="B1" ref-type="bibr">1</xref>–<xref rid="B3" ref-type="bibr">3</xref> We used &#x003B1;-amylase here instead of anything else.</p></sec></body>
    <back><ref-list><ref id="B1"><mixed-citation>One</mixed-citation></ref><ref id="B2"><mixed-citation>Two <pub-id pub-id-type="doi">10.1021/ABC.1</pub-id></mixed-citation></ref><ref id="B3"><mixed-citation>Three</mixed-citation></ref><ref id="B4"><mixed-citation>Four</mixed-citation></ref></ref-list></back></article>`;
  const s = jatsContexts(xml, { doi: "10.1021/abc.1", title: "" });
  assert.equal(s.length, 2);
  assert.match(s[0], /^Urethanases cleave carbamates \(Fig\. 2\), as shown by Paiva et al\./);
  assert.match(s[1], /^Several groups studied/);
  assert.deepEqual(jatsContexts(xml, { doi: "10.9/none", title: "A title that is not in the list" }), []);
  assert.equal(tidy(["short", "x".repeat(50) + " " + "y ".repeat(300)])[0].endsWith("…"), true);
});

test("calendar feed", () => {
  const ics = icsFeed([{ id: "cf1", acronym: "WATOC, 2027", name: "World Congress; theory", start: "2027-07-04", end: "2027-07-09", deadline: "2027-02-28", where: "Lisbon, Portugal", url: "https://w.org", found: 0 }, { id: "x", acronym: "No dates", name: "n" }], { lang: "pt" });
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(ics, /DTSTART;VALUE=DATE:20270704\r\nDTEND;VALUE=DATE:20270710/);
  assert.match(ics, /DTEND;VALUE=DATE:20270301/); assert.match(ics, /SUMMARY:Prazo: WATOC\\, 2027/);
  assert.ok(icsFold("DESCRIPTION:" + "é".repeat(100)).split("\r\n").every(l => Buffer.byteLength(l) <= 75));
});
