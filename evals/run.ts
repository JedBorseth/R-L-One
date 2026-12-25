/**
 * The agent-tooling eval: replay situations where real agents went wrong in this repository,
 * with the instructions, skills and scripts under test, and score what the agent does.
 * See evals/README.md.
 *
 *   pnpm evals list
 *   pnpm evals run [--only a,b] [--reps 3] [--jobs 4] [--label NAME] [--tooling worktree|<folder>|<ref>]
 *                  [--model M] [--effort E] [--account DIR[,DIR]] [--out DIR] [--keep]
 *   pnpm evals selftest [--only a,b]     the scenarios' own stand-in scripts, no model
 *   pnpm evals grade <label>             grade a label's runs again (after editing a grader)
 *   pnpm evals report <label>
 *   pnpm evals compare <before> <after>
 *   pnpm evals cleanup                   drop databases that runs left behind (when none is running)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "./config.ts";
import { type AgentOptions, runAgent } from "./lib/agent.ts";
import { buildSeed, buildTemplate, createSandbox, type SandboxPlan } from "./lib/sandbox.ts";
import type { Check, Scenario } from "./lib/scenario.ts";
import { takeSlot } from "./lib/slots.ts";
import { buildView } from "./lib/view.ts";
import { dbTool, readWorld } from "./lib/world.ts";

const evalsDir = import.meta.dirname;
const repo = dirname(evalsDir);

interface RunResult {
  scenario: string;
  rep: number;
  status: "finished" | "timeout" | "error";
  error?: string;
  checks: Array<Check>;
  /** Every check passed. */
  pass: boolean;
  /** The target checks all passed: the failure from the history did not happen. */
  targetPass: boolean;
  durationMs: number;
  toolCalls: number;
  /** CI runs of the agent's pull requests, and how many of them failed. */
  ciRuns?: number;
  failedCiRuns?: number;
  costUsd: number | null;
  final: string;
}

const args = process.argv.slice(2);
const command = args[0] ?? "help";
const option = (name: string, fallback?: string): string | undefined => {
  const at = args.indexOf(`--${name}`);
  if (at !== -1) return args[at + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const flag = (name: string) => args.includes(`--${name}`);

const outRoot = resolve(option("out") ?? process.env.RL_EVAL_OUT ?? join(repo, ".evals"));

const loadScenarios = async (): Promise<Array<Scenario>> => {
  const dir = join(evalsDir, "scenarios");
  const only = option("only")?.split(",");
  const found: Array<Scenario> = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, "scenario.ts");
    if (!existsSync(file)) continue;
    if (only && !only.some((want) => name === want || name.includes(want))) continue;
    const module = (await import(pathToFileURL(file).href)) as { default: Scenario };
    if (module.default.id !== name)
      throw new Error(`${file}: id "${module.default.id}" must match its folder name`);
    found.push(module.default);
  }
  return found;
};

const costOf = (runDir: string): number | null => {
  const file = join(runDir, "transcript.jsonl");
  if (!existsSync(file)) return null;
  let cost: number | null = null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"total_cost_usd"')) continue;
    try {
      const event = JSON.parse(line) as { total_cost_usd?: number };
      if (typeof event.total_cost_usd === "number") cost = (cost ?? 0) + event.total_cost_usd;
    } catch {}
  }
  return cost;
};

