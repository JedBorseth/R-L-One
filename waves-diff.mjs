// waves-diff.mjs <before.json> <after.json>: round trips and time to the last answer for each page, before and after,
// and what the second and later trips of each record page ask for.
import { readFileSync } from "node:fs";
const [was, now] = process.argv.slice(2, 4).map((f) => new Map(JSON.parse(readFileSync(f, "utf8")).map((r) => [r.route, r])));
const s = (w) => (w ? `${w.depth} trips ${String(w.ms).padStart(5)} ms ${String(w.calls).padStart(3)} calls` : "—");
const sum = { open: [0, 0], click: [0, 0], trips: [0, 0, 0, 0] }; let n = 0;
for (const [route, b] of [...now].sort(([a], [c]) => a.localeCompare(c))) {
  const a = was.get(route); if (!a?.open || !b.open || !a.click || !b.click) { console.log(`${route}: ${a?.error ?? b.error ?? "missing"}`); continue; }
  n++; sum.open[0] += a.open.ms; sum.open[1] += b.open.ms; sum.click[0] += a.click.ms; sum.click[1] += b.click.ms;
  [a.open, b.open, a.click, b.click].forEach((w, i) => (sum.trips[i] += w.depth));
  console.log(`${route}\n   opened  ${s(a.open)}  →  ${s(b.open)}\n   clicked ${s(a.click)}  →  ${s(b.click)}`);
  // Opened afresh: the calls that come a trip later than before, or are asked for over half a second later against the first answer.
  const first = (w) => Math.min(...Object.values(w.ended ?? {}).map(([, , end]) => end));
  for (const [call, [depth, start]] of Object.entries(b.open.ended ?? {})) {
    const old = a.open.ended?.[call]; if (!old) { console.log(`     opened, new: ${call.slice(0, 110)} trip ${depth}, asked at ${start}`); continue; }
    if (depth > old[0] || start - first(b.open) > old[1] - first(a.open) + 500) console.log(`     opened, later: ${call.slice(0, 110)} trip ${old[0]} → ${depth}, asked ${old[1] - first(a.open)} → ${start - first(b.open)} ms after the first answer`);
  }
  if (/\d|ZZ|[A-Z]{3}/.test(route)) b.click.waves.slice(1).forEach((w, i) => console.log(`     trip ${i + 2}: ${w.map((x) => x.slice(0, 110)).join(" | ").slice(0, 1500)}`));
}
console.log(`average of ${n}: opened ${Math.round(sum.open[0] / n)} → ${Math.round(sum.open[1] / n)} ms, ${(sum.trips[0] / n).toFixed(2)} → ${(sum.trips[1] / n).toFixed(2)} trips; clicked ${Math.round(sum.click[0] / n)} → ${Math.round(sum.click[1] / n)} ms, ${(sum.trips[2] / n).toFixed(2)} → ${(sum.trips[3] / n).toFixed(2)} trips`);
