// How close a paper is to what you work on, from words alone.
//
// Your own papers (title and abstract) and the papers you marked "more like this" make a
// word profile; the papers you marked "less like this" pull it away. Each paper gets two
// TF-IDF cosine similarities: with the profile as a whole, and with the three of your
// papers it resembles most, so work on one of your subjects is not diluted by the others.
//
// The scale is set by your own papers: each one is compared with the rest, and 50% means
// "a bit over half as similar to your work as your papers usually are to each other".
//
// Pure functions with no Node APIs: the daily job and the app (index.html) both import
// this file, so the score in a notification and the score on screen are the same.

const STOP = new Set(("a an and are as at be been being between both but by can could did do does " +
  "for from had has have here how however in into is it its itself may might more most much " +
  "must not of on or our over such than that the their them then there these they this those " +
  "through thus to under upon us using via was we were what when where which while who whose " +
  "why will with within without would also all any each other only same so some very well " +
  "new novel study studies result results show shows shown use used based approach approaches " +
  "present here report reported paper work works effect effects different high higher low lower " +
  "one two three first second however further thereby therefore among across toward towards " +
  "provide provides provided insight insights potential important significant significantly " +
  "role key including include includes various several recent recently understanding analysis " +
  "method methods data model models system systems process processes level levels found find " +
  "review demonstrate demonstrated reveal revealed overall finally total often generally" +
  "").split(/\s+/));

const stem = w => w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y"
  : w.length > 4 && w.endsWith("ses") ? w.slice(0, -2)
  : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;

// words and pairs of neighbouring words ("fatty acid", "acid synthase")
const rawWords = text => String(text || "").toLowerCase()
  .replace(/<[^>]+>/g, " ")
  .replace(/\bqm\s*\/\s*mm\b/g, "qmmm").replace(/\bdft\b/g, "dft")
  .split(/[^a-z0-9\u00c0-\u024f]+/)
  .filter(w => w.length > 2 && !/^\d+$/.test(w) && !STOP.has(w));
export function terms(text) {
  const words = rawWords(text).map(stem);
  const out = words.slice();
  for (let i = 1; i < words.length; i++) out.push(words[i - 1] + " " + words[i]);
  return out;
}
const textOf = w => (w.title || "") + ". " + (w.title || "") + ". " + (w.abs || "");
const counts = list => { const m = new Map(); for (const t of list) m.set(t, (m.get(t) || 0) + 1); return m };

// idf from every text we know about: candidates, your papers and your feedback
function idfOf(docs) {
  const df = new Map();
  for (const d of docs) for (const t of d.keys()) df.set(t, (df.get(t) || 0) + 1);
  const n = docs.length;
  return t => Math.log((n + 1) / ((df.get(t) || 0) + 1)) + 1;
}
const dot = (a, b) => { if (a.size > b.size) [a, b] = [b, a]; let s = 0; for (const [t, x] of a) s += x * (b.get(t) || 0); return s };
const norm = v => { let n = 0; for (const x of v.values()) n += x * x; return Math.sqrt(n) || 1 };
function addInto(acc, v, w) { for (const [t, x] of v) acc.set(t, (acc.get(t) || 0) + w * x) }
// mean similarity with the (up to) three most similar papers
function nearest(v, list, skip = -1) {
  const top = list.map((m, i) => i === skip ? -1 : dot(v, m)).filter(x => x >= 0).sort((a, b) => b - a).slice(0, 3);
  return top.length ? top.reduce((a, b) => a + b, 0) / top.length : 0;
}
// neighbours score lower than the whole profile does, hence the 1.5
const blend = (whole, near) => 0.5 * whole + 0.75 * near;
const USUAL = 0.29;       // how similar one person's papers are, when there are too few to measure
const HALF = 0.55;        // share of that similarity that is worth 50%

