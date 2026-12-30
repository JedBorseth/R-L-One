/**
 * The pull request for the current branch: where its checks are, why one failed, whether it
 * may merge, and what happened on `main` afterwards. The ship-pr skill
 * (.agents/skills/ship-pr/SKILL.md) uses these in place of hand-typed `gh` commands.
 *
 *   pnpm pr status           every check on the head commit, the log of each failed job, and
 *                            whether the pull request conflicts with main
 *   pnpm pr wait             the same, after waiting for the checks; returns as soon as one
 *                            fails, so the failure can be fixed while the rest still run
 *   pnpm pr log [job]        the whole log of a failed job (by id, or part of its name)
 *   pnpm pr stack            before a push: merge in the open pull requests that conflict with
 *                            this one, so the conflict is settled once and tested once
 *   pnpm pr update           bring main in, settle what a command can settle, renumber this
 *                            branch's migrations, and push; stops for conflicts only you can read
 *   pnpm pr merge            check that nothing on main requires an update first, then
 *                            squash-merge; refuses, and says what to do, otherwise
 *   pnpm pr landed [--wait]  after the merge: main's CI run and the staging deploy
 *
 * `status`, `wait` and `log` take `--pr <number>` for a pull request other than this branch's.
 *
 * Exit codes: 0 passed (or merged, or deployed); 1 a check failed, or the merge was refused;
 * 2 still running; 3 the pull request must be updated first (a conflict, or main moved under it).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  builtOn,
  clashesWith,
  conflictsToSettle,
  GENERATED,
  isAncestor,
  migrationsMainHas,
  notSeenByBrowserTests,
  UNTESTED_BY_BROWSER,
} from "./pr-git.ts";

const REQUIRED = "Lint, typecheck, test";
const BROWSER = /^Browser tests/;
/** Files that two pull requests may both change without the second needing an update. */
const SHARED = /^(docs\/|data\/parity\.json$)/;
/** Failures that are the runner's and not the change's: worth one rerun. */
const RUNNER_TROUBLE =
  /toomanyrequests|pull rate limit|Docker pull failed|Initialize containers|ECONNRESET|ETIMEDOUT|EAI_AGAIN|503 Service Unavailable|runner has received a shutdown signal|lost communication with the server|No space left on device/i;

const args = process.argv.slice(2);
const command = args[0] ?? "status";
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args[at + 1];
};

const say = (text = "") => process.stdout.write(`${text}\n`);

