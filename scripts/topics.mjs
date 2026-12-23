// Which of your topics a paper belongs to, from its words alone.
//
// Citations and the papers of your reading list come without a topic. The papers of the
// daily search do have one, so they teach the words of each topic; any other paper takes
// the topic whose words it shares the most, or none ("") if it is about something else.
//
// Pure functions with no page or Node APIs, so they can be tested.
import { terms } from "./score.mjs";

const NONE = .03; // less than this in common with every topic: about something else

const count = text => { const m = new Map(); for (const t of terms(text)) m.set(t, (m.get(t) || 0) + 1); return m };
const textOf = x => [x.title, x.title, x.abs, ...(x.cited || []).map(c => c.title)].filter(Boolean).join(". ");
function unit(v) {
  let n = 0; for (const x of v.values()) n += x * x;
  n = Math.sqrt(n) || 1;
  return new Map([...v].map(([t, x]) => [t, x / n]));
}

export function makeTopicOf(papers, topics) {
  const docs = papers.map(p => ({ topics: p.topics || [], v: count(textOf(p)) })), df = new Map();
  for (const d of docs) for (const t of d.v.keys()) df.set(t, (df.get(t) || 0) + 1);
  const weigh = v => unit(new Map([...v].map(([t, c]) => [t, (1 + Math.log(c)) * (Math.log((docs.length + 1) / ((df.get(t) || 0) + 1)) + 1)])));
  const words = topics.map(name => {
    const own = docs.filter(d => d.topics.includes(name)), acc = new Map();
    for (const d of own) for (const [t, x] of weigh(d.v)) acc.set(t, (acc.get(t) || 0) + x / own.length);
    // the name of the topic counts too, so it works before any paper arrives
    for (const [t, x] of weigh(count(name))) acc.set(t, (acc.get(t) || 0) + .3 * x);
    return [name, unit(acc)];
  });
  // among: only these topics, when the paper is known to be in several
  return (x, among) => {
    const v = weigh(count(textOf(x)));
    let best = "", top = among ? -1 : NONE;
    for (const [name, w] of words) {
      if (among && !among.includes(name)) continue;
      let s = 0; for (const [t, y] of v) s += y * (w.get(t) || 0);
      if (s > top) { top = s; best = name }
    }
    return best;
  };
}
