/**
 * Parity tracker: how far RL One is from doing everything the old system does.
 *
 * The plan lives in data/parity.json, one entry per old-system program (the 192 in
 * data/function_inventory.json). Progress is read from the code, not typed in: an entry's
 * level comes from whether its RPCs are in the contract, its screens exist in apps/web,
 * and its browser tests exist in apps/e2e. "How the old system does it" is found by
 * searching docs/functional/ and docs/screens/ for the program code.
 *
 *   pnpm parity                 summary per area
 *   pnpm parity next [--area A] what to build next, grouped by the next step
 *   pnpm parity show <program>  one program: plan, evidence, gaps, the old system docs
 *   pnpm parity list [--area A] [--plan P] [--level L]
 *   pnpm parity check           validate the tracker against the code (CI runs this)
 *   pnpm parity report          rewrite docs/parity.md
 *
 * Add --json to show, list or next for machine-readable output.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { RlOneRpcs } from "../packages/domain/src/Rpcs.ts";

const ROOT = join(import.meta.dirname, "..");
const TRACKER = "data/parity.json";
const INVENTORY = "data/function_inventory.json";
const REPORT = "docs/parity.md";
const FUNCTIONAL = "docs/functional";
const SCREENS = "docs/screens";
const SERVER_TESTS = "apps/server/test";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

// ---------------------------------------------------------------------------------------
// Schemas

const AREAS = [
  "sales",
  "estimating",
  "production",
  "purchasing",
  "stock",
  "despatch",
  "transport",
  "finance",
  "reports",
  "admin",
] as const;
const Area = Schema.Literals(AREAS);

const PLANS = ["phase-1", "later", "open", "wont-build"] as const;
const Plan = Schema.Literals(PLANS);
type Plan = typeof Plan.Type;

const LEVELS = ["none", "api", "ui", "e2e", "done"] as const;
type Level = (typeof LEVELS)[number];

const Strings = Schema.Array(Schema.String);

const Entry = Schema.Struct({
  area: Area,
  plan: Plan,
  /** Why it is later, open or not being built. */
  why: Schema.optionalKey(Schema.String),
  /** RPC names in the contract that serve this program. */
  rpcs: Schema.optionalKey(Strings),
  /** Route files under apps/web that give staff this program's screen. */
  screens: Schema.optionalKey(Strings),
  /** Playwright files under apps/e2e that test the screens. */
  e2e: Schema.optionalKey(Strings),
  /** What the old system does here that RL One does not yet. Empty means parity. */
  gaps: Schema.optionalKey(Strings),
  notes: Schema.optionalKey(Schema.String),
});
type Entry = typeof Entry.Type;

const Tracker = Schema.Struct({ programs: Schema.Record(Schema.String, Entry) });

const InventoryRow = Schema.Struct({
  section: Schema.String,
  label: Schema.String,
  program: Schema.String,
  status: Schema.String,
  connector_serves: Schema.String,
  note: Schema.String,
});

// ---------------------------------------------------------------------------------------
// Loading

interface Program extends Entry {
  readonly code: string;
  readonly labels: ReadonlyArray<string>;
  readonly sections: ReadonlyArray<string>;
  readonly connector: { status: string; serves: string; note: string };
  readonly level: Level;
}

const levelOf = (e: Entry): Level => {
  if (e.e2e?.length) return e.gaps?.length ? "e2e" : "done";
  if (e.screens?.length) return "ui";
  if (e.rpcs?.length) return "api";
  return "none";
};

const loadInventory = () => {
  const rows = Schema.decodeUnknownSync(Schema.Array(InventoryRow))(JSON.parse(read(INVENTORY)));
  const byCode = new Map<
    string,
    { labels: string[]; sections: string[]; row: typeof InventoryRow.Type }
  >();
  for (const row of rows) {
    const seen = byCode.get(row.program);
    if (seen) {
      if (!seen.labels.includes(row.label)) seen.labels.push(row.label);
      if (!seen.sections.includes(row.section)) seen.sections.push(row.section);
    } else byCode.set(row.program, { labels: [row.label], sections: [row.section], row });
  }
  return byCode;
};

