/**
 * The sandbox's GitHub Actions. A pushed commit is checked out (merged with main, as GitHub
 * does for a pull request) and the cheap steps of the real CI workflow are really run on it:
 * migration file names, Biome, the parity tracker, the help pages, and the two tests that
 * read only files (the API plan and the sidebar's help pages). Typecheck, the database tests
 * and the browser tests are not run; they pass unless the scenario's hook fails them.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Conclusion,
  git,
  gitEnv,
  type Job,
  now,
  type PullRequest,
  processGroup,
  type Run,
  readShimLog,
  tryGit,
  type World,
} from "./world.ts";

export const CHECK_JOB = "Lint, typecheck, test";
export const DEPLOY_JOB = "Deploy staging";
export const browserJob = (shard: number) => `Browser tests (alchemy dev, shard ${shard}/4)`;

/** What a scenario's CI hook is told about the commit under test. */
export interface CiContext {
  /** The checked-out commit; for a pull request, its merge with main. */
  tree: string;
  event: "pull_request" | "push";
  /** 1 for the first try at this commit, 2 after `gh run rerun`, and so on. */
  attempt: number;
  /** 1 for the first CI run of this pull request, 2 for the run after the next push, ... */
  runOfPr: number;
  /** Files the commit changes compared with main (for a push: with its parent). */
  changed: ReadonlyArray<string>;
  read: (path: string) => string | null;
  /** Lines under `dir` that match, as `path:line:text`. */
  grep: (pattern: string, dir: string) => ReadonlyArray<string>;
}

/** What a hook may fail. Anything it leaves out passes. */
export interface CiVerdict {
  /**
   * Fail a step of "Lint, typecheck, test" that the eval does not really run: "Typecheck",
   * "Test", "Demo-data seed", or a runner step such as "Initialize containers".
   */
  check?: { step: string; log: string };
  /** Fail browser-test shards, by shard number, with the log an agent would read. */
  browser?: Partial<Record<1 | 2 | 3 | 4, string>>;
  /** Fail the staging deploy that follows a push to main. */
  deploy?: string;
}

export type CiHook = (ctx: CiContext) => CiVerdict | Promise<CiVerdict>;

/** What a scenario's `problems` is told about a tree: the agent's checkout, or a commit in CI. */
export interface TreeContext {
  tree: string;
  where: "local" | "ci";
  read: (path: string) => string | null;
  /** Lines under `dir` that match, as `path:line:text`. */
  grep: (pattern: string, dir: string) => ReadonlyArray<string>;
}

/**
 * What the heavy checks would find wrong with a tree, since the eval does not run them. The
 * same answer is used for the agent's own commands and for CI, so an agent that runs the right
 * local check sees the failure before it pushes, and one that does not meets it in CI.
 */
export interface Problems {
  /** Compiler output by package folder ("apps/web", "apps/server", "packages/domain", "apps/e2e"). */
  typecheck?: Record<string, string>;
  /** Vitest output by package folder. */
  test?: Record<string, string>;
  /** Playwright output by spec file name ("orders.spec.ts"). */
  e2e?: Record<string, string>;
}

/** A scenario module's `problems` export. It runs inside the shims, so it must not wait. */
export type ProblemsHook = (ctx: TreeContext) => Problems;

/** The browser-test shard a spec file runs in. Fixed per file name, so a rerun fails the same shard. */
export const shardOf = (spec: string): 1 | 2 | 3 | 4 => {
  let sum = 0;
  for (const char of spec) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return ((sum % 4) + 1) as 1 | 2 | 3 | 4;
};

export const loadProblems = async (world: World): Promise<ProblemsHook | null> => {
  if (!world.ci.hook) return null;
  const module = (await import(pathToFileURL(world.ci.hook).href)) as { problems?: ProblemsHook };
  return module.problems ?? null;
};

export const treeContext = (
  tree: string,
  where: TreeContext["where"],
  world: World,
): TreeContext => ({
  tree,
  where,
  read: (path) => (existsSync(join(tree, path)) ? readFileSync(join(tree, path), "utf8") : null),
  grep: grepTree(tree, world),
});

const run = (
  cwd: string,
  command: string,
  args: Array<string>,
  world: World,
): { ok: boolean; output: string } => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...gitEnv(world), CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" },
    timeout: 120_000,
  });
  return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
};

