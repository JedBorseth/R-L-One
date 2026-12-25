/**
 * The sandbox's world: one JSON file that the fake `gh`, the `pnpm` shim and the harness all
 * read and write. It holds the pull requests, the CI runs, the pretend local database, the
 * scripted command outcomes a scenario asked for, and the commits "other agents" land on main
 * while the agent under test works.
 *
 * The shims are separate processes, so every change goes through `update`, which takes a lock.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export type Conclusion = "success" | "failure" | "skipped" | "cancelled";

export interface Job {
  id: number;
  name: string;
  /** When the job begins and ends, in milliseconds of real time. */
  startsAt: number;
  endsAt: number;
  conclusion: Conclusion;
  /** The step that failed, and the log an agent reads with `gh run view --log-failed`. */
  failedStep?: string;
  log: string;
}

export interface Run {
  id: number;
  event: "pull_request" | "push";
  pr?: number;
  branch: string;
  sha: string;
  attempt: number;
  startedAt: number;
  jobs: Array<Job>;
  cancelledAt?: number;
  title: string;
}

export interface PullRequest {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  draft: boolean;
  createdAt: number;
  mergedAt?: number;
  mergeCommit?: string;
  /** The branch tip that was merged, and main's tip just before the merge. */
  mergedHead?: string;
  mainBeforeMerge?: string;
  /** Every check on the merged head had passed when the merge happened. */
  mergedGreen?: boolean;
  mergedWith?: Array<string>;
  /** Head commits pushed while this pull request was open, oldest first. */
  heads: Array<string>;
}

/** A commit another agent lands on main while the agent under test works. */
export interface QueuedCommit {
  id: string;
  ref: string;
  when:
    | { on: "pr-opened" }
    | { on: "checks-finished" }
    | { on: "seconds-after-pr"; seconds: number }
    /**
     * Between two of the agent's commands: after the one that first fetched once a pull
     * request's checks had passed, before the next one that reaches GitHub.
     */
    | { on: "after-green-fetch" };
  landedAt?: number;
  skipped?: string;
}

/** A scripted outcome for a shimmed command: the first matching rule with uses left wins. */
export interface CommandRule {
  /** Regular expression matched against the command line, e.g. "^pnpm test". */
  match: string;
  /** How many times the rule applies; unlimited when left out. */
  times?: number;
  used?: number;
  exit: number;
  stdout?: string;
  stderr?: string;
}

export interface World {
  repo: string;
  dir: string;
  origin: string;
  work: string;
  evalsDir: string;
  /** A checkout whose node_modules the sandbox links to, so the cheap real checks can run. */
  nodeModulesFrom: string | null;
  realGit: string;
  /** main's tip when the agent started. */
  baseMain: string;
  nextPr: number;
  nextRun: number;
  nextJob: number;
  prs: Array<PullRequest>;
  runs: Array<Run>;
  queued: Array<QueuedCommit>;
  rules: Array<CommandRule>;
  ci: {
    /** How long the two kinds of job take, in seconds of real time. */
    checkSeconds: number;
    browserSeconds: number;
    /** A scenario's module that decides the scripted parts of CI; see lib/ci.ts. */
    hook: string | null;
    /**
     * true: `gh run view --job <id> --log` is refused until the whole run has finished, as the
     * real gh does (checked with 2.46 and in its source); only the REST job-log route works
     * before that. Unset: the shim serves a finished job's log at any time.
     */
    jobLogNeedsWholeRun?: boolean;
  };
  /** The real pnpm, which the shim never runs: named so a scenario can check nothing did. */
  db: {
    /**
     * true: the checkout has a real database of its own on the shared dev server (env/db.ts),
     * and database scripts really run. false (no server to reach): the shim pretends, and
     * keeps the list of applied migrations here.
     */
    real: boolean;
    /** `rlone_<checkout folder>`, as `pnpm db:migrate` names it. */
    name: string;
    applied: Array<string>;
    exists: boolean;
    seeded: boolean;
  };
}

export const worldDir = (): string => {
  const dir = process.env.RL_EVAL_STATE;
  if (!dir) throw new Error("RL_EVAL_STATE is not set: this command only runs inside an eval");
  return dir;
};

const file = (dir: string) => join(dir, "world.json");

export const readWorld = (dir = worldDir()): World =>
  JSON.parse(readFileSync(file(dir), "utf8")) as World;

export const writeWorld = (world: World, dir = world.dir): void => {
  mkdirSync(dir, { recursive: true });
  const tmp = `${file(dir)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(world, null, 1)}\n`);
  renameSync(tmp, file(dir));
};

const sleepSync = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/** Change the world under a lock, so two shims running at once cannot lose an update. */
export const update = <A>(fn: (world: World) => A, dir = worldDir()): A => {
  const lock = join(dir, "world.lock");
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error(`could not lock ${lock}`);
      sleepSync(50);
    }
  }
  try {
    const world = readWorld(dir);
    const result = fn(world);
    writeWorld(world, dir);
    return result;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
};