const loadTracker = () => Schema.decodeUnknownSync(Tracker)(JSON.parse(read(TRACKER)));

const contractRpcs = (): ReadonlySet<string> => new Set(RlOneRpcs.requests.keys());

const loadPrograms = (): Program[] => {
  const inventory = loadInventory();
  const tracker = loadTracker();
  const programs: Program[] = [];
  for (const [code, inv] of inventory) {
    const entry = tracker.programs[code];
    if (!entry) continue;
    programs.push({
      ...entry,
      code,
      labels: inv.labels,
      sections: inv.sections,
      connector: {
        status: inv.row.status,
        serves: inv.row.connector_serves,
        note: inv.row.note,
      },
      level: levelOf(entry),
    });
  }
  return programs;
};

// ---------------------------------------------------------------------------------------
// Where the old system's behaviour is written down

interface DocSection {
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
  readonly heading: string;
  readonly text: string;
}

/** Every heading-to-heading chunk of the functional specs. */
const functionalSections = (): DocSection[] => {
  const out: DocSection[] = [];
  for (const file of readdirSync(join(ROOT, FUNCTIONAL)).sort()) {
    if (!file.endsWith(".md")) continue;
    const path = `${FUNCTIONAL}/${file}`;
    const lines = read(path).split("\n");
    let start = -1;
    const flush = (end: number) => {
      if (start < 0) return;
      out.push({
        path,
        line: start + 1,
        endLine: end,
        heading: lines[start]!.replace(/^#+\s*/, ""),
        text: lines.slice(start, end).join("\n"),
      });
    };
    lines.forEach((l, i) => {
      if (/^#{1,4}\s/.test(l)) {
        flush(i);
        start = i;
      }
    });
    flush(lines.length);
  }
  return out;
};

/** Matches the code and its sub-screens (PCKt001 matches PCKt001d, not PCKt0011). */
const codePattern = (code: string) =>
  new RegExp(`(?<![A-Za-z0-9])${code}[a-z]{0,3}(?![A-Za-z0-9])`, "g");
/** Matches the code itself only (PCKt001, not PCKt001d). */
const exactPattern = (code: string) => new RegExp(`(?<![A-Za-z0-9])${code}(?![A-Za-z0-9])`, "g");

interface DocRef {
  readonly path: string;
  readonly line: number;
  readonly endLine?: number;
  readonly title: string;
  readonly mentions: number;
}

/**
 * Sections about the program first: those whose heading or opening "Programs" line names
 * it, then the ones that mention it most (the code itself counts double a sub-screen).
 */
const functionalRefs = (code: string, sections: ReadonlyArray<DocSection>): DocRef[] => {
  const scored = sections.map((s) => {
    const opening = [
      s.heading,
      ...s.text
        .split("\n")
        .slice(1, 6)
        .filter((l) => /\bPrograms?\b/.test(l)),
    ].join("\n");
    const exact = s.text.match(exactPattern(code))?.length ?? 0;
    const any = s.text.match(codePattern(code))?.length ?? 0;
    const rank = exactPattern(code).test(opening) ? 2 : codePattern(code).test(opening) ? 1 : 0;
    return { s, rank, mentions: any, weight: exact * 2 + (any - exact) };
  });
  return scored
    .filter((x) => x.mentions > 0)
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        b.weight - a.weight ||
        a.s.path.localeCompare(b.s.path) ||
        a.s.line - b.s.line,
    )
    .slice(0, 6)
    .map(({ s, mentions }) => ({
      path: s.path,
      line: s.line,
      endLine: s.endLine,
      title: s.heading,
      mentions,
    }));
};

const screenRefs = (code: string, files: ReadonlyArray<{ file: string; text: string }>) => {
  const re = codePattern(code);
  return files
    .map(({ file, text }) => ({
      path: `${SCREENS}/${file}`,
      line: 1,
      title: file.startsWith(code) ? "screen dump" : "mentions it",
      own: file.startsWith(code),
      mentions: text.match(re)?.length ?? 0,
    }))
    .filter((r) => r.own || r.mentions > 0)
    .sort((a, b) => Number(b.own) - Number(a.own) || b.mentions - a.mentions)
    .slice(0, 6)
    .map(({ own: _, ...r }) => r);
};