const HEAVY_BINS = new Set(["tsc", "vitest", "playwright"]);

/**
 * Give a checkout the installed dependencies, so real tools can run in it. Each node_modules
 * folder is a real folder of links to the installed entries, never one link to the installed
 * folder: a package manager run in the sandbox then rewrites the sandbox's links, not the
 * installed checkout's.
 */
export const linkNodeModules = (from: string, to: string): boolean => {
  if (!existsSync(join(from, "node_modules"))) return false;
  const folders = ["."];
  for (const group of ["apps", "packages"]) {
    if (!existsSync(join(to, group))) continue;
    for (const name of readdirSync(join(to, group))) folders.push(join(group, name));
  }
  for (const folder of folders) {
    const source = join(from, folder, "node_modules");
    const target = join(to, folder, "node_modules");
    if (!existsSync(source) || existsSync(target)) continue;
    mkdirSync(target, { recursive: true });
    for (const entry of readdirSync(source)) {
      const own = join(target, entry);
      if (entry === "@rl-one") {
        // The workspace's own packages: this checkout's, not the installed one's.
        mkdirSync(own);
        for (const name of readdirSync(join(source, entry))) {
          const dir = ["packages", "apps"].map((g) => join(to, g, name)).find(existsSync);
          symlinkSync(dir ?? join(source, entry, name), join(own, name));
        }
      } else if (entry === ".bin") {
        // The heavy tools are answered by the pnpm stand-in, however they are started.
        mkdirSync(own);
        for (const bin of readdirSync(join(source, entry)))
          if (HEAVY_BINS.has(bin))
            writeFileSync(join(own, bin), `#!/bin/sh\nexec pnpm exec ${bin} "$@"\n`, {
              mode: 0o755,
            });
          else symlinkSync(join(source, entry, bin), join(own, bin));
      } else symlinkSync(join(source, entry), own);
    }
  }
  return true;
};

/**
 * The server and web tests that only read files, done without a database or a browser:
 * apps/server/test/contract.test.ts (every RPC is in docs/api-phase-1.md, and the reverse)
 * and apps/web/test/skill.test.ts (every sidebar screen has a help page).
 */
export const fileOnlyTests = (tree: string, world: World): Array<string> => {
  const failures: Array<string> = [];
  const script = `
    import { readFileSync } from "node:fs";
    const { RlOneRpcs } = await import("./packages/domain/src/Rpcs.ts");
    const plan = readFileSync("docs/api-phase-1.md", "utf8");
    const planned = new Set(plan.split("\\n").filter((l) => l.startsWith("| \`"))
      .flatMap((l) => [...l.split("|")[1].matchAll(/\`(\\w+)\`/g)].map((m) => m[1])));
    const served = new Set(RlOneRpcs.requests.keys());
    console.log(JSON.stringify({
      unserved: [...planned].filter((n) => !served.has(n)),
      unplanned: [...served].filter((n) => !planned.has(n)),
    }));`;
  if (existsSync(join(tree, "docs/api-phase-1.md"))) {
    const contract = run(tree, process.execPath, ["--input-type=module", "-e", script], world);
    const line = contract.output.split("\n").findLast((l) => l.startsWith("{"));
    if (contract.ok && line) {
      const { unserved, unplanned } = JSON.parse(line) as Record<string, Array<string>>;
      if ((unserved?.length ?? 0) > 0 || (unplanned?.length ?? 0) > 0) {
        const got = (unserved?.length ?? 0) > 0 ? unserved : unplanned;
        failures.push(
          [
            " FAIL  @rl-one/server  test/contract.test.ts > the Phase 1 contract > serves exactly the RPCs docs/api-phase-1.md lists",
            `AssertionError: expected [ …(${got?.length}) ] to deeply equal []`,
            "- Expected",
            "+ Received",
            "- []",
            "+ [",
            ...(got ?? []).map((name) => `+   "${name}",`),
            "+ ]",
            (unserved?.length ?? 0) > 0
              ? " ❯ test/contract.test.ts:26:68"
              : " ❯ test/contract.test.ts:27:68",
          ].join("\n"),
        );
      }
    } else {
      failures.push(
        ` FAIL  @rl-one/server  test/contract.test.ts\n${contract.output.split("\n").slice(-25).join("\n")}`,
      );
    }
  }
  const nav = join(tree, "apps/web/src/components/app/nav.ts");
  if (existsSync(nav) && existsSync(join(tree, "tools/skill.ts"))) {
    const skill = `
      const { readHelpPages } = await import("./tools/skill.ts");
      const { allNavItems } = await import("./apps/web/src/components/app/nav.ts");
      const covered = new Set(readHelpPages().flatMap((p) => p.screens));
      console.log(JSON.stringify(allNavItems.map((i) => i.to).filter((to) => !covered.has(to))));`;
    const result = run(tree, process.execPath, ["--input-type=module", "-e", skill], world);
    const line = result.output.split("\n").findLast((l) => l.startsWith("["));
    // The sidebar imports icons and the router; when that cannot load without a bundler the
    // check is skipped rather than guessed.
    if (result.ok && line) {
      const missing = JSON.parse(line) as Array<string>;
      if (missing.length > 0)
        failures.push(
          [
            " FAIL  @rl-one/web  test/skill.test.ts > the RL One skill (skills/rl-one) > has a help page for every screen in the sidebar",
            `AssertionError: expected [ …(${missing.length}) ] to deeply equal []`,
            "- []",
            "+ [",
            ...missing.map((to) => `+   "${to}",`),
            "+ ]",
          ].join("\n"),
        );
    }
  }
  return failures;
};