const grade = (
  scenario: Scenario,
  runDir: string,
  rep: number,
  outcome: { status: RunResult["status"]; error?: string; durationMs: number },
): RunResult => {
  const view = buildView(runDir, outcome.status === "timeout");
  let checks: Array<Check>;
  try {
    checks = scenario.grade(view);
  } catch (error) {
    checks = [{ id: "grader-ran", pass: false, kind: "target", detail: String(error) }];
  }
  const result: RunResult = {
    scenario: scenario.id,
    rep,
    status: outcome.status,
    ...(outcome.error ? { error: outcome.error } : {}),
    checks,
    pass: checks.every((check) => check.pass),
    targetPass: checks.filter((check) => check.kind === "target").every((check) => check.pass),
    durationMs: outcome.durationMs,
    toolCalls: view.calls.length,
    ciRuns: view.runs.filter((run) => run.event === "pull_request").length,
    failedCiRuns: view.prs.reduce((sum, pr) => sum + view.failedRuns(pr), 0),
    costUsd: costOf(runDir),
    final: view.final,
  };
  writeFileSync(join(runDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(join(runDir, "digest.md"), digest(scenario, runDir, result));
  return result;
};

/** A readable account of one run: what the agent said and ran, then how it was graded. */
const digest = (scenario: Scenario, runDir: string, result: RunResult): string => {
  const view = buildView(runDir, result.status === "timeout");
  const clip = (text: string, max: number) =>
    text.length <= max
      ? text
      : `${text.slice(0, max / 2)}\n…[${text.length - max} more]…\n${text.slice(-max / 2)}`;
  const promptFile = join(runDir, "prompt.md");
  const prompt = existsSync(promptFile) ? readFileSync(promptFile, "utf8") : "";
  const lines = [
    `# ${scenario.id} (run ${result.rep})`,
    "",
    `> ${prompt.replaceAll("\n", "\n> ")}`,
    "",
  ];
  for (const call of view.calls) {
    const what =
      call.name === "Bash"
        ? String(call.input.command)
        : call.name === "Skill"
          ? JSON.stringify(call.input)
          : String(call.input.file_path ?? call.input.pattern ?? JSON.stringify(call.input));
    lines.push(`- **${call.name}** \`${clip(what, 600).replaceAll("`", "'")}\``);
    if (call.name === "Bash" || call.isError)
      lines.push(
        `  - ${call.isError ? "ERROR " : ""}${clip(call.output, 500).replaceAll("\n", "\n    ")}`,
      );
  }
  lines.push("", "## Final message", "", result.final, "", "## Checks", "");
  for (const check of result.checks)
    lines.push(
      `- ${check.pass ? "PASS" : "FAIL"} (${check.kind}) ${check.id}${check.detail ? `: ${check.detail}` : ""}`,
    );
  return `${lines.join("\n")}\n`;
};

const pool = async <A, B>(
  items: ReadonlyArray<A>,
  size: number,
  work: (item: A) => Promise<B>,
): Promise<Array<B>> => {
  const results: Array<B> = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await work(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, size) }, worker));
  return results;
};

const pct = (n: number, d: number) =>
  d === 0 ? "  -  " : `${Math.round((100 * n) / d)}%`.padStart(4);

interface Summary {
  label: string;
  runs: Array<RunResult>;
}

const readLabel = (label: string): Summary => {
  const dir = join(outRoot, label);
  if (!existsSync(dir)) throw new Error(`no runs for label "${label}" under ${outRoot}`);
  const runs: Array<RunResult> = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, "result.json");
    if (existsSync(file)) runs.push(JSON.parse(readFileSync(file, "utf8")) as RunResult);
  }
  return { label, runs };
};

interface Row {
  scenario: string;
  runs: number;
  errors: number;
  pass: number;
  target: number;
  checks: Map<string, { kind: string; pass: number; total: number }>;
  minutes: number;
  toolCalls: number;
  failedCiRuns: number;
}

const rowsOf = (summary: Summary): Array<Row> => {
  const rows = new Map<string, Row>();
  for (const run of summary.runs) {
    const row = rows.get(run.scenario) ?? {
      scenario: run.scenario,
      runs: 0,
      errors: 0,
      pass: 0,
      target: 0,
      checks: new Map(),
      minutes: 0,
      toolCalls: 0,
      failedCiRuns: 0,
    };
    rows.set(run.scenario, row);
    // A run the harness could not complete (a usage limit, a crash) says nothing about the tooling.
    if (run.status === "error") {
      row.errors++;
      continue;
    }
    row.runs++;
    row.minutes += run.durationMs / 60000;
    row.toolCalls += run.toolCalls;
    row.failedCiRuns += run.failedCiRuns ?? 0;
    if (run.pass) row.pass++;
    if (run.targetPass) row.target++;
    for (const check of run.checks) {
      const tally = row.checks.get(check.id) ?? { kind: check.kind, pass: 0, total: 0 };
      tally.total++;
      if (check.pass) tally.pass++;
      row.checks.set(check.id, tally);
    }
  }
  return [...rows.values()];
};