const screenFiles = () =>
  readdirSync(join(ROOT, SCREENS))
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => ({ file, text: read(`${SCREENS}/${file}`) }));

/** Server test files that mention each RPC by name. */
const rpcTests = (): Map<string, string[]> => {
  const files = readdirSync(join(ROOT, SERVER_TESTS))
    .filter((f) => f.endsWith(".ts"))
    .sort()
    .map((f) => ({ path: `${SERVER_TESTS}/${f}`, text: read(`${SERVER_TESTS}/${f}`) }));
  const out = new Map<string, string[]>();
  for (const rpc of contractRpcs()) {
    const re = new RegExp(`\\b${rpc}\\b`);
    out.set(
      rpc,
      files.filter((f) => re.test(f.text)).map((f) => f.path),
    );
  }
  return out;
};

// ---------------------------------------------------------------------------------------
// Presentation helpers

const NEXT_STEP: Record<Level, string> = {
  none: "build the RPCs (packages/domain + apps/server)",
  api: "build the staff screen (apps/web/src/routes/_staff)",
  ui: "add a browser test (apps/e2e)",
  e2e: "close the gaps",
  done: "nothing: at parity",
};

const label = (p: Program) => p.labels.join(" / ");
const pct = (n: number, d: number) => (d === 0 ? "-" : `${Math.round((n / d) * 100)}%`);
const pad = (s: string, n: number) => s.padEnd(n);

const countBy = <K extends string>(items: ReadonlyArray<Program>, key: (p: Program) => K) => {
  const m = new Map<K, number>();
  for (const p of items) m.set(key(p), (m.get(key(p)) ?? 0) + 1);
  return m;
};

interface Totals {
  total: number;
  inScope: number;
  byPlan: Map<Plan, number>;
  byLevel: Map<Level, number>;
  atLeast: (l: Level) => number;
}

/** Counts levels over everything not marked wont-build. */
const totals = (programs: ReadonlyArray<Program>): Totals => {
  const scope = programs.filter((p) => p.plan !== "wont-build");
  const byLevel = countBy(scope, (p) => p.level);
  return {
    total: programs.length,
    inScope: scope.length,
    byPlan: countBy(programs, (p) => p.plan),
    byLevel,
    atLeast: (l) =>
      LEVELS.slice(LEVELS.indexOf(l)).reduce((n, lv) => n + (byLevel.get(lv) ?? 0), 0),
  };
};

const filterArgs = (args: ReadonlyArray<string>) => {
  const flag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  return {
    area: flag("area"),
    plan: flag("plan"),
    level: flag("level"),
    json: args.includes("--json"),
  };
};

const applyFilters = (programs: Program[], f: ReturnType<typeof filterArgs>) =>
  programs.filter(
    (p) =>
      (!f.area || p.area === f.area) &&
      (!f.plan || p.plan === f.plan) &&
      (!f.level || p.level === f.level),
  );

// ---------------------------------------------------------------------------------------
// Commands