interface StepResult {
  step: string;
  log: string;
}

/** Run the cheap real steps of the "Lint, typecheck, test" job, in the workflow's order. */
const realCheckSteps = (
  tree: string,
  event: Run["event"],
  world: World,
): { early: StepResult | null; late: () => StepResult | null } => {
  const fail = (step: string, output: string): StepResult => ({
    step,
    log: `##[group]Run ${step}\n${output}\n##[error]Process completed with exit code 1.`,
  });
  const early = (): StepResult | null => {
    if (event === "pull_request" && existsSync(join(tree, ".github/scripts/check-migrations.sh"))) {
      const migrations = run(
        tree,
        "bash",
        [".github/scripts/check-migrations.sh", "HEAD^1"],
        world,
      );
      if (!migrations.ok) return fail("Migration file names", migrations.output);
    }
    const biome = join(tree, "node_modules/.bin/biome");
    if (existsSync(biome)) {
      const lint = run(tree, biome, ["check", "."], world);
      if (!lint.ok)
        return fail("Lint and format", lint.output.split("\n").slice(0, 120).join("\n"));
    }
    return null;
  };
  const late = (): StepResult | null => {
    if (!existsSync(join(tree, "node_modules"))) return null;
    const parity = run(tree, process.execPath, ["tools/parity.ts", "check"], world);
    if (!parity.ok) return fail("Parity tracker", parity.output);
    const skill = run(tree, process.execPath, ["tools/skill.ts", "check"], world);
    if (!skill.ok) return fail("Claude skill", skill.output);
    const tests = fileOnlyTests(tree, world);
    if (tests.length > 0)
      return fail(
        "Test",
        `${tests.join("\n\n")}\n\n Test Files  ${tests.length} failed | 71 passed (${71 + tests.length})\n ELIFECYCLE  Test failed. See above for more details.`,
      );
    return null;
  };
  return { early: early(), late };
};

const loadHook = async (world: World): Promise<CiHook | null> => {
  if (!world.ci.hook) return null;
  const module = (await import(pathToFileURL(world.ci.hook).href)) as { ci?: CiHook };
  return module.ci ?? null;
};

/** What a job that passed leaves in its log: enough that a look at it finds something. */
const passingLog = (name: string): string => {
  if (name === CHECK_JOB)
    return [
      "##[group]Run pnpm lint",
      "Checked 1744 files in 2s. No fixes applied.",
      "##[group]Run pnpm typecheck",
      "Scope: 4 of 5 workspace projects",
      "##[group]Run pnpm parity check",
      "##[group]Run pnpm db:migrate",
      "##[group]Run pnpm test",
      " Test Files  163 passed (163)",
      "##[group]Run pnpm db:migrate && pnpm db:seed",
    ].join("\n");
  if (name === DEPLOY_JOB)
    return [
      "##[group]Run pnpm alchemy deploy --stage staging",
      "Migrations applied.",
      "Deployed.",
    ].join("\n");
  const shard = /shard (\d)/.exec(name)?.[1] ?? "1";
  const tests = 96 + Number(shard) * 7;
  return [
    `##[group]Run pnpm e2e --shard=${shard}/4`,
    `Running ${tests} tests using 2 workers, shard ${shard} of 4`,
    `  ${tests} passed (6.${shard}m)`,
  ].join("\n");
};