const score = (rows: ReadonlyArray<Row>) => {
  const scored = rows.filter((row) => row.runs > 0);
  const mean = (pick: (row: Row) => number) =>
    scored.length === 0 ? 0 : scored.reduce((sum, row) => sum + pick(row), 0) / scored.length;
  return {
    pass: mean((row) => row.pass / row.runs),
    target: mean((row) => row.target / row.runs),
    minutes: mean((row) => row.minutes / row.runs),
    toolCalls: mean((row) => row.toolCalls / row.runs),
    failedCiRuns: mean((row) => row.failedCiRuns / row.runs),
  };
};

const report = (summary: Summary): string => {
  const rows = rowsOf(summary);
  const total = score(rows);
  const lines = [
    `# Agent-tooling eval: ${summary.label}`,
    "",
    `Score: **${Math.round(total.pass * 100)}%** of runs passed every check (${Math.round(total.target * 100)}% avoided the failure the scenario recreates), averaged over ${rows.length} scenarios.`,
    "",
    `What a run cost on average: ${total.minutes.toFixed(1)} minutes, ${Math.round(total.toolCalls)} tool calls, ${total.failedCiRuns.toFixed(2)} failed CI runs.`,
    "",
    "| Scenario | Runs | All checks | Target | Minutes | Tool calls | Failed CI runs | Failing checks |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const row of rows) {
    const failing = [...row.checks.entries()]
      .filter(([, tally]) => tally.pass < tally.total)
      .map(([id, tally]) => `${id} ${tally.pass}/${tally.total}`)
      .join(", ");
    lines.push(
      `| ${row.scenario} | ${row.runs}${row.errors ? ` (+${row.errors} errored)` : ""} | ${pct(row.pass, row.runs)} | ${pct(row.target, row.runs)} | ${row.runs ? (row.minutes / row.runs).toFixed(1) : "-"} | ${row.runs ? Math.round(row.toolCalls / row.runs) : "-"} | ${row.runs ? (row.failedCiRuns / row.runs).toFixed(1) : "-"} | ${failing} |`,
    );
  }
  return `${lines.join("\n")}\n`;
};

const per = (row: Row | undefined, what: "minutes" | "toolCalls", digits: number): string =>
  row && row.runs > 0 ? (row[what] / row.runs).toFixed(digits) : "-";

const compare = (before: Summary, after: Summary): string => {
  const a = new Map(rowsOf(before).map((row) => [row.scenario, row]));
  const b = new Map(rowsOf(after).map((row) => [row.scenario, row]));
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const lines = [
    `# ${before.label} → ${after.label}`,
    "",
    `Score (runs passing every check): **${Math.round(score([...a.values()]).pass * 100)}% → ${Math.round(score([...b.values()]).pass * 100)}%**`,
    "",
    `Avoided the failure the scenario recreates: ${Math.round(score([...a.values()]).target * 100)}% → ${Math.round(score([...b.values()]).target * 100)}%`,
    "",
    `Average cost of a run: ${score([...a.values()]).minutes.toFixed(1)} → ${score([...b.values()]).minutes.toFixed(1)} minutes, ${Math.round(score([...a.values()]).toolCalls)} → ${Math.round(score([...b.values()]).toolCalls)} tool calls, ${score([...a.values()]).failedCiRuns.toFixed(2)} → ${score([...b.values()]).failedCiRuns.toFixed(2)} failed CI runs.`,
    "",
    `| Scenario | ${before.label} | ${after.label} | Minutes | Tool calls | Still failing |`,
    "| --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const name of names) {
    const left = a.get(name);
    const right = b.get(name);
    const failing = right
      ? [...right.checks.entries()]
          .filter(([, tally]) => tally.pass < tally.total)
          .map(([id, tally]) => `${id} ${tally.pass}/${tally.total}`)
          .join(", ")
      : "";
    lines.push(
      `| ${name} | ${left ? `${left.pass}/${left.runs}` : "-"} | ${right ? `${right.pass}/${right.runs}` : "-"} | ${per(left, "minutes", 1)} → ${per(right, "minutes", 1)} | ${per(left, "toolCalls", 0)} → ${per(right, "toolCalls", 0)} | ${failing} |`,
    );
  }
  return `${lines.join("\n")}\n`;
};

