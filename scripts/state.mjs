// What you read, archived, saved (events) and dismissed, the same on all your devices.
//
// The app keeps plain sets ({id: 1}). Beside them, a log says when each entry last changed,
// {read: {id: [1 or 0, time]}, ...}. Two devices' logs join by keeping the newest change of
// each entry, in any order, so nothing is lost when both changed something offline.
// Pure functions, with no page or Node APIs, so they can be tested.
export const SETS = ["read", "hidden", "saved", "retOk"];
const DAY = 864e5;

// notes in the log whatever changed in the sets since the last time; true if anything did
export function record(log, sets, now) {
  let changed = false;
  for (const k of SETS) {
    const L = log[k] ||= {}, S = sets[k] || {};
    for (const id of Object.keys(S)) if (S[id] && !(L[id] && L[id][0])) { L[id] = [1, now]; changed = true }
    for (const id of Object.keys(L)) if (L[id][0] && !S[id]) { L[id] = [0, now]; changed = true }
  }
  return changed;
}
// brings another log into this one; true if this one changed
export function join(log, other) {
  let changed = false;
  for (const k of SETS) {
    const L = log[k] ||= {};
    for (const [id, e] of Object.entries((other && other[k]) || {})) {
      if (!Array.isArray(e) || !Number.isFinite(e[1])) continue;
      const mine = L[id];
      // at the same moment, "yes" wins: every device then picks the same answer
      if (!mine || e[1] > mine[1] || (e[1] === mine[1] && e[0] > mine[0])) { L[id] = [e[0] ? 1 : 0, e[1]]; changed = true }
    }
  }
  return changed;
}
// the sets the app uses
export function setsOf(log) {
  const out = {};
  for (const k of SETS) { out[k] = {}; for (const [id, e] of Object.entries(log[k] || {})) if (e[0]) out[k][id] = 1 }
  return out;
}
// papers leave the feed after about a year; their marks can go some time later
export function tidyLog(log, now, days = 500) {
  for (const k of SETS) for (const [id, e] of Object.entries(log[k] || {})) if (e[1] < now - days * DAY) delete log[k][id];
  return log;
}
