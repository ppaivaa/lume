import test from "node:test";
import assert from "node:assert/strict";
import { notices, tokenAlert, tokenDays } from "./health.mjs";

const now = new Date(2027, 2, 10, 12).getTime(), at = new Date(now - 36e5).toISOString();
const run = (errors = [], more = {}) => ({ at, errors, ...more }), kinds = o => notices({ config: {}, now, checked: true, ...o }).map(n => n.kind);

test("nothing to say when all is well", () => assert.deepEqual(kinds({ feed: { updated: at, runs: [run()] }, config: { tokenExpires: "2027-06-01" } }), []));

test("a search that stopped, once the app has looked", () => {
  const feed = { updated: new Date(now - 40 * 36e5).toISOString(), runs: [run()] };
  assert.deepEqual(kinds({ feed }), ["stale"]); assert.deepEqual(kinds({ feed, checked: false }), []);
  assert.deepEqual(kinds({ feed: {} }), []); // before the first search
});

test("failures: papers and citations at once, other sources only when it lasts", () => {
  const w = 'events "x": HTTP 500', f = errs => notices({ feed: { updated: at, runs: errs.map(e => run(e)) }, config: {}, now, checked: true });
  assert.deepEqual(f([[], [], ["citations: HTTP 500", 'papers "QM/MM": HTTP 429']])[0].failed, ["citations", "papers"]);
  assert.deepEqual(f([[], [w], [w]]), []); assert.deepEqual(f([[w], [w], [w]])[0].failed, ["events"]);
  assert.deepEqual(f([["pictures: x"], ["pictures: x"], ["pictures: x"]]), []);
  assert.deepEqual(notices({ feed: { updated: at, runs: [run([], { unsent: ["New", "New"] })] }, config: {}, now })[0].titles, ["New"]);
});

test("token: days left, a notice from two weeks before, two alerts at most", () => {
  assert.equal(tokenDays("2027-03-24", now), 14); assert.equal(tokenDays("", now), null); assert.equal(tokenDays("2027-03-09", now), -1);
  assert.deepEqual(kinds({ feed: {}, config: { tokenExpires: "2027-03-24" } }), ["token"]); assert.deepEqual(kinds({ feed: {}, config: { tokenExpires: "2027-03-25" } }), []);
  const feed = {}, c = { tokenExpires: "2027-03-20" }, D = 864e5;
  assert.match(tokenAlert(c, feed, now, "en").body, /^10 days/); assert.equal(tokenAlert(c, feed, now + D, "en"), null);
  assert.match(tokenAlert(c, feed, now + 9 * D, "pt").body, /^Falta 1 dia\./); assert.equal(tokenAlert(c, feed, now + 10 * D, "en"), null);
  assert.ok(tokenAlert({ tokenExpires: "2027-03-22" }, feed, now, "en")); // a new date starts again
});