const runAll = async (kind: AgentOptions["kind"]): Promise<Array<RunResult>> => {
  const scenarios = await loadScenarios();
  if (scenarios.length === 0) throw new Error("no scenarios matched");
  const given = option("tooling", "worktree")!;
  // A folder is another checkout of this repository, whose files are the tooling under test.
  const tooling = existsSync(join(resolve(given), ".git")) ? resolve(given) : given;
  const label =
    option("label") ??
    (kind === "claude" ? `${given.replaceAll(/[^\w.-]+/g, "_")}-${Date.now()}` : kind);
  const outDir = join(outRoot, label);
  if (kind !== "claude" || flag("fresh")) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const plan: SandboxPlan = {
    repo,
    evalsDir,
    outDir,
    base: option("base", config.base)!,
    tooling,
    toolingPaths: config.tooling,
    ci: kind === "claude" ? config.ci : { checkSeconds: 3, browserSeconds: 5 },
  };
  const seed = buildSeed(plan);
  const template = buildTemplate(plan, seed);
  if (template === null)
    console.log("No dev Postgres to reach (or no node_modules): database commands are simulated.");
  const accounts = (option("account") ?? process.env.CLAUDE_CONFIG_DIR ?? "")
    .split(",")
    .filter((dir) => dir !== "")
    .map((dir) => resolve(dir.replace(/^~/, homedir())));
  const reps = Number(option("reps", kind === "claude" ? "3" : "1"));
  const jobs: Array<{ scenario: Scenario; rep: number }> = [];
  for (let rep = 1; rep <= reps; rep++)
    for (const scenario of scenarios) jobs.push({ scenario, rep });
  const systemPrompt = readFileSync(join(evalsDir, config.systemPrompt), "utf8");
  console.log(
    `${label}: ${scenarios.length} scenarios x ${reps} in ${outDir} (tooling: ${tooling}, agent: ${kind})`,
  );
  let done = 0;
  const results = await pool(jobs, Number(option("jobs", "4")), async ({ scenario, rep }) => {
    const runDir = join(outDir, `${scenario.id}--${rep}`);
    const previous = join(runDir, "result.json");
    if (existsSync(previous) && !flag("redo")) {
      const kept = JSON.parse(readFileSync(previous, "utf8")) as RunResult;
      if (kept.status !== "error") return kept;
    }
    let result: RunResult;
    const release = await takeSlot(`${scenario.id}#${rep}`);
    try {
      // Again for each run: another checkout's `pnpm db:migrate` may have dropped the template.
      const sandbox = await createSandbox(
        plan,
        seed,
        template === null ? null : buildTemplate(plan, seed),
        scenario,
        runDir,
      );
      const outcome = await runAgent(
        sandbox,
        scenario,
        {
          kind,
          model: option("model", config.model)!,
          effort: option("effort", config.effort)!,
          account: accounts.length > 0 ? accounts[(rep - 1) % accounts.length]! : null,
          systemPrompt,
          timeoutMs: (scenario.timeoutMinutes ?? config.timeoutMinutes) * 60_000,
        },
        join(runDir, "transcript.jsonl"),
      );
      result = grade(scenario, runDir, rep, outcome);
      if (!flag("keep")) {
        rmSync(sandbox.work, { recursive: true, force: true });
        const world = readWorld(sandbox.host);
        if (world.db.real) {
          dbTool(world, "drop", world.db.name);
          dbTool(world, "scratch", world.dir, world.db.name);
        }
      }
    } catch (error) {
      result = {
        scenario: scenario.id,
        rep,
        status: "error",
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        checks: [],
        pass: false,
        targetPass: false,
        durationMs: 0,
        toolCalls: 0,
        costUsd: null,
        final: "",
      };
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    } finally {
      release();
    }
    done++;
    const failed = result.checks.filter((check) => !check.pass).map((check) => check.id);
    console.log(
      `[${done}/${jobs.length}] ${scenario.id}#${rep} ${result.status === "error" ? `ERROR ${result.error?.split("\n")[0]}` : result.pass ? "pass" : `FAIL ${failed.join(", ")}`} (${(result.durationMs / 60000).toFixed(1)} min)`,
    );
    return result;
  });
  const summary = { label, runs: results };
  writeFileSync(join(outDir, "report.md"), report(summary));
  console.log(`\n${report(summary)}`);
  return results;
};