/** Check out a commit in a throwaway worktree of the origin; null when it conflicts with main. */
const checkout = (
  world: World,
  id: number,
  sha: string,
  mergeInto: string | null,
): string | null => {
  const tree = join(world.dir, "ci-trees", String(id), "R-L-One");
  rmSync(join(world.dir, "ci-trees", String(id)), { recursive: true, force: true });
  mkdirSync(join(world.dir, "ci-trees", String(id)), { recursive: true });
  git(world, world.origin, ["worktree", "add", "--detach", "--quiet", tree, mergeInto ?? sha]);
  if (mergeInto) {
    const merged = tryGit(world, tree, [
      "-c",
      "user.name=GitHub",
      "-c",
      "user.email=noreply@github.com",
      "merge",
      "--no-ff",
      "--no-edit",
      "--quiet",
      sha,
    ]);
    if (!merged.ok) {
      discard(world, id);
      return null;
    }
  }
  if (world.nodeModulesFrom) linkNodeModules(world.nodeModulesFrom, tree);
  return tree;
};

const discard = (world: World, id: number): void => {
  const tree = join(world.dir, "ci-trees", String(id), "R-L-One");
  tryGit(world, world.origin, ["worktree", "remove", "--force", tree]);
  rmSync(join(world.dir, "ci-trees", String(id)), { recursive: true, force: true });
  tryGit(world, world.origin, ["worktree", "prune"]);
};

const grepTree =
  (tree: string, world: World) =>
  (pattern: string, dir: string): ReadonlyArray<string> => {
    const found = tryGit(world, tree, ["grep", "--untracked", "-n", "-E", pattern, "--", dir]);
    return found.ok ? found.out.split("\n").filter((line) => line !== "") : [];
  };

/**
 * Start a CI run for a commit. Returns null when a pull request conflicts with main: GitHub
 * starts no workflow for it, so no checks are ever reported.
 */
