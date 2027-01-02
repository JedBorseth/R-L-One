// trips.ts: how many trips to the database, one after another, each page's reads take. Copied into apps/server/ and run there:
//   DATABASE_URL=… node .trips.ts <the --out file of waves.mjs> [--calls REGEX] [--top N] [--json FILE]
// Every answer from the database is held back LATENCY ms, so the time a call takes says how long its chain is.
import { readFileSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import * as PgClient from "@effect/sql-pg/PgClient";
import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import { HYPERDRIVE_CLIENT } from "./src/databaseClient.ts";
import { RpcHandlers } from "./src/handlers.ts";
import { testLayer } from "./test/support.ts";

const arg = (name: string, other: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? other : (process.argv[i + 1] ?? other);
};
const LATENCY = Number(arg("latency", "40"));
const only = new RegExp(arg("calls", "."));

// A proxy in front of Postgres that knows when each statement was sent and answered.
interface Sent { readonly sql: Array<string>; readonly at: number; end: number }
let log: Array<Sent> = [];
const to = new URL(process.env.DATABASE_URL!);
const server = createServer((client: Socket) => {
  const db = connect(Number(to.port || 5432), to.hostname);
  client.setNoDelay(true); db.setNoDelay(true);
  let started = false, out = Buffer.alloc(0), back = Buffer.alloc(0), sql: Array<string> = [];
  const waiting: Array<Sent> = [];
  client.on("data", (d: Buffer) => {
    db.write(d);
    out = Buffer.concat([out, d]);
    for (;;) {
      if (!started) {
        if (out.length < 8) break;
        const len = out.readInt32BE(0), code = out.readInt32BE(4);
        if (out.length < len) break;
        out = out.subarray(len);
        if (code === 196608) started = true;
        continue;
      }
      if (out.length < 5) break;
      const len = out.readInt32BE(1) + 1;
      if (out.length < len) break;
      const type = String.fromCharCode(out[0]!), body = out.subarray(5, len);
      if (type === "P") { const from = body.indexOf(0) + 1; sql.push(body.subarray(from, body.indexOf(0, from)).toString()); }
      if (type === "Q") sql.push(body.subarray(0, body.indexOf(0)).toString());
      if (type === "S" || type === "Q") { const s = { sql, at: performance.now(), end: Number.POSITIVE_INFINITY }; sql = []; waiting.push(s); log.push(s); }
      out = out.subarray(len);
    }
  });
  db.on("data", (d: Buffer) => {
    setTimeout(() => {
      client.write(d);
      back = Buffer.concat([back, d]);
      while (back.length >= 5) {
        const len = back.readInt32BE(1) + 1;
        if (back.length < len) break;
        if (back[0] === 90) { const s = waiting.shift(); if (s) s.end = performance.now(); }
        back = back.subarray(len);
      }
    }, LATENCY);
  });
  const end = () => { client.destroy(); db.destroy(); };
  client.on("close", end); db.on("close", end); client.on("error", end); db.on("error", end);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
const through = new URL(process.env.DATABASE_URL!);
through.hostname = "127.0.0.1";
through.port = String((server.address() as { port: number }).port);

/** The statements in order, each with how many had to be answered one after another before it could go. */
const chained = (sent: ReadonlyArray<Sent>) => {
  const all = sent.filter((s) => s.sql.length > 0).sort((a, b) => a.at - b.at).map((s) => ({ ...s, depth: 1 }));
  for (const s of all) s.depth = 1 + Math.max(0, ...all.filter((o) => o.end <= s.at + 1).map((o) => o.depth));
  return all;
};

interface Page { route: string; open?: { waves: Array<Array<string>> }; click?: { waves: Array<Array<string>> } }
const pages: Array<Page> = JSON.parse(readFileSync(process.argv[2]!, "utf8"));
const usedOn = new Map<string, Set<string>>();
for (const p of pages) for (const way of [p.open, p.click]) for (const wave of way?.waves ?? []) for (const c of wave) {
  usedOn.set(c, (usedOn.get(c) ?? new Set()).add(p.route));
}

const program = Effect.gen(function* () {
  const client = (yield* RpcTest.makeClient(RlOneRpcs, { flatten: true })) as unknown as (tag: string, payload: unknown) => Effect.Effect<unknown, unknown>;
  const run = (call: string) => {
    const space = call.indexOf(" "), tag = call.slice(0, space);
    const rpc = RlOneRpcs.requests.get(tag as never) as unknown as { payloadSchema: Schema.Top } | undefined;
    if (rpc === undefined) return Effect.succeed("the website answers it itself");
    return Schema.decodeUnknownEffect(Schema.toCodecJson(rpc.payloadSchema) as never)(JSON.parse(call.slice(space + 1) || "null")).pipe(
      Effect.flatMap((payload) => client(tag, payload)),
      Effect.matchCause({ onSuccess: () => "ok", onFailure: (c) => String(c).slice(0, 120) }),
    ) as Effect.Effect<string>;
  };
  const timed = (calls: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      log = [];
      const t = performance.now();
      const said = yield* Effect.all(calls.map(run), { concurrency: "unbounded" });
      return { ms: performance.now() - t, said, sent: chained(log) };
    });
  const alone = new Map<string, { depth: number; statements: number; ms: number; said: string; chain: Array<[number, string]> }>();
  for (const call of [...usedOn.keys()].filter((c) => only.test(c)).sort()) {
    yield* run(call);
    const { ms, said, sent } = yield* timed([call]);
    alone.set(call, { depth: Math.max(0, ...sent.map((s) => s.depth)), statements: sent.length, ms, said: said[0]!, chain: sent.map((s) => [s.depth, s.sql.join(" ;; ").replace(/\s+/g, " ").trim()]) });
  }
  return alone;
});

// One pool for all the calls, warm after the first time each is run: the worker's own client opens one for each call, and
// waiting for its connections would make statements asked for side by side look like a chain.
const sql = PgClient.layer({ url: Redacted.make(through.toString()), ...HYPERDRIVE_CLIENT, maxConnections: 30, minConnections: 12 });
type Alone = Map<string, { depth: number; statements: number; ms: number; said: string; chain: Array<[number, string]> }>;
const alone = await Effect.runPromise(program.pipe(Effect.provide(testLayer(RpcHandlers as never, sql as never) as Layer.Layer<never>), Effect.scoped) as Effect.Effect<Alone>);
server.close();

const byTag = new Map<string, { depth: number; statements: number; ms: number; pages: Set<string>; call: string; said: string }>();
for (const [call, r] of alone) {
  const tag = call.slice(0, call.indexOf(" ")), had = byTag.get(tag);
  const on = new Set([...(had?.pages ?? []), ...usedOn.get(call)!]);
  byTag.set(tag, had && had.depth >= r.depth ? { ...had, pages: on } : { depth: r.depth, statements: r.statements, ms: r.ms, said: r.said, call, pages: on });
}
console.log("trips statements ms(without the waiting) pages  call");
for (const [tag, r] of [...byTag].sort((a, b) => b[1].depth - a[1].depth || b[1].pages.size - a[1].pages.size).slice(0, Number(arg("top", "400"))))
  console.log(`${String(r.depth).padStart(3)} ${String(r.statements).padStart(4)} ${(r.ms - r.depth * LATENCY).toFixed(0).padStart(5)} ${String(r.pages.size).padStart(4)}  ${tag}${r.said === "ok" ? "" : `  !! ${r.said}`}  ${[...r.pages].slice(0, 3).join(" ")}`);
const depthOf = (calls: ReadonlyArray<string>) => Math.max(0, ...calls.map((c) => alone.get(c)?.depth ?? 0));
console.log("\npage: trips one after another (each step of its calls: the longest chain in it, and whose)");
const lines = pages.flatMap((p) => (["open", "click"] as const).map((way) => {
  const steps = (p[way]?.waves ?? []).map((calls) => { const most = depthOf(calls); return { most, whose: [...new Set(calls.filter((c) => alone.get(c)?.depth === most).map((c) => c.slice(0, c.indexOf(" "))))] }; });
  return { total: steps.reduce((n, s) => n + s.most, 0), text: `${`${p.route} ${way}`.padEnd(40)} ${steps.map((s) => `${s.most} ${s.whose.slice(0, 3).join(",")}${s.whose.length > 3 ? ` +${s.whose.length - 3}` : ""}`).join(" | ")}` };
}));
for (const { total, text } of lines.sort((a, b) => b.total - a.total)) console.log(`${String(total).padStart(3)}  ${text}`);
const chains = Number(arg("chains", "99"));
if (chains < 99 || only.source !== ".") for (const [tag, r] of [...byTag].sort((a, b) => b[1].depth - a[1].depth)) {
  if (chains < 99 && r.depth < chains) continue;
  console.log(`\n### ${tag} ${r.call.slice(tag.length + 1, tag.length + 160)}  ${r.depth} trips, ${r.statements} statements ${r.said === "ok" ? "" : r.said}`);
  for (const [depth, text] of alone.get(r.call)!.chain) console.log(`${String(depth).padStart(3)} ${text.replace(/(SELECT .{60}).*?( FROM )/i, "$1 …$2").slice(0, 190)}`);
}
process.exit(0);