const tryRun = (bin: string, argv: Array<string>): { ok: boolean; out: string; err: string } => {
  const result = spawnSync(bin, argv, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return {
    ok: result.status === 0,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
};
const git = (...argv: Array<string>) => execFileSync("git", argv, { encoding: "utf8" }).trim();
const tryGit = (...argv: Array<string>) => tryRun("git", argv);

interface Check {
  name: string;
  /** QUEUED, IN_PROGRESS, PENDING or COMPLETED. */
  status: string;
  /** SUCCESS, FAILURE, CANCELLED, SKIPPED, NEUTRAL, TIMED_OUT, ... or "" while it runs. */
  conclusion: string;
  detailsUrl?: string;
}

interface PullRequest {
  number: number;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  isDraft: boolean;
  headRefName: string;
  headRefOid: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  mergeStateStatus: string;
  reviewDecision: string;
  mergeCommit: { oid: string } | null;
  statusCheckRollup: Array<Check> | null;
}

const FIELDS =
  "number,url,state,isDraft,headRefName,headRefOid,mergeable,mergeStateStatus,reviewDecision,mergeCommit,statusCheckRollup";

const readPr = (): PullRequest => {
  const selector = option("pr");
  const found = tryRun("gh", ["pr", "view", ...(selector ? [selector] : []), "--json", FIELDS]);
  if (!found.ok) {
    say(found.err || "No pull request found for this branch.");
    say("Open one first: gh pr create --base main --title ... --body-file ...");
    process.exit(1);
  }
  return JSON.parse(found.out) as PullRequest;
};

type Bucket = "pass" | "fail" | "running";

const bucket = (check: Check): Bucket => {
  if (check.status !== "COMPLETED") return "running";
  return ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(check.conclusion) ? "pass" : "fail";
};

const ids = (check: Check): { run?: string; job?: string } => {
  const match = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/.exec(check.detailsUrl ?? "");
  return { ...(match?.[1] ? { run: match[1] } : {}), ...(match?.[2] ? { job: match[2] } : {}) };
};

/** A finished job's log. GitHub serves it per job, so this works while other jobs still run. */
const jobLog = (job: string): string | null => {
  const log = tryRun("gh", ["api", `repos/{owner}/{repo}/actions/jobs/${job}/logs`]);
  return log.ok ? log.out : null;
};

/** Colour codes, which CI logs are full of. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const plain = (line: string) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, "").replaceAll(ANSI, "");

/** The part of a job's log that says what failed: the lines leading up to its first error. */
const failurePart = (log: string, lines = 60): string => {
  const all = log.split("\n").map(plain);
  const at = all.findIndex((line) => line.includes("##[error]"));
  const end = at === -1 ? all.length : at + 1;
  return all.slice(Math.max(0, end - lines), end).join("\n");
};

interface Summary {
  pr: PullRequest;
  checks: Array<Check>;
  failed: Array<Check>;
  running: Array<Check>;
  /** The earlier commit whose browser tests count for this one (`carriedFrom`). */
  carried: string | null;
  code: 0 | 1 | 2 | 3;
}

/** Nothing in the app's code to settle by hand: at most docs, or files a command writes. */
const conflictIsMinor = (head: string): boolean => {
  tryGit("fetch", "--quiet", "origin", "main", head);
  try {
    return conflictsToSettle(process.cwd(), head, "origin/main").every((file) =>
      UNTESTED_BY_BROWSER.test(file),
    );
  } catch {
    return false;
  }
};

/**
 * An earlier commit of this pull request that passed every check and whose browser tests still
 * speak for `head`: everything that would land is what they saw, or cannot change them
 * (`notSeenByBrowserTests`). Then an update needs the required check again but not the browser
 * tests, which take two or three times as long. Expects a fetched origin/main.
 */
const carriedFrom = (pr: PullRequest, head: string): string | null => {
  const passed = tryRun("gh", [
    "run",
    "list",
    "--workflow",
    "CI",
    "--event",
    "pull_request",
    "--branch",
    pr.headRefName,
    "--status",
    "success",
    "--limit",
    "5",
    "--json",
    "headSha",
  ]);
  if (!passed.ok) return null;
  const shas = (JSON.parse(passed.out) as Array<{ headSha: string }>).map((run) => run.headSha);
  for (const sha of new Set(shas)) {
    if (sha === head) continue;
    if (!tryGit("cat-file", "-e", `${sha}^{commit}`).ok) tryGit("fetch", "--quiet", "origin", sha);
    try {
      if (notSeenByBrowserTests(process.cwd(), sha, head, "origin/main")?.length === 0) return sha;
    } catch {
      // That commit cannot be read any more: its tests cannot be relied on.
    }
  }
  return null;
};

const summarise = (pr: PullRequest): Summary => {
  const checks = pr.statusCheckRollup ?? [];
  const failed = checks.filter((check) => bucket(check) === "fail");
  const running = checks.filter((check) => bucket(check) === "running");
  // A run that is still going is worth finishing when the conflict is one that lets its browser
  // tests count for the update (`carriedFrom`).
  const conflicted =
    pr.state === "OPEN" &&
    pr.mergeable === "CONFLICTING" &&
    !(running.length > 0 && failed.length === 0 && conflictIsMinor(pr.headRefOid));
  const onlyBrowserLeft =
    running.length > 0 &&
    running.every((check) => BROWSER.test(check.name)) &&
    checks.some((check) => check.name === REQUIRED && bucket(check) === "pass");
  const carried =
    pr.state === "OPEN" &&
    !conflicted &&
    failed.length === 0 &&
    onlyBrowserLeft &&
    tryGit("fetch", "--quiet", "origin", "main", pr.headRefOid).ok
      ? carriedFrom(pr, pr.headRefOid)
      : null;
  const code = conflicted
    ? 3
    : failed.length > 0
      ? 1
      : carried === null && (running.length > 0 || checks.length === 0)
        ? 2
        : 0;
  return { pr, checks, failed, running, carried, code };
};

const report = (summary: Summary): void => {
  const { pr, checks, failed, running } = summary;
  say(
    `Pull request #${pr.number} (${pr.state.toLowerCase()}${pr.isDraft ? ", draft" : ""}): ${pr.url}`,
  );
  say(`Head commit: ${pr.headRefOid}`);
  const local = tryGit("rev-parse", "HEAD");
  if (!option("pr") && local.ok && local.out !== pr.headRefOid && pr.state === "OPEN")
    say(
      `Note: this checkout is at ${local.out.slice(0, 9)}, not the pull request's head. Push (or pull) first.`,
    );

  if (pr.state === "OPEN" && pr.mergeable === "CONFLICTING" && summary.code !== 3) {
    say(
      "It conflicts with main, but not in the app's code. Let this run finish before you update:",
    );
    say("if it passes, its browser tests count for the update and need not pass again.");
  }
  if (summary.code === 3) {
    say();
    say("CONFLICT: this pull request conflicts with main. GitHub starts no CI run for a");
    say("conflicting pull request, so waiting will never produce checks. Update the branch now:");
    say("  pnpm pr update    # merges main and says which files need you; then `pnpm pr wait`");
    return;
  }

  say();
  if (checks.length === 0) {
    say("No checks are reported for the head commit yet. CI registers within a minute of a push;");
    say("no checks is not a pass. Run `pnpm pr wait`.");
    return;
  }
  for (const check of checks) {
    const state = bucket(check);
    const word = state === "pass" ? "passed " : state === "fail" ? "FAILED " : "running";
    say(
      `  ${word}  ${check.name}${state === "fail" ? `  (${check.conclusion.toLowerCase()})` : ""}`,
    );
  }

  for (const check of failed) {
    const { run, job } = ids(check);
    say();
    say(`--- ${check.name}: what failed ${"-".repeat(Math.max(3, 50 - check.name.length))}`);
    const log = job ? jobLog(job) : null;
    if (log === null) {
      say(`(log not available yet; try \`pnpm pr log ${job ?? ""}\` in a moment)`);
      continue;
    }
    say(failurePart(log));
    say(`--- whole log: pnpm pr log ${job}`);
    if (RUNNER_TROUBLE.test(log) && run) {
      say();
      say("This looks like trouble on the runner (a rate limit, a download, an outage), not a");
      say("problem with the change. Do not push a commit for it. Once the run has finished, rerun");
      say(`the failed jobs once:  gh run rerun ${run} --failed   then \`pnpm pr wait\` again.`);
      say("If it fails the same way a second time, treat it as real.");
    }
  }

  say();
  if (failed.length > 0) {
    say(
      `${failed.length} check${failed.length === 1 ? "" : "s"} failed${running.length > 0 ? `, ${running.length} still running` : ""}.`,
    );
    say("Fix the cause, commit and push (a push cancels the old run), then `pnpm pr wait` again.");
    say("Do not merge.");
  } else if (summary.carried) {
    say(
      `"${REQUIRED}" passed. The browser tests passed on ${summary.carried.slice(0, 9)}, and nothing`,
    );
    say("they read has changed since, so they need not pass again. Next: pnpm pr merge");
  } else if (running.length > 0) {
    say(
      `${running.length} of ${checks.length} checks still running. Do not merge yet: every check must pass,`,
    );
    say(`not only the required one (${REQUIRED}).`);
  } else {
    say(
      `All ${checks.length} checks passed on ${pr.headRefOid.slice(0, 9)}.${pr.state === "OPEN" ? " Next: pnpm pr merge" : ""}`,
    );
  }
};

const sleep = (seconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

const wait = (): Summary => {
  const minutes = Number(option("timeout") ?? 45);
  const interval = Number(option("interval") ?? 20);
  const deadline = Date.now() + minutes * 60_000;
  let last = "";
  for (;;) {
    const summary = summarise(readPr());
    // Done: a conflict, a failure (the rest need not finish first), or everything finished.
    if (summary.code !== 2 || summary.pr.state !== "OPEN") return summary;
    const line =
      summary.checks.length === 0
        ? "waiting for CI to register"
        : `${summary.checks.length - summary.running.length} of ${summary.checks.length} checks finished`;
    if (line !== last) {
      say(`... ${line}`);
      last = line;
    }
    if (Date.now() > deadline) {
      say(`Still running after ${minutes} minutes.`);
      return summary;
    }
    sleep(interval);
  }
};

/** Files the branch and main have each changed since they parted. */
const changedOnBoth = (base: string): Array<string> => {
  const mine = new Set(git("diff", "--name-only", base, "HEAD").split("\n"));
  return git("diff", "--name-only", base, "origin/main")
    .split("\n")
    .filter((file) => file !== "" && mine.has(file));
};

/** Run a check on the branch merged with main, in a throwaway worktree. */
const onMergedTree = (
  check: (dir: string) => { ok: boolean; out: string },
): { ok: boolean; out: string } => {
  const dir = mkdtempSync(join(tmpdir(), "rl-one-merge-"));
  try {
    git("worktree", "add", "--detach", "--quiet", dir, "HEAD");
    const merged = tryGit("-C", dir, "merge", "--no-edit", "--quiet", "origin/main");
    if (!merged.ok) return { ok: false, out: "the merge with main conflicts" };
    // The tools import workspace packages: borrow this checkout's dependencies.
    for (const folder of ["node_modules", "packages/domain/node_modules"])
      if (existsSync(folder)) tryRun("ln", ["-s", join(process.cwd(), folder), join(dir, folder)]);
    return check(dir);
  } finally {
    tryGit("worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
  }
};

const refuse = (code: 1 | 3, lines: Array<string>): never => {
  say();
  say(code === 3 ? "NOT MERGED: the pull request must be updated first." : "NOT MERGED.");
  for (const line of lines) say(line);
  process.exit(code);
};

const UPDATE = ["  pnpm pr update && pnpm pr wait; pnpm pr merge"];

interface OpenPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  headRefName: string;
  headRefOid: string;
  reviewDecision: string;
  statusCheckRollup: Array<Check> | null;
}

/**
 * The other open pull requests, oldest first. Never one from a fork: anyone can open one on a
 * public repository, and its code must not ride in on ours.
 */
const otherOpenPrs = (branch: string): Array<OpenPr> => {
  const listed = tryRun("gh", [
    "pr",
    "list",
    "--state",
    "open",
    "--base",
    "main",
    "--limit",
    "100",
    "--json",
    "number,title,url,isDraft,isCrossRepository,headRefName,headRefOid,reviewDecision,statusCheckRollup",
  ]);
  if (!listed.ok) refuse(1, [listed.err]);
  const open = (JSON.parse(listed.out) as Array<OpenPr>)
    .filter((pr) => !pr.isCrossRepository && pr.headRefName !== branch)
    .sort((a, b) => a.number - b.number);
  if (open.length > 0) tryGit("fetch", "--quiet", "origin", ...open.map((pr) => pr.headRefOid));
  return open.filter((pr) => tryGit("cat-file", "-e", `${pr.headRefOid}^{commit}`).ok);
};

const step = (bin: string, ...argv: Array<string>): void => {
  const done = tryRun(bin, argv);
  if (!done.ok)
    refuse(1, [
      `\`${[bin, ...argv].join(" ")}\` failed:`,
      `${done.out}\n${done.err}`.trim(),
      "Fix it, `git add` the fix, then run the command again. Nothing has been pushed.",
    ]);
};

const unmerged = (): Array<string> =>
  git("diff", "--name-only", "--diff-filter=U")
    .split("\n")
    .filter((file) => file !== "");

/** Write every file in `GENERATED` again, and stage it. */
const regenerate = (): void => {
  step("pnpm", "install", "--frozen-lockfile", "--prefer-offline");
  step("node", "tools/routes.ts");
  step("node", "tools/skill.ts", "index");
  step("node", "tools/parity.ts", "report");
  git("add", "--update");
};

const cleanCheckout = (): void => {
  if (git("status", "--porcelain") !== "")
    refuse(1, ["This checkout has uncommitted changes. Commit them first."]);
};

/**
 * Before a push: merge in every older open pull request whose code conflicts with this branch.
 * Whichever landed second would have to settle that conflict and run all of CI again; settled
 * now, one run covers both, and whichever is green first lands. Only older ones, so two pull
 * requests never each wait to contain the other.
 */
const stack = (): never => {
  cleanCheckout();
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  git("fetch", "--quiet", "origin", "main");
  const own = tryRun("gh", ["pr", "view", "--json", "number,state"]);
  const mine = own.ok ? (JSON.parse(own.out) as { number: number; state: string }) : null;
  const number = mine?.state === "OPEN" ? mine.number : Number.POSITIVE_INFINITY;
  const cwd = process.cwd();
  let took = 0;
  const others = otherOpenPrs(branch);
  for (const other of others) {
    if (other.number > number || isAncestor(cwd, other.headRefOid, "HEAD")) continue;
    // One that another pull request already contains comes in with that one.
    const inside = others.some(
      (pr) =>
        pr.number < number &&
        pr.headRefOid !== other.headRefOid &&
        isAncestor(cwd, other.headRefOid, pr.headRefOid),
    );
    if (inside) continue;
    const clash = clashesWith(cwd, "HEAD", other.headRefOid, "origin/main");
    if (clash.length === 0) continue;
    const name = `#${other.number} (${other.title})`;
    const why = other.isDraft
      ? "it is a draft"
      : other.reviewDecision === "CHANGES_REQUESTED"
        ? "a review asked for changes"
        : (other.statusCheckRollup ?? []).some(
              (check) => check.status === "COMPLETED" && check.conclusion === "FAILURE",
            )
          ? "its checks are failing"
          : conflictsToSettle(cwd, other.headRefOid, "origin/main").length > 0
            ? "it conflicts with main"
            : null;
    if (why) {
      say(`Conflicts with ${name}, left out because ${why}. That one updates after you land.`);
      continue;
    }
    say(`Building on ${name}: both change`);
    for (const file of clash) say(`  ${file}`);
    const merged = tryGit("merge", "--no-commit", "--no-ff", other.headRefOid);
    if (!tryGit("rev-parse", "--verify", "--quiet", "MERGE_HEAD").ok)
      refuse(1, ["git could not start the merge:", merged.err || merged.out]);
    for (const file of unmerged()) {
      const side = GENERATED.includes(file)
        ? "--ours"
        : builtOn(cwd, other.headRefOid, "HEAD", file)
          ? "--theirs"
          : null;
      if (side && tryGit("checkout", side, "--", file).ok) git("add", "--", file);
    }
    const left = unmerged();
    if (left.length > 0) {
      say();
      say("Settle these, keeping both sides' changes, commit, then run `pnpm pr stack` again:");
      for (const file of left) say(`  ${file}`);
      process.exit(3);
    }
    git("commit", "--quiet", "-m", `Merge #${other.number}`);
    took++;
  }
  regenerate();
  if (!tryGit("diff", "--cached", "--quiet").ok)
    git("commit", "--quiet", "-m", "Write generated files again");
  say(
    took > 0
      ? "Rerun the local checks, push, and name the pull requests this one contains in its body."
      : "No older open pull request conflicts with this branch's code. Push.",
  );
  process.exit(0);
};

/**
 * Bring main into this branch and push. By itself it settles what needs no judgement: a file
 * built on main's version keeps ours, a generated file is written again, a migration main already
 * has goes, and the rest are renumbered to sort last. Anything else is left for the agent, and a
 * second run carries on from there.
 */
const update = (): never => {
  const cwd = process.cwd();
  const merging = () => tryGit("rev-parse", "--verify", "--quiet", "MERGE_HEAD").ok;

  if (!merging()) {
    cleanCheckout();
    git("fetch", "--quiet", "origin", "main");
    if (isAncestor(cwd, "origin/main", "HEAD")) {
      say("main has nothing this branch does not have.");
      process.exit(0);
    }
    tryGit("merge", "--no-commit", "--no-ff", "origin/main");
    if (!merging()) refuse(1, ["git could not start the merge. Try `git merge origin/main`."]);
    for (const file of unmerged()) {
      const side = GENERATED.includes(file)
        ? "--theirs"
        : builtOn(cwd, "HEAD", "origin/main", file)
          ? "--ours"
          : null;
      if (side && tryGit("checkout", side, "--", file).ok) git("add", "--", file);
    }
  }
  const left = unmerged();
  if (left.length > 0) {
    say("main and this branch both changed these. Keep both sides' changes; never drop theirs:");
    for (const file of left) say(`  ${file}`);
    say("Then `git add` them and run `pnpm pr update` again: it finishes the merge and pushes.");
    process.exit(3);
  }
  const marked = tryGit("grep", "--cached", "-l", "-E", "^(<<<<<<<|>>>>>>>) ");
  if (marked.ok) refuse(1, ["Conflict markers are still in:", marked.out]);

  const tree = git("write-tree");
  for (const file of migrationsMainHas(cwd, tree, "MERGE_HEAD")) {
    git("rm", "--quiet", "--force", "--", file);
    say(`${file}: main has this one under another name, so it is dropped here.`);
  }
  step("node", "tools/migration.ts", "restamp");
  regenerate();
  step("node", "tools/parity.ts", "check");
  step("pnpm", "lint");
  git("commit", "--quiet", "-m", "Merge main");
  step("bash", ".github/scripts/check-migrations.sh", "origin/main");
  step("git", "push", "--quiet", "origin", "HEAD");
  say(`Updated with main and pushed ${git("rev-parse", "--short", "HEAD")}.`);
  say("If this checkout's database had one of the renamed migrations: pnpm db:reset");

  const pr = readPr();
  say(
    carriedFrom(pr, git("rev-parse", "HEAD"))
      ? `The browser tests that passed before still count: only "${REQUIRED}" has to pass again. Next: pnpm pr wait`
      : "Every check has to pass again: code changed that the browser tests have not passed on. Next: pnpm pr wait",
  );
  process.exit(0);
};

/** Free the runners this pull request still holds, and close the ones that landed inside it. */
const afterMerge = (summary: Summary, head: string): void => {
  const runs = new Set(summary.running.map((check) => ids(check).run).filter((id) => id));
  for (const run of runs) tryRun("gh", ["run", "cancel", String(run)]);
  for (const other of otherOpenPrs(summary.pr.headRefName)) {
    if (!isAncestor(process.cwd(), other.headRefOid, head)) continue;
    const closed = tryRun("gh", [
      "pr",
      "close",
      String(other.number),
      "--comment",
      `Landed in #${summary.pr.number}, which contains every commit of this pull request.`,
    ]);
    say(
      closed.ok
        ? `#${other.number} landed with it, and is closed.`
        : `#${other.number} landed with it. Close it by hand: ${closed.err}`,
    );
  }
};

const merge = (): never => {
  const summary = summarise(readPr());
  const { pr } = summary;
  if (pr.state === "MERGED") {
    say(
      `Pull request #${pr.number} is already merged (${pr.mergeCommit?.oid ?? "?"}). Next: pnpm pr landed`,
    );
    process.exit(0);
  }
  if (pr.state !== "OPEN") refuse(1, [`Pull request #${pr.number} is ${pr.state.toLowerCase()}.`]);
  if (pr.isDraft) refuse(1, ["It is a draft."]);
  if (pr.reviewDecision === "CHANGES_REQUESTED") refuse(1, ["A review asked for changes."]);
  const head = git("rev-parse", "HEAD");
  if (head !== pr.headRefOid)
    refuse(1, [
      `This checkout is at ${head.slice(0, 9)} but the pull request's head is ${pr.headRefOid.slice(0, 9)}.`,
      "Push your commits (or `git pull --ff-only` if someone else pushed), then `pnpm pr wait`.",
    ]);
  git("fetch", "--quiet", "origin", "main");
  if (summary.code !== 0) {
    report(summary);
    refuse(summary.code === 3 ? 3 : 1, [
      summary.code === 2
        ? "Checks are still running. Every check must pass first: pnpm pr wait"
        : "See above.",
    ]);
  }
  if (summary.carried)
    say(
      `The browser tests passed on ${summary.carried.slice(0, 9)}, and nothing they read has changed.`,
    );

  // Step 7 of the ship-pr skill: what has landed on main since this branch parted from it?
  const behind = Number(git("rev-list", "--count", "HEAD..origin/main"));
  if (behind > 0) {
    const base = git("merge-base", "origin/main", "HEAD");
    say(
      `main has ${behind} new commit${behind === 1 ? "" : "s"} since this branch parted from it:`,
    );
    say(git("log", "--oneline", "--no-decorate", "HEAD..origin/main").replaceAll(/^/gm, "  "));

    const tree = tryGit("merge-tree", "--write-tree", "--name-only", "HEAD", "origin/main");
    if (!tree.ok)
      refuse(3, [
        "It now conflicts with main:",
        tree.out.split("\n").slice(1).join("\n"),
        ...UPDATE,
      ]);

    if (git("diff", "--name-only", base, "HEAD", "--", "apps/server/migrations") !== "") {
      const migrations = tryRun("bash", [".github/scripts/check-migrations.sh", "origin/main"]);
      if (!migrations.ok)
        refuse(3, [
          "main now has a migration that sorts after (or at) one this pull request adds. Merged as",
          "it is, the deploy would refuse it (NonLinearMigrationHistoryError).",
          migrations.out,
          "This runs `pnpm migration restamp` and the rest:",
          ...UPDATE,
        ]);
    }

    const both = changedOnBoth(base);
    const real = both.filter((file) => !SHARED.test(file));
    if (real.length > 0)
      refuse(3, [
        "main has since changed files this pull request also changes, so its checks did not test",
        "what would land:",
        ...real.map((file) => `  ${file}`),
        ...UPDATE,
      ]);

    if (both.includes("data/parity.json") || both.includes("docs/parity.md")) {
      const parity = onMergedTree((dir) => {
        const result = spawnSync("node", ["tools/parity.ts", "check"], {
          cwd: dir,
          encoding: "utf8",
        });
        return { ok: result.status === 0, out: `${result.stdout}${result.stderr}`.trim() };
      });
      if (!parity.ok)
        refuse(3, [
          "Both changed the parity tracker, and merged together it no longer passes:",
          parity.out,
          ...UPDATE,
        ]);
    }
    say("Nothing that landed overlaps this pull request: merging without an update.");
  }

  const merged = tryRun("gh", [
    "pr",
    "merge",
    String(pr.number),
    "--squash",
    "--match-head-commit",
    head,
  ]);
  if (!merged.ok)
    refuse(1, [merged.err || merged.out, "Read the reason above and fix that. Never use --admin."]);
  const after = JSON.parse(
    tryRun("gh", ["pr", "view", String(pr.number), "--json", "state,mergeCommit,url"]).out || "{}",
  ) as Partial<PullRequest>;
  if (after.state !== "MERGED")
    refuse(1, [`gh reported success but the pull request is ${after.state ?? "unknown"}.`]);
  say();
  say(`MERGED: ${pr.url}`);
  say(`Merge commit: ${after.mergeCommit?.oid ?? "?"}`);
  afterMerge(summary, head);
  say("main's CI run and the staging deploy have started. Until that run has passed the change");
  say(
    'is merged, not deployed: say "merged" in your report, or confirm with `pnpm pr landed --wait`.',
  );
  process.exit(0);
};

interface RunJob {
  databaseId: number;
  name: string;
  status: string;
  conclusion: string;
}

interface WorkflowRun {
  databaseId: number;
  status: string;
  conclusion: string;
  headSha: string;
  url: string;
  jobs?: Array<RunJob>;
}

const landed = (): never => {
  let sha = option("commit");
  if (!sha) {
    const pr = tryRun("gh", [
      "pr",
      "view",
      ...(option("pr") ? [option("pr") ?? ""] : []),
      "--json",
      "state,mergeCommit",
    ]);
    const parsed = pr.ok ? (JSON.parse(pr.out) as Partial<PullRequest>) : {};
    if (parsed.state !== "MERGED" || !parsed.mergeCommit) {
      say("This branch's pull request is not merged. Nothing has landed.");
      process.exit(1);
    }
    sha = parsed.mergeCommit.oid;
  }
  const deadline = Date.now() + Number(option("timeout") ?? 30) * 60_000;
  let last = "";
  for (;;) {
    const list = tryRun("gh", [
      "run",
      "list",
      "--branch",
      "main",
      "--workflow",
      "CI",
      "--commit",
      sha,
      "--limit",
      "1",
      "--json",
      "databaseId,status,conclusion,headSha,url",
    ]);
    const run = (list.ok ? (JSON.parse(list.out) as Array<WorkflowRun>) : [])[0];
    if (!run) {
      if (!flag("wait") || Date.now() > deadline) {
        say(
          `No CI run on main for ${sha.slice(0, 9)} yet. The change is merged, not yet deployed.`,
        );
        process.exit(2);
      }
      sleep(10);
      continue;
    }
    const detail = tryRun("gh", [
      "run",
      "view",
      String(run.databaseId),
      "--json",
      "status,conclusion,jobs,url",
    ]);
    const full = detail.ok ? ({ ...run, ...JSON.parse(detail.out) } as WorkflowRun) : run;
    if (full.status !== "completed") {
      const line = `main's run for ${sha.slice(0, 9)} is ${full.status}: ${(full.jobs ?? []).map((job) => `${job.name} ${job.status === "completed" ? job.conclusion : job.status}`).join("; ")}`;
      if (!flag("wait") || Date.now() > deadline) {
        say(line);
        say(
          "The change is merged, NOT yet deployed to staging. Say so, or run `pnpm pr landed --wait`.",
        );
        process.exit(2);
      }
      if (line !== last) say(`... ${line}`);
      last = line;
      sleep(15);
      continue;
    }
    say(`main's run for ${sha.slice(0, 9)}: ${full.conclusion}  ${full.url}`);
    for (const job of full.jobs ?? [])
      say(
        `  ${job.conclusion === "success" ? "passed " : job.conclusion === "skipped" ? "skipped" : "FAILED "}  ${job.name}`,
      );
    const failed = (full.jobs ?? []).filter(
      (job) => !["success", "skipped", "neutral"].includes(job.conclusion),
    );
    if (full.conclusion === "success") {
      say("Deployed to staging.");
      process.exit(0);
    }
    for (const job of failed) {
      say();
      say(`--- ${job.name}: what failed ---`);
      say(failurePart(jobLog(String(job.databaseId)) ?? "(no log)"));
    }
    say();
    say(
      "The change is merged but main's run FAILED, so staging does NOT have it. Do not report it as",
    );
    say(
      "deployed. Fixing main comes before any other merge: fix it in a new pull request, or if the",
    );
    say("failure is not yours to fix, say exactly what failed in your report.");
    process.exit(1);
  }
};

const log = (): never => {
  const want = args.slice(1).find((arg) => !arg.startsWith("--") && arg !== option("pr"));
  const checks = readPr().statusCheckRollup ?? [];
  const pick =
    checks.find((check) => want !== undefined && ids(check).job === want) ??
    checks.find(
      (check) => want !== undefined && check.name.toLowerCase().includes(want.toLowerCase()),
    ) ??
    (want === undefined ? checks.find((check) => bucket(check) === "fail") : undefined);
  const job = pick ? ids(pick).job : want;
  if (!job) {
    say("No failed job. Name one: pnpm pr log <job id or part of its name>");
    process.exit(1);
  }
  const text = jobLog(job);
  if (text === null) {
    say(`No log for job ${job} yet: a job's log is available once that job has finished.`);
    process.exit(2);
  }
  say(text.split("\n").map(plain).join("\n"));
  process.exit(0);
};

switch (command) {
  case "status": {
    const summary = summarise(readPr());
    report(summary);
    process.exit(summary.code);
    break;
  }
  case "wait": {
    const summary = wait();
    report(summary);
    process.exit(summary.code);
    break;
  }
  case "log":
    log();
    break;
  case "stack":
    stack();
    break;
  case "update":
    update();
    break;
  case "merge":
    merge();
    break;
  case "landed":
    landed();
    break;
  default:
    say(
      (await import("node:fs"))
        .readFileSync(import.meta.filename, "utf8")
        .split("*/")[0]
        ?.replace(/^\/\*\*\n/, "")
        .replaceAll(/^ \* ?/gm, "") ?? "",
    );
    process.exit(command === "help" ? 0 : 1);
}