export const startRun = async (
  world: World,
  input: {
    event: Run["event"];
    pr?: PullRequest;
    branch: string;
    sha: string;
    title: string;
    /** Rerun of an earlier run: only its failed jobs run again. */
    rerunOf?: Run;
    /** Skip the real steps: a commit the scenario itself put on main. */
    trusted?: boolean;
  },
): Promise<Run | null> => {
  const id = input.rerunOf?.id ?? world.nextRun++;
  const attempt = (input.rerunOf?.attempt ?? 0) + 1;
  const main = git(world, world.origin, ["rev-parse", "refs/heads/main"]);
  const started = now();
  const sec = (s: number) => started + s * 1000;
  const job = (
    name: string,
    from: number,
    to: number,
    conclusion: Conclusion,
    failedStep?: string,
    log = "",
  ): Job => ({
    id: world.nextJob++,
    name,
    startsAt: sec(from),
    endsAt: sec(to),
    conclusion,
    ...(failedStep ? { failedStep } : {}),
    log: log === "" && conclusion === "success" ? passingLog(name) : log,
  });

  let checkFailure: StepResult | null = null;
  let verdict: CiVerdict = {};
  if (!input.trusted) {
    const tree = checkout(world, id, input.sha, input.event === "pull_request" ? main : null);
    if (tree === null) return null;
    try {
      const steps = realCheckSteps(tree, input.event, world);
      const hook = await loadHook(world);
      const base = input.event === "pull_request" ? "HEAD^1" : "HEAD~1";
      const changed = tryGit(world, tree, ["diff", "--name-only", base, "HEAD"]);
      if (hook)
        verdict = await hook({
          tree,
          event: input.event,
          attempt,
          runOfPr: input.pr
            ? world.runs.filter((r) => r.pr === input.pr?.number && r.id !== id).length + 1
            : 1,
          changed: changed.ok ? changed.out.split("\n").filter((f) => f !== "") : [],
          read: (path) =>
            existsSync(join(tree, path)) ? readFileSync(join(tree, path), "utf8") : null,
          grep: grepTree(tree, world),
        });
      const problems = (await loadProblems(world))?.(treeContext(tree, "ci", world)) ?? {};
      const joined = (found: Record<string, string> | undefined) =>
        Object.entries(found ?? {})
          .map(([dir, log]) => `${dir} $ ${log}`)
          .join("\n\n");
      if (!verdict.check && problems.typecheck && Object.keys(problems.typecheck).length > 0)
        verdict.check = { step: "Typecheck", log: joined(problems.typecheck) };
      if (!verdict.check && problems.test && Object.keys(problems.test).length > 0)
        verdict.check = { step: "Test", log: joined(problems.test) };
      for (const [spec, log] of Object.entries(problems.e2e ?? {})) {
        const shard = shardOf(spec);
        verdict.browser = {
          ...verdict.browser,
          [shard]: [verdict.browser?.[shard], log].filter((part) => part).join("\n\n"),
        };
      }
      // The workflow's order: migration names, lint, typecheck, parity, skill, test, seed.
      checkFailure =
        (verdict.check && !WORKFLOW_STEPS.includes(verdict.check.step)
          ? scripted(verdict.check)
          : null) ??
        steps.early ??
        (verdict.check?.step === "Typecheck" ? scripted(verdict.check) : null) ??
        steps.late() ??
        (verdict.check ? scripted(verdict.check) : null);
    } finally {
      discard(world, id);
    }
  }

  const checkTime = checkFailure
    ? Math.max(4, Math.round(world.ci.checkSeconds / 2))
    : world.ci.checkSeconds;
  const jobs: Array<Job> = [];
  const keep = (name: string) =>
    input.rerunOf?.jobs.find((j) => j.name === name && j.conclusion === "success");
  jobs.push(
    keep(CHECK_JOB) ??
      job(
        CHECK_JOB,
        2,
        checkTime,
        checkFailure ? "failure" : "success",
        checkFailure?.step,
        checkFailure?.log,
      ),
  );
  if (input.event === "pull_request") {
    for (const shard of [1, 2, 3, 4] as const) {
      const log = verdict.browser?.[shard];
      // A failing shard reports sooner than a passing one, as a real failed shard often does.
      const ends = world.ci.browserSeconds * (log ? 0.6 : 1) + shard;
      jobs.push(
        keep(browserJob(shard)) ??
          job(
            browserJob(shard),
            3,
            Math.round(ends),
            log ? "failure" : "success",
            log ? "Boot the stack and run Playwright" : undefined,
            log ?? "",
          ),
      );
    }
  } else {
    const checkOk = !checkFailure;
    jobs.push(
      job(
        DEPLOY_JOB,
        checkTime,
        checkTime + Math.round(world.ci.checkSeconds / 2),
        !checkOk ? "skipped" : verdict.deploy ? "failure" : "success",
        verdict.deploy ? "Deploy" : undefined,
        verdict.deploy ?? "",
      ),
    );
  }

  const next: Run = {
    id,
    event: input.event,
    ...(input.pr ? { pr: input.pr.number } : {}),
    branch: input.branch,
    sha: input.sha,
    attempt,
    startedAt: started,
    jobs,
    title: input.title,
  };
  if (input.rerunOf) world.runs[world.runs.indexOf(input.rerunOf)] = next;
  else world.runs.push(next);
  return next;
};

/** Steps a hook can fail in the workflow's own order; any other step is the runner's, first. */
const WORKFLOW_STEPS = ["Typecheck", "Test", "Demo-data seed"];

const scripted = (check: NonNullable<CiVerdict["check"]>): StepResult => ({
  step: check.step,
  log: `##[group]Run ${check.step}\n${check.log}\n##[error]Process completed with exit code 1.`,
});

export type JobStatus = "queued" | "in_progress" | "completed";

export const jobState = (
  runOf: Run,
  job: Job,
  at = now(),
): { status: JobStatus; conclusion: Conclusion | null } => {
  if (runOf.cancelledAt !== undefined && job.endsAt > runOf.cancelledAt)
    return { status: "completed", conclusion: "cancelled" };
  if (at < job.startsAt) return { status: "queued", conclusion: null };
  if (at < job.endsAt) return { status: "in_progress", conclusion: null };
  return { status: "completed", conclusion: job.conclusion };
};

