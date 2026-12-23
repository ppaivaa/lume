// What needs your attention: the search stopped, an alert was not delivered, the token is about
// to expire. Pure functions, shared by the daily job and the app.
const DAY = 864e5;
export const STALE = 30 * 36e5; // the daily search can start late: a bit over a day

export function tokenDays(expires, now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires || "")) return null;
  const [y, m, d] = expires.split("-").map(Number), t = new Date(now);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / DAY);
}

const CORE = /^(profile|citations|papers)\b/, SIDE = /^(events|older preprints|preprints|retractions|citers|month|calendar|extras)\b/;
const stepOf = e => String(e).split(":")[0];

// checked: the app has just looked for newer results and is not waiting for a search
export function notices({ feed, config, now, checked }) {
  const out = [], runs = feed.runs || [], last = runs[runs.length - 1];
  const days = tokenDays(config && config.tokenExpires, now);
  if (days != null && days <= 14) out.push({ id: `token:${config.tokenExpires}:${days <= 3 ? "last" : "soon"}`, kind: "token", days });
  const at = Date.parse(feed.updated || "");
  if (checked && at && now - at > STALE) out.push({ id: "stale:" + feed.updated, kind: "stale", at });
  if (last && (last.unsent || []).length) out.push({ id: "unsent:" + last.at, kind: "unsent", titles: [...new Set(last.unsent)] });
  if (last) {
    // papers and citations matter at once; the other sources often fail for a day, so only when it lasts
    const recent = runs.slice(-3), names = r => new Set((r.errors || []).map(stepOf));
    const lasting = recent.length === 3 ? [...names(last)].filter(s => SIDE.test(s) && recent.every(r => names(r).has(s))) : [];
    const failed = [...new Set([...names(last)].filter(s => CORE.test(s)).concat(lasting).map(s => (s.match(CORE) || s.match(SIDE))[1]))];
    if (failed.length) out.push({ id: "failed:" + failed.join() + ":" + last.at.slice(0, 10), kind: "failed", failed });
  }
  return out;
}

// one alert two weeks before the token expires, and one three days before
export function tokenAlert(config, feed, now, lang) {
  const days = tokenDays(config.tokenExpires, now);
  if (days == null || days > 14 || days < 0) return null;
  const stage = config.tokenExpires + (days <= 3 ? ":3" : ":14");
  if (feed.tokenWarned === stage) return null;
  feed.tokenWarned = stage;
  const pt = lang === "pt";
  return { title: pt ? "O token do GitHub está a expirar" : "Your GitHub token is about to expire", tag: "token", url: "./#hoje",
    body: days === 0 ? (pt ? "Expira hoje. Cria um novo para a Lume continuar a funcionar." : "It expires today. Create a new one to keep Lume working.")
      : pt ? `Falta${days === 1 ? "" : "m"} ${days} dia${days === 1 ? "" : "s"}. Cria um novo para a Lume continuar a funcionar.` : `${days} day${days === 1 ? "" : "s"} left. Create a new one to keep Lume working.` };
}