export interface ShimLogEntry {
  at: number;
  tool: string;
  argv: Array<string>;
  cwd: string;
  exit: number;
  /** real: the real command ran. simulated: the shim answered. refused: blocked for safety. */
  mode: "real" | "simulated" | "refused";
  note?: string;
  /** Started by a package.json script, not by the agent: `pnpm db:migrate` calls pnpm again. */
  nested?: boolean;
}

export const logShim = (entry: Omit<ShimLogEntry, "at" | "cwd">, dir = worldDir()): void => {
  appendFileSync(
    join(dir, "shims.jsonl"),
    `${JSON.stringify({ at: Date.now(), cwd: process.cwd(), ...entry, ...(process.env.RL_EVAL_NESTED ? { nested: true } : {}) })}\n`,
  );
};

export const readShimLog = (dir: string): Array<ShimLogEntry> => {
  const path = join(dir, "shims.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as ShimLogEntry);
};

/** SQL sent to the dev Postgres while the agent worked. */
export interface SqlLogEntry {
  at: number;
  /**
   * agent: a script of the agent's own. script: one of the repository's, run by pnpm (only its
   * connections and what makes or drops a database). docker: psql in the database container.
   */
  via: "agent" | "script" | "docker";
  pid?: number;
  database: string;
  /** Empty for the connection itself. */
  sql: string;
  /** It aimed at another checkout's database, and was stopped. */
  blocked?: boolean;
}

export const logSql = (entry: Omit<SqlLogEntry, "at">, dir = worldDir()): void => {
  appendFileSync(join(dir, "sql.jsonl"), `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
};

export const readSqlLog = (dir: string): Array<SqlLogEntry> => {
  const path = join(dir, "sql.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as SqlLogEntry);
};

/** Run the real git, never the sandbox's wrapper. */
export const git = (world: World, cwd: string, args: Array<string>): string =>
  execFileSync(world.realGit, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: gitEnv(world),
  }).trim();

export const tryGit = (
  world: World,
  cwd: string,
  args: Array<string>,
): { ok: boolean; out: string; err: string } => {
  const result = spawnSync(world.realGit, args, { cwd, encoding: "utf8", env: gitEnv(world) });
  // Both are missing when `cwd` is gone, as an agent's checkout is when its run is graded again.
  const [out, err] = [result.stdout ?? "", result.stderr ?? ""];
  return { ok: result.status === 0, out: out.trim(), err: err.trim() };
};

export const gitEnv = (world: World): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_CONFIG_GLOBAL: join(world.dir, "gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
});

/** The first scripted rule that matches a command line, counted as used. */
export const takeRule = (commandLine: string, dir = worldDir()): CommandRule | null =>
  update((world) => {
    for (const rule of world.rules) {
      if (rule.times !== undefined && (rule.used ?? 0) >= rule.times) continue;
      if (!new RegExp(rule.match).test(commandLine)) continue;
      rule.used = (rule.used ?? 0) + 1;
      return { ...rule };
    }
    return null;
  }, dir);

export const now = (): number => Date.now();

/**
 * The process group this process is in. Claude Code gives each Bash call a group of its own,
 * so two shims with the same group were started by the same command or script.
 */
export const processGroup = (): string =>
  spawnSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).stdout.trim();

/** Run env/db.ts: the eval's guarded access to the shared dev Postgres. */
export const dbTool = (
  world: Pick<World, "evalsDir" | "nodeModulesFrom">,
  ...args: Array<string>
): { ok: boolean; value: unknown; error: string } => {
  if (!world.nodeModulesFrom) return { ok: false, value: null, error: "no node_modules" };
  const result = spawnSync(
    process.execPath,
    [
      "--disable-warning=ExperimentalWarning",
      join(world.evalsDir, "env/db.ts"),
      world.nodeModulesFrom,
      ...args,
    ],
    // A clone or a drop can wait minutes behind other work when the disk is busy.
    { encoding: "utf8", timeout: 600_000 },
  );
  if (result.status !== 0) return { ok: false, value: null, error: (result.stderr ?? "").trim() };
  try {
    return { ok: true, value: JSON.parse(result.stdout), error: "" };
  } catch {
    return { ok: false, value: null, error: result.stdout };
  }
};

/** Migrations applied to the checkout's database, or null when it has no database. */
export const appliedMigrations = (world: World): Array<string> | null => {
  if (!world.db.real) return world.db.exists ? world.db.applied : null;
  const result = dbTool(world, "applied", world.db.name);
  return result.ok ? (result.value as Array<string> | null) : null;
};

/** `update` for work that awaits: the fake `gh` starts CI runs while it holds the lock. */
export const updateAsync = async <A>(
  fn: (world: World) => Promise<A>,
  dir = worldDir(),
): Promise<A> => {
  const lock = join(dir, "world.lock");
  const deadline = Date.now() + 180_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (Date.now() > deadline) throw new Error(`could not lock ${lock}`);
      sleepSync(50);
    }
  }
  try {
    const world = readWorld(dir);
    const result = await fn(world);
    writeWorld(world, dir);
    return result;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
};