// mine: your papers; like / dislike: feedback papers; all with {title, abs}.
// Returns a function paper -> 0..100.
export function makeScorer({ mine = [], like = [], dislike = [], pool = [] }) {
  // the same paper can be listed twice (preprint and article, corrections): count it once
  const seenT = new Set();
  const own = mine.filter(w => {
    if (!w || !(w.title || w.abs)) return false;
    const k = String(w.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seenT.has(k)) return false; seenT.add(k); return true;
  });
  if (!own.length && !like.length) return () => null;
  const tf = new Map();
  const tfOf = w => { const k = w.id || textOf(w); if (!tf.has(k)) tf.set(k, counts(terms(textOf(w)))); return tf.get(k) };
  const idf = idfOf([...own, ...like, ...dislike, ...pool].map(tfOf));
  // words that several of your papers use say more about your subject than one-off words
  const inOwn = new Map();
  for (const w of own) for (const t of tfOf(w).keys()) inOwn.set(t, (inOwn.get(t) || 0) + 1);
  const vecs = new Map();
  const vec = w => {
    const m = tfOf(w); if (vecs.has(m)) return vecs.get(m);
    const v = new Map();
    for (const [t, c] of m) v.set(t, (1 + Math.log(c)) * idf(t) * (1 + 0.5 * Math.log(inOwn.get(t) || 1)) * (t.includes(" ") ? 0.6 : 1));
    const n = norm(v);
    for (const [t, x] of v) v.set(t, x / n);
    vecs.set(m, v); return v;
  };
  const ownV = own.map(vec), likeV = like.map(vec), notV = dislike.map(vec);
  const prof = new Map();
  // each of your papers counts once; feedback counts more, it is a deliberate choice
  for (const v of ownV) addInto(prof, v, 1 / ownV.length);
  // how similar your papers are to each other, which sets the scale
  let usual = USUAL;
  if (ownV.length >= 8) {
    const every = Math.ceil(ownV.length / 60), sims = [];
    for (let i = 0; i < ownV.length; i += every) {
      if (!own[i].abs) continue;
      const rest = new Map(prof); addInto(rest, ownV[i], -1 / ownV.length);
      sims.push(blend(dot(ownV[i], rest) / norm(rest), nearest(ownV[i], ownV, i)));
    }
    sims.sort((a, b) => a - b);
    // kept within bounds, so an unusual list of papers cannot make everything (or nothing) match
    if (sims.length >= 5) usual = Math.min(1.4 * USUAL, Math.max(0.7 * USUAL, sims[sims.length >> 1]));
  }
  for (const v of likeV) addInto(prof, v, 1.5 / Math.max(3, like.length));
  for (const v of notV) addInto(prof, v, -1.2 / Math.max(3, dislike.length));
  for (const [t, x] of prof) if (x <= 0) prof.delete(t);
  const n = norm(prof), near = [...ownV, ...likeV], half = HALF * usual;
  const score = w => {
    const v = vec(w);
    const away = notV.length ? Math.max(...notV.map(m => dot(v, m))) : 0;
    const s = Math.max(0, blend(dot(v, prof) / n, nearest(v, near)) - 0.5 * away);
    return Math.round(100 * s * s / (s * s + half * half));
  };
  // the shared words that weigh most in the score, for "why this paper"
  score.why = (w, k = 5) => {
    const parts = [];
    for (const [t, x] of vec(w)) { const p = prof.get(t); if (p) parts.push([t, p * x]) }
    parts.sort((a, b) => b[1] - a[1]);
    const out = [];
    for (const [t] of parts) {
      // a pair of words already says what its single words say
      if (out.some(o => o.includes(t) || t.includes(o))) continue;
      out.push(t);
      if (out.length >= k) break;
    }
    // show the words as the paper writes them, not their stems
    const raw = rawWords(textOf(w)), surf = new Map();
    raw.forEach((r, i) => {
      const st = stem(r); if (!surf.has(st)) surf.set(st, r);
      if (i) { const pair = stem(raw[i - 1]) + " " + st; if (!surf.has(pair)) surf.set(pair, raw[i - 1] + " " + r) }
    });
    return out.map(t => (surf.get(t) || t).replace(/\bqmmm\b/g, "QM/MM").replace(/\bdft\b/g, "DFT"));
  };
  return score;
}
