// dump-db.mjs <DATABASE_URL> <out.json>            writes down every row of every table, in a fixed order
// dump-db.mjs --diff <a.json> <b.json> [--same c.json]  what differs between two of them, table by table.
//   --same: a second dump of the same code as a.json. What already differs between those two (the clock, a random
//   token) is left out of the comparison, and said.
// For the demo data: seed a fresh database with the old code and one with the new, dump both, compare.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const args = process.argv.slice(2);
if (args[0] !== "--diff") {
  const [url, out] = args;
  const require = createRequire(`${process.cwd()}/apps/server/`);
  const { Client } = require("pg");
  const db = new Client({ connectionString: url }); await db.connect();
  // Everything as text, as Postgres writes it: nothing rounds or moves to another time zone on the way.
  await db.query("SET timezone = 'UTC'");
  const { rows: columns } = await db.query(`SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' ORDER BY 1, c.ordinal_position`);
  const tables = Map.groupBy(columns, (x) => x.t), dump = {};
  for (const [t, cs] of tables) {
    const names = cs.map((x) => x.c), list = names.map((c) => `"${c}"::text AS "${c}"`).join(", ");
    const { rows } = await db.query(`SELECT ${list} FROM "${t}"`);
    dump[t] = rows.map((r) => names.map((c) => r[c])).sort((a, b) => key(names, a, names).localeCompare(key(names, b, names)));
    dump[t] = { names, rows: dump[t] };
  }
  writeFileSync(out, JSON.stringify(dump)); await db.end();
  const n = Object.values(dump).reduce((s, t) => s + t.rows.length, 0);
  console.log(`${Object.keys(dump).length} tables, ${n} rows`); process.exit(0);
}
/** By its id when it has one, else by everything in it. */
function key(names, row) { const i = names.indexOf("id"); return i >= 0 ? String(row[i]).padStart(12, "0") : row.join("\u0001"); }
const at = args.indexOf("--same"), read = (f) => JSON.parse(readFileSync(f, "utf8"));
const a = read(args[1]), b = read(args[2]), c = at > 0 ? read(args[at + 1]) : undefined;
// A column that isn't the same twice with the same code says nothing about the new one.
const loose = new Set();
if (c) for (const [t, x] of Object.entries(a)) { const y = c[t]; if (!y || x.rows.length !== y.rows.length) { loose.add(`${t}.*`); continue; }
  x.names.forEach((name, i) => { if (x.rows.some((r, n) => r[i] !== y.rows[n][i])) loose.add(`${t}.${name}`); }); }
if (loose.size) console.log(`Not the same twice with the same code, so not compared: ${[...loose].join(", ")}`);
let bad = 0;
for (const t of new Set([...Object.keys(a), ...Object.keys(b)])) {
  const x = a[t], y = b[t];
  if (!x || !y) { bad++; console.log(`${t}: only in the ${x ? "first" : "second"}`); continue; }
  if (x.rows.length !== y.rows.length) { bad++; console.log(`${t}: ${x.rows.length} rows, now ${y.rows.length}`); if (loose.has(`${t}.*`)) console.log("  (its number of rows also changes by itself)"); continue; }
  // The same rows numbered in another order (a log of what each statement wrote, with two of them swapped) are the
  // same rows: compared by what they say, without their number.
  const fixed = x.names.flatMap((name, i) => (name === "id" || loose.has(`${t}.${name}`) ? [] : [i]));
  const said = (rows) => rows.map((r) => fixed.map((i) => r[i]).join("\u0001")).sort();
  if (!loose.has(`${t}.*`) && fixed.length && fixed.some((i) => x.rows.some((r, n) => r[i] !== y.rows[n][i])) && said(x.rows).join("\u0002") === said(y.rows).join("\u0002")) {
    console.log(`${t}: the same ${x.rows.length} rows, numbered in another order (compared by ${fixed.map((i) => x.names[i]).join(", ")})`); continue; }
  for (const [i, name] of x.names.entries()) {
    if (loose.has(`${t}.${name}`) || loose.has(`${t}.*`)) continue;
    const rows = x.rows.flatMap((r, n) => (r[i] !== y.rows[n][i] ? [n] : []));
    if (rows.length) { bad++; console.log(`${t}.${name}: ${rows.length} of ${x.rows.length} differ, e.g. ${JSON.stringify(x.rows[rows[0]][i])?.slice(0, 90)} → ${JSON.stringify(y.rows[rows[0]][i])?.slice(0, 90)}`); }
  }
}
console.log(bad ? `${bad} differences` : `The same: ${Object.keys(a).length} tables, ${Object.values(a).reduce((s, x) => s + x.rows.length, 0)} rows.`); process.exit(bad ? 1 : 0);