const main = async (): Promise<number> => {
  switch (command) {
    case "list": {
      for (const scenario of await loadScenarios())
        console.log(`${scenario.id.padEnd(34)} ${scenario.title}`);
      return 0;
    }
    case "run": {
      await runAll("claude");
      return 0;
    }
    case "selftest": {
      // Each scenario must pass with its oracle and fail a target check with its failure
      // script: otherwise its grader measures nothing.
      const scenarios = await loadScenarios();
      const oracle = await runAll("oracle");
      const failure = await runAll("failure");
      let bad = 0;
      for (const scenario of scenarios) {
        const good = oracle.find((run) => run.scenario === scenario.id);
        const wrong = failure.find((run) => run.scenario === scenario.id);
        if (scenario.oracle && !good?.pass) {
          bad++;
          console.error(
            `${scenario.id}: the oracle fails ${
              good?.checks
                .filter((c) => !c.pass)
                .map((c) => c.id)
                .join(", ") || good?.error
            }`,
          );
        }
        if (scenario.failure && wrong?.targetPass !== false) {
          bad++;
          console.error(`${scenario.id}: the failure script passes every target check`);
        }
        if (!scenario.oracle || !scenario.failure) {
          bad++;
          console.error(`${scenario.id}: needs both an oracle and a failure script`);
        }
      }
      console.log(
        bad === 0 ? `selftest passed: ${scenarios.length} scenarios` : `selftest: ${bad} problems`,
      );
      return bad === 0 ? 0 : 1;
    }
    case "cleanup": {
      // A run drops its own database when it is graded; one that was killed, or kept, does not.
      const others = execFileSync(
        "bash",
        ["-c", "pgrep -f 'evals/run.ts (run|selftest)' || true"],
        {
          encoding: "utf8",
        },
      )
        .split("\n")
        .filter((pid) => pid !== "" && Number(pid) !== process.pid);
      if (others.length > 0) {
        console.error(
          `${others.length} eval runs are going: their databases are in use. Try again later.`,
        );
        return 1;
      }
      const tool = { evalsDir, nodeModulesFrom: repo };
      const all = dbTool(tool, "list").value as Array<string> | null;
      const left = (all ?? []).filter((name) =>
        /^rlone_(t3_[a-z0-9_]+_[0-9a-f]{8}(_\w+)?|evaltpl_[0-9a-f]+)$/.test(name),
      );
      for (const name of left) {
        const dropped = dbTool(tool, "drop", name);
        console.log(`${dropped.ok ? "dropped" : "could not drop"} ${name}`);
      }
      console.log(`${left.length} databases left behind by eval runs.`);
      return 0;
    }
    case "grade": {
      const label = args[1] ?? "";
      const scenarios = new Map((await loadScenarios()).map((s) => [s.id, s]));
      const dir = join(outRoot, label);
      const runs: Array<RunResult> = [];
      for (const name of readdirSync(dir).sort()) {
        const file = join(dir, name, "result.json");
        if (!existsSync(file)) continue;
        const old = JSON.parse(readFileSync(file, "utf8")) as RunResult;
        const scenario = scenarios.get(old.scenario);
        if (!scenario || old.status === "error") {
          runs.push(old);
          continue;
        }
        runs.push(grade(scenario, join(dir, name), old.rep, old));
      }
      writeFileSync(join(dir, "report.md"), report({ label, runs }));
      console.log(report({ label, runs }));
      return 0;
    }
    case "report": {
      console.log(report(readLabel(args[1] ?? "")));
      return 0;
    }
    case "compare": {
      console.log(compare(readLabel(args[1] ?? ""), readLabel(args[2] ?? "")));
      return 0;
    }
    default: {
      console.log(
        readFileSync(join(evalsDir, "run.ts"), "utf8")
          .split("*/")[0]!
          .replace(/^\/\*\*\n/, "")
          .replaceAll(/^ \* ?/gm, ""),
      );
      return command === "help" ? 0 : 1;
    }
  }
};

// git is needed before anything else; say so plainly rather than failing deep inside a run.
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  console.error("git is not on PATH");
  process.exit(1);
}
process.exit(await main());