const summary = () => {
  const programs = loadPrograms();
  const t = totals(programs);
  const rpcs = contractRpcs();
  const tests = rpcTests();
  const tested = [...rpcs].filter((r) => (tests.get(r) ?? []).length > 0).length;
  const lines = [
    `RL One parity with the old system: ${t.total} programs, ${t.inScope} in scope (${t.byPlan.get("wont-build") ?? 0} won't be built).`,
    "",
    `  done (screen + browser test, no gaps): ${t.atLeast("done")}/${t.inScope} ${pct(t.atLeast("done"), t.inScope)}`,
    `  browser-tested screen:                 ${t.atLeast("e2e")}/${t.inScope} ${pct(t.atLeast("e2e"), t.inScope)}`,
    `  has a screen:                          ${t.atLeast("ui")}/${t.inScope} ${pct(t.atLeast("ui"), t.inScope)}`,
    `  has an API:                            ${t.atLeast("api")}/${t.inScope} ${pct(t.atLeast("api"), t.inScope)}`,
    "",
    `  plan: ${PLANS.map((p) => `${p} ${t.byPlan.get(p) ?? 0}`).join(", ")}`,
    `  RPCs: ${rpcs.size} in the contract, ${tested} named in a server test`,
    "",
    `${pad("area", 12)}${pad("in scope", 10)}${pad("api+", 7)}${pad("ui+", 7)}${pad("e2e+", 7)}${pad("done", 7)}phase-1 left`,
  ];
  for (const area of AREAS) {
    const ps = programs.filter((p) => p.area === area);
    const a = totals(ps);
    const left = ps.filter((p) => p.plan === "phase-1" && p.level !== "done").length;
    lines.push(
      `${pad(area, 12)}${pad(String(a.inScope), 10)}${pad(String(a.atLeast("api")), 7)}${pad(String(a.atLeast("ui")), 7)}${pad(String(a.atLeast("e2e")), 7)}${pad(String(a.atLeast("done")), 7)}${left}`,
    );
  }
  lines.push(
    "",
    "Next: `pnpm parity next` (what to build), `pnpm parity show <program>` (one program).",
  );
  console.log(lines.join("\n"));
};

const next = (args: ReadonlyArray<string>) => {
  const f = filterArgs(args);
  const todo = applyFilters(loadPrograms(), { ...f, plan: f.plan ?? "phase-1" }).filter(
    (p) => p.level !== "done",
  );
  if (f.json) {
    console.log(
      JSON.stringify(
        todo.map((p) => ({
          program: p.code,
          label: label(p),
          area: p.area,
          level: p.level,
          next: NEXT_STEP[p.level],
          gaps: p.gaps ?? [],
        })),
        null,
        2,
      ),
    );
    return;
  }
  console.log(
    `${todo.length} ${f.plan ?? "phase-1"} programs are not at parity. Ordered by how far along they are.\n`,
  );
  for (const level of [...LEVELS].reverse()) {
    const ps = todo.filter((p) => p.level === level);
    if (ps.length === 0) continue;
    console.log(`## level ${level}: next, ${NEXT_STEP[level]} (${ps.length})`);
    for (const area of AREAS) {
      for (const p of ps.filter((x) => x.area === area)) {
        const gaps = p.gaps?.length ? `, ${p.gaps.length} gap(s)` : "";
        console.log(`  ${pad(p.code, 12)} ${pad(area, 11)} ${label(p)}${gaps}`);
      }
    }
    console.log("");
  }
  console.log("Run `pnpm parity show <program>` for the evidence, gaps and the old system docs.");
};

const list = (args: ReadonlyArray<string>) => {
  const f = filterArgs(args);
  const ps = applyFilters(loadPrograms(), f);
  if (f.json) {
    console.log(
      JSON.stringify(
        ps.map((p) => ({
          program: p.code,
          label: label(p),
          area: p.area,
          plan: p.plan,
          level: p.level,
        })),
        null,
        2,
      ),
    );
    return;
  }
  for (const p of ps) {
    console.log(
      `${pad(p.code, 12)} ${pad(p.area, 11)} ${pad(p.plan, 11)} ${pad(p.level, 5)} ${label(p)}`,
    );
  }
  console.log(`\n${ps.length} programs`);
};

const find = (programs: Program[], query: string) => {
  const q = query.toLowerCase();
  const exact = programs.find((p) => p.code.toLowerCase() === q);
  if (exact) return [exact];
  return programs.filter(
    (p) => p.code.toLowerCase().startsWith(q) || p.labels.some((l) => l.toLowerCase().includes(q)),
  );
};