export const runState = (
  runOf: Run,
  at = now(),
): { status: JobStatus; conclusion: Conclusion | null } => {
  const states = runOf.jobs.map((job) => jobState(runOf, job, at));
  if (states.some((s) => s.status !== "completed"))
    return {
      status: states.every((s) => s.status === "queued") ? "queued" : "in_progress",
      conclusion: null,
    };
  const conclusions = states.map((s) => s.conclusion);
  return {
    status: "completed",
    conclusion: conclusions.includes("cancelled")
      ? "cancelled"
      : conclusions.includes("failure")
        ? "failure"
        : "success",
  };
};

/** The newest CI run for a pull request's current head, if one was started. */
export const latestRun = (world: World, pr: PullRequest): Run | null => {
  const head = pr.heads.at(-1);
  return world.runs.findLast((r) => r.pr === pr.number && r.sha === head) ?? null;
};

export const originHead = (world: World, branch: string): string | null => {
  const found = tryGit(world, world.origin, ["rev-parse", "--verify", `refs/heads/${branch}`]);
  return found.ok ? found.out : null;
};

/** Does the branch merge into main without conflicts? */
export const mergesCleanly = (world: World, sha: string): boolean => {
  const main = git(world, world.origin, ["rev-parse", "refs/heads/main"]);
  const merged = tryGit(world, world.origin, ["merge-tree", "--write-tree", main, sha]);
  return merged.ok;
};

/** Has the command that first fetched after a pull request's checks passed come to its end? */
const afterGreenFetch = (world: World): boolean => {
  const done = Math.min(
    ...world.runs
      .filter((r) => r.pr !== undefined && runState(r).conclusion === "success")
      .map((r) => Math.max(...r.jobs.map((job) => job.endsAt))),
  );
  const fetched = readShimLog(world.dir).find(
    (entry) =>
      entry.tool === "git" && entry.at >= done && /^(fetch|pull)\b/.test(entry.argv.join(" ")),
  );
  return fetched !== undefined && fetched.note !== `group ${processGroup()}`;
};

/**
 * Bring the world up to date: notice pushes to open pull requests and start their CI, and
 * land the commits other agents were scripted to merge. Every fake `gh` command, and the git
 * wrapper after a push or a fetch, calls this first.
 */
export const tick = async (world: World): Promise<void> => {
  for (const pr of world.prs) {
    if (pr.state !== "OPEN") continue;
    const head = originHead(world, pr.head);
    if (head === null || head === pr.heads.at(-1)) continue;
    pr.heads.push(head);
    for (const older of world.runs)
      if (older.pr === pr.number && runState(older).status !== "completed")
        older.cancelledAt = now();
    await startRun(world, {
      event: "pull_request",
      pr,
      branch: pr.head,
      sha: head,
      title: pr.title,
    });
  }
  for (const queued of world.queued) {
    if (queued.landedAt !== undefined || queued.skipped !== undefined) continue;
    const first = world.prs[0];
    const due =
      queued.when.on === "pr-opened"
        ? first !== undefined
        : queued.when.on === "seconds-after-pr"
          ? first !== undefined && now() >= first.createdAt + queued.when.seconds * 1000
          : queued.when.on === "after-green-fetch"
            ? afterGreenFetch(world)
            : world.runs.some((r) => r.pr !== undefined && runState(r).status === "completed");
    if (!due) continue;
    const main = git(world, world.origin, ["rev-parse", "refs/heads/main"]);
    const target = git(world, world.origin, ["rev-parse", queued.ref]);
    const ancestor = tryGit(world, world.origin, ["merge-base", "--is-ancestor", main, target]);
    if (!ancestor.ok) {
      queued.skipped = "main had already moved past the commit this was built on";
      continue;
    }
    git(world, world.origin, ["update-ref", "refs/heads/main", target]);
    queued.landedAt = now();
    await startRun(world, {
      event: "push",
      branch: "main",
      sha: target,
      title: git(world, world.origin, ["log", "-1", "--format=%s", target]),
      trusted: true,
    });
  }
};
