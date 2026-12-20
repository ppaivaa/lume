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
if (!ev.length) console.log("Page text:\n" + html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 3000));
for (const c of ["computational chemistry", "chemistry", "molecular modeling"]) { const h = await (await fetch(`http://www.wikicfp.com/cfp/call?conference=${encodeURIComponent(c)}`)).text(); const e = parseWikiCfp(h, c); console.log(`category "${c}": ${h.length} bytes, ${e.length} events`, e.slice(0, 4).map(x => `${x.acronym} ${x.start} ${x.where}`).join(" | ")) }
for (const q of ["chemistry", "bioinformatics"]) { const h = await (await fetch(`http://www.wikicfp.com/cfp/servlet/tool.search?q=${q}&year=f`)).text(); console.log(`"${q}": ${h.length} bytes, ${parseWikiCfp(h, q).length} events`); if (q === "chemistry") { const j = h.indexOf("event.showcfp"); if (j > 0) console.log(h.slice(j - 200, j + 800)) } }
const oa = await fetch("https://api.openalex.org/works?per-page=1&filter=title_and_abstract.search:QM%2FMM&select=id,title");
console.log(`OpenAlex: HTTP ${oa.status}`);
if (!ev.length && i > 0) process.exit(1);