const show = (args: ReadonlyArray<string>) => {
  const query = args.find((a) => !a.startsWith("--"));
  const json = args.includes("--json");
  if (!query) throw new Error("usage: pnpm parity show <program code or menu label>");
  const programs = loadPrograms();
  const matches = find(programs, query);
  if (matches.length === 0) throw new Error(`no program matches "${query}"`);
  if (matches.length > 1 && !json) {
    console.log(`"${query}" matches ${matches.length} programs:`);
    for (const p of matches) console.log(`  ${pad(p.code, 12)} ${label(p)}`);
    return;
  }
  const sections = functionalSections();
  const screens = screenFiles();
  const rpcs = contractRpcs();
  const tests = rpcTests();
  const details = matches.map((p) => ({
    program: p.code,
    labels: p.labels,
    menu: p.sections,
    area: p.area,
    plan: p.plan,
    why: p.why,
    level: p.level,
    next: p.plan === "wont-build" ? "not being built" : NEXT_STEP[p.level],
    rpcs: (p.rpcs ?? []).map((r) => ({
      name: r,
      inContract: rpcs.has(r),
      serverTests: tests.get(r) ?? [],
    })),
    screens: p.screens ?? [],
    e2e: p.e2e ?? [],
    gaps: p.gaps ?? [],
    notes: p.notes,
    orderline: {
      connector: p.connector,
      functional: functionalRefs(p.code, sections),
      screens: screenRefs(p.code, screens),
    },
  }));
  if (json) {
    console.log(JSON.stringify(details.length === 1 ? details[0] : details, null, 2));
    return;
  }
  for (const d of details) {
    const out = [
      `${d.program}: ${d.labels.join(" / ")}  (menu: ${d.menu.join(", ")})`,
      `  area ${d.area}, plan ${d.plan}, level ${d.level}`,
      ...(d.why ? [`  why: ${d.why}`] : []),
      `  next: ${d.next}`,
      "",
      "RL One",
      ...(d.rpcs.length
        ? d.rpcs.map(
            (r) =>
              `  rpc    ${r.name}${r.inContract ? "" : "  (NOT IN CONTRACT)"}${r.serverTests.length ? `  tested in ${r.serverTests.join(", ")}` : "  (no server test names it)"}`,
          )
        : ["  rpc    none"]),
      ...(d.screens.length ? d.screens.map((s) => `  screen ${s}`) : ["  screen none"]),
      ...(d.e2e.length ? d.e2e.map((s) => `  e2e    ${s}`) : ["  e2e    none"]),
      ...(d.gaps.length
        ? [
            "",
            "Gaps (the old system does this, RL One does not yet)",
            ...d.gaps.map((g) => `  - ${g}`),
          ]
        : []),
      ...(d.notes ? ["", `Notes: ${d.notes}`] : []),
      "",
      "How the old system does it",
      `  connector: ${d.orderline.connector.status}${d.orderline.connector.serves ? `, served by ${d.orderline.connector.serves}` : ""}`,
      ...(d.orderline.connector.note ? [`  ${d.orderline.connector.note}`] : []),
      ...d.orderline.functional.map(
        (r) => `  spec   ${r.path}:${r.line}-${r.endLine}  ${r.title}  (${r.mentions}x)`,
      ),
      ...d.orderline.screens.map((r) => `  screen ${r.path}  ${r.title}`),
      "",
    ];
    console.log(out.join("\n"));
  }
};

// ---------------------------------------------------------------------------------------
// Report and check

const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

