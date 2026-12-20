// Checks that the data sources still answer and that their pages can still be read.
// Run by hand from the Actions tab (workflow "Verificar fontes").
import { parseWikiCfp } from "./lib.mjs";
const kw = process.argv[2] || "computational chemistry";
const r = await fetch(`http://www.wikicfp.com/cfp/servlet/tool.search?q=${encodeURIComponent(kw)}&year=f`, { headers: { "User-Agent": "Lume/1.0 (research alerts; GitHub Actions)" } });
const html = await r.text();
const ev = parseWikiCfp(html, kw);
console.log(`WikiCFP "${kw}": HTTP ${r.status}, ${html.length} bytes, ${ev.length} events read`);
for (const e of ev.slice(0, 5)) console.log(" ", JSON.stringify(e));
const i = html.indexOf("event.showcfp");
if (!ev.length && i > 0) console.log("Page sample:\n" + html.slice(i - 300, i + 900));
const oa = await fetch("https://api.openalex.org/works?per-page=1&filter=title_and_abstract.search:QM%2FMM&select=id,title");
console.log(`OpenAlex: HTTP ${oa.status}`);
if (!ev.length && i > 0) process.exit(1);
