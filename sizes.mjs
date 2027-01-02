// sizes.mjs <was assets dir> <yours assets dir>: what each page's script pulls in before it can run, in both builds.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const read = (dir) => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  // Built files import each other by names that stay the same between deploys; a map says which file each is.
  const map = new Map(Object.entries(JSON.parse(readFileSync(`${dir}/../importmap.json`, "utf8")).imports).map(([a, b]) => [a.split("/").pop(), b.split("/").pop()]));
  const real = (x) => map.get(x) ?? x, g = new Map(), text = new Map();
  for (const f of files) {
    const t = readFileSync(`${dir}/${f}`, "utf8"); text.set(f, t);
    const stat = [...t.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{}\s,]*?from\s*)?["']\.\/([\w.-]+\.js)["']/g)].map((m) => real(m[1]));
    const dyn = [...t.matchAll(/import\(\s*["'`]\.\/([\w.-]+\.js)["'`]\s*\)/g)].map((m) => real(m[1]));
    g.set(f, { size: t.length, gz: gzipSync(t).length, stat: [...new Set(stat)].filter((x) => files.includes(x)), dyn: dyn.filter((x) => files.includes(x)) });
  }
  const closure = (f) => { const seen = new Set([f]), q = [f]; while (q.length) for (const n of g.get(q.pop()).stat) if (!seen.has(n)) { seen.add(n); q.push(n); } return seen; };
  const sum = (s, k = "gz") => [...s].reduce((n, f) => n + g.get(f)[k], 0) / 1000;
  const entry = files.filter((f) => /^(index|main|client)-/.test(f)).sort((a, b) => g.get(b).dyn.length - g.get(a).dyn.length)[0];
  const layout = files.filter((f) => /^_staff-/.test(f)).sort((a, b) => closure(a).size - closure(b).size)[0];
  const base = new Set([...closure(entry), ...(layout ? closure(layout) : [])]);
  const pages = new Map(), times = new Map();
  for (const p of [...new Set(g.get(entry).dyn)]) {
    const name = p.replace(/-[\w-]{8}\.js$/, ""), n = (times.get(name) ?? 0) + 1; times.set(name, n);
    pages.set(n > 1 ? `${name} (${n})` : name, sum([...closure(p)].filter((f) => !base.has(f))));
  }
  return { base: sum(base), baseRaw: sum(base, "size"), all: sum(files), allRaw: sum(files, "size"), files: files.length, pages };
};
const [was, now] = process.argv.slice(2, 4).map(read);
const kb = (x) => (x === undefined ? "–" : x.toFixed(0)).padStart(6);
console.log("kB gzip                                    was    now");
console.log(`every page, before anything runs        ${kb(was.base)} ${kb(now.base)}   (unpacked ${kb(was.baseRaw)} ${kb(now.baseRaw)})`);
console.log(`the whole website's scripts             ${kb(was.all)} ${kb(now.all)}   (unpacked ${kb(was.allRaw)} ${kb(now.allRaw)}; ${was.files} and ${now.files} files)`);
const names = [...new Set([...was.pages.keys(), ...now.pages.keys()])];
const mean = (m) => { const v = [...m.values()]; return v.reduce((a, b) => a + b, 0) / v.length; };
console.log(`a page's own part, on average           ${kb(mean(was.pages))} ${kb(mean(now.pages))}   over ${was.pages.size} and ${now.pages.size} pages`);
for (const n of names.sort((a, b) => Math.max(was.pages.get(b) ?? 0, now.pages.get(b) ?? 0) - Math.max(was.pages.get(a) ?? 0, now.pages.get(a) ?? 0)).slice(0, 70)) console.log(`  ${n.padEnd(38)}${kb(was.pages.get(n))} ${kb(now.pages.get(n))}`);