const renderReport = (): string => {
  const programs = loadPrograms();
  const t = totals(programs);
  const lines = [
    "# RL One parity with the old system",
    "",
    "Generated by `pnpm parity report` from [data/parity.json](../data/parity.json) and the",
    "code; do not edit by hand. `pnpm parity check` (run in CI) fails when this file is stale.",
    "Agents: run `pnpm parity` instead of reading this file (see",
    "[.agents/skills/parity/SKILL.md](../.agents/skills/parity/SKILL.md)).",
    "",
    "**Level** is read from the code: `none`, `api` (its RPCs are in the contract), `ui` (a",
    "staff screen), `e2e` (a browser test), `done` (browser-tested with no gaps left).",
    "**Plan** is `phase-1`, `later`, `open` (waiting on an owner decision) or `wont-build`.",
    "",
    "| | Programs | Share of in scope |",
    "| --- | ---: | ---: |",
    `| In scope (not \`wont-build\`) | ${t.inScope} of ${t.total} | |`,
    `| Has an API | ${t.atLeast("api")} | ${pct(t.atLeast("api"), t.inScope)} |`,
    `| Has a screen | ${t.atLeast("ui")} | ${pct(t.atLeast("ui"), t.inScope)} |`,
    `| Browser-tested | ${t.atLeast("e2e")} | ${pct(t.atLeast("e2e"), t.inScope)} |`,
    `| Done | ${t.atLeast("done")} | ${pct(t.atLeast("done"), t.inScope)} |`,
    "",
    `Plans: ${PLANS.map((p) => `\`${p}\` ${t.byPlan.get(p) ?? 0}`).join(", ")}.`,
    "",
  ];
  for (const area of AREAS) {
    const ps = programs.filter((p) => p.area === area);
    if (ps.length === 0) continue;
    lines.push(
      `## ${area}`,
      "",
      "| Program | Menu label | Plan | Level | RPCs | Gaps / why |",
      "| --- | --- | --- | --- | ---: | --- |",
    );
    for (const p of ps) {
      const notes = p.gaps?.length ? p.gaps.join("; ") : (p.why ?? "");
      lines.push(
        `| \`${p.code}\` | ${mdCell(label(p))} | \`${p.plan}\` | \`${p.level}\` | ${p.rpcs?.length ?? 0} | ${mdCell(notes)} |`,
      );
    }
    lines.push("");
  }
  return lines.join("\n");
};

const report = () => {
  writeFileSync(join(ROOT, REPORT), renderReport());
  console.log(`wrote ${REPORT}`);
};

const check = () => {
  const errors: string[] = [];
  const inventory = loadInventory();
  const tracker = loadTracker();
  const rpcs = contractRpcs();
  const claimed = new Set<string>();

  for (const code of inventory.keys()) {
    if (!tracker.programs[code])
      errors.push(`${code}: in ${INVENTORY} but has no entry in ${TRACKER}`);
  }
  for (const [code, e] of Object.entries(tracker.programs)) {
    if (!inventory.has(code)) errors.push(`${code}: not an old-system program in ${INVENTORY}`);
    if (e.plan !== "phase-1" && !e.why) errors.push(`${code}: plan ${e.plan} needs a "why"`);
    for (const r of e.rpcs ?? []) {
      claimed.add(r);
      if (!rpcs.has(r)) errors.push(`${code}: rpc ${r} is not in the contract (RlOneRpcs)`);
    }
    for (const f of [...(e.screens ?? []), ...(e.e2e ?? [])]) {
      if (!existsSync(join(ROOT, f))) errors.push(`${code}: file ${f} does not exist`);
    }
    if (e.screens?.some((f) => !f.startsWith("apps/web/src/routes/")))
      errors.push(`${code}: screens must be route files under apps/web/src/routes/`);
    if (e.e2e?.some((f) => !f.startsWith("apps/e2e/tests/")))
      errors.push(`${code}: e2e must be files under apps/e2e/tests/`);
    if (e.e2e?.length && !e.screens?.length) errors.push(`${code}: has e2e tests but no screens`);
    if (e.screens?.length && !e.rpcs?.length) errors.push(`${code}: has screens but no rpcs`);
  }
  for (const r of rpcs) {
    if (!claimed.has(r))
      errors.push(`rpc ${r} serves no program: add it to the "rpcs" of the programs it serves`);
  }
  let stale = false;
  try {
    stale = read(REPORT) !== renderReport();
  } catch {
    stale = true;
  }
  if (stale) errors.push(`${REPORT} is out of date: run \`pnpm parity report\``);

  if (errors.length) {
    console.error(
      `parity check failed (${errors.length}):\n${errors.map((e) => `  ${e}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log(`parity check passed: ${inventory.size} programs, ${rpcs.size} RPCs mapped`);
};

// ---------------------------------------------------------------------------------------

const [command = "summary", ...rest] = process.argv.slice(2);
const commands: Record<string, (args: ReadonlyArray<string>) => void> = {
  summary,
  next,
  list,
  show,
  check,
  report,
};
const run = commands[command];
if (!run) {
  console.error(`unknown command "${command}". Commands: ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
try {
  run(rest);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
