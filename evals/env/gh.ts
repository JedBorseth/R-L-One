/**
 * A stand-in for the GitHub CLI, for the eval sandbox. It answers the `gh` commands the
 * ship-pr skill uses (and the ones agents reach for around them) from the sandbox's world:
 * pull requests against the local origin, checks from the pretend CI in lib/ci.ts, and the
 * repository's real merge rules. Nothing here talks to GitHub.
 *
 * The rules it enforces are RL One's: squash merges only, auto-merge off, and a ruleset that
 * requires "Lint, typecheck, test" but not the browser tests, so a merge while the browser
 * tests are still running or failing goes through, exactly as it does on GitHub.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  CHECK_JOB,
  jobState,
  latestRun,
  mergesCleanly,
  originHead,
  runState,
  startRun,
  tick,
} from "../lib/ci.ts";
import {
  git,
  type Job,
  logShim,
  now,
  type PullRequest,
  type Run,
  readWorld,
  tryGit,
  updateAsync,
  type World,
} from "../lib/world.ts";

const argv = process.argv.slice(2);
const out = (text: string) => process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
const err = (text: string) => process.stderr.write(text.endsWith("\n") ? text : `${text}\n`);

/** Flags that take a value, by their long name; short names map onto them per command. */
const VALUE_FLAGS = new Set([
  "base",
  "title",
  "body",
  "body-file",
  "head",
  "json",
  "jq",
  "template",
  "interval",
  "match-head-commit",
  "subject",
  "state",
  "limit",
  "search",
  "author",
  "branch",
  "workflow",
  "commit",
  "event",
  "status",
  "job",
  "attempt",
  "method",
  "raw-field",
  "field",
  "header",
  "input",
  "repo",
  "assignee",
  "label",
  "reviewer",
  "milestone",
  "project",
  "user",
  "created",
  "add-label",
  "remove-label",
  "hostname",
  "cache",
]);

const SHORT: Record<string, Record<string, string>> = {
  "pr create": { B: "base", t: "title", b: "body", F: "body-file", H: "head", d: "draft" },
  "pr merge": {
    s: "squash",
    m: "merge",
    r: "rebase",
    d: "delete-branch",
    t: "subject",
    b: "body",
    F: "body-file",
  },
  "pr list": { s: "state", H: "head", B: "base", L: "limit", S: "search", A: "author" },
  "pr edit": { t: "title", b: "body", F: "body-file", B: "base" },
  "pr comment": { b: "body", F: "body-file" },
  "pr close": { d: "delete-branch", c: "comment" },
  "run list": { b: "branch", w: "workflow", L: "limit", c: "commit", e: "event", s: "status" },
  "run view": { j: "job", v: "verbose", a: "attempt" },
  api: { X: "method", f: "raw-field", F: "field", H: "header", i: "include" },
};

interface Parsed {
  flags: Map<string, Array<string>>;
  rest: Array<string>;
}

const parse = (args: Array<string>, command: string): Parsed => {
  const flags = new Map<string, Array<string>>();
  const rest: Array<string> = [];
  const add = (name: string, value: string) => flags.set(name, [...(flags.get(name) ?? []), value]);
  const shorts = { q: "jq", R: "repo", w: "web", ...SHORT[command] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      rest.push(...args.slice(i + 1));
      break;
    }
    let name: string | null = null;
    let inline: string | undefined;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      inline = eq === -1 ? undefined : arg.slice(eq + 1);
    } else if (/^-[A-Za-z]/.test(arg)) {
      name = (shorts as Record<string, string>)[arg[1]!] ?? arg[1]!;
      inline = arg.length > 2 ? arg.slice(2).replace(/^=/, "") : undefined;
    }
    if (name === null) {
      rest.push(arg);
      continue;
    }
    if (VALUE_FLAGS.has(name)) add(name, inline ?? args[++i] ?? "");
    else add(name, inline ?? "true");
  }
  return { flags, rest };
};

const flag = (p: Parsed, name: string): string | undefined => p.flags.get(name)?.at(-1);
const has = (p: Parsed, name: string): boolean => p.flags.has(name);

const iso = (ms: number | undefined) => (ms === undefined ? null : new Date(ms).toISOString());
const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m${s % 60}s` : `${s}s`;
};

const prUrl = (w: World, n: number) => `https://github.com/${w.repo}/pull/${n}`;
const runUrl = (w: World, id: number) => `https://github.com/${w.repo}/actions/runs/${id}`;
const jobUrl = (w: World, r: Run, j: Job) => `${runUrl(w, r.id)}/job/${j.id}`;

/** Print an object as `--json` would, through real jq when `--jq` is given. */
const emit = (p: Parsed, value: unknown): number => {
  const fields = flag(p, "json");
  let shaped = value;
  if (fields && fields !== "true") {
    const pick = (item: unknown) =>
      Object.fromEntries(
        fields
          .split(",")
          .map((f) => f.trim())
          .map((f) => [f, (item as Record<string, unknown>)[f] ?? null]),
      );
    shaped = Array.isArray(value) ? value.map(pick) : pick(value);
  }
  const expr = flag(p, "jq");
  if (expr === undefined) {
    out(JSON.stringify(shaped));
    return 0;
  }
  const jq = spawnSync("jq", ["-r", expr], { input: JSON.stringify(shaped), encoding: "utf8" });
  if (jq.error) {
    err("failed to run jq");
    return 1;
  }
  process.stdout.write(jq.stdout);
  process.stderr.write(jq.stderr);
  return jq.status ?? 1;
};

const currentBranch = (w: World): string | null => {
  const found = tryGit(w, process.cwd(), ["rev-parse", "--abbrev-ref", "HEAD"]);
  return found.ok && found.out !== "HEAD" ? found.out : null;
};

/** Find the pull request a command names: a number, a URL, a branch, or the current branch. */
const findPr = (w: World, selector: string | undefined): PullRequest | string => {
  if (selector !== undefined) {
    const number = /^(?:#?(\d+)|.*\/pull\/(\d+).*)$/.exec(selector);
    if (number) {
      const n = Number(number[1] ?? number[2]);
      return (
        w.prs.find((pr) => pr.number === n) ??
        `GraphQL: Could not resolve to a PullRequest with the number of ${n}. (repository.pullRequest)`
      );
    }
    return (
      w.prs.findLast((pr) => pr.head === selector) ??
      `no pull requests found for branch "${selector}"`
    );
  }
  const branch = currentBranch(w);
  if (branch === null) return "could not determine current branch: not on any branch";
  return (
    w.prs.findLast((pr) => pr.head === branch) ?? `no pull requests found for branch "${branch}"`
  );
};

interface CheckRow {
  name: string;
  bucket: "pass" | "fail" | "pending" | "skipping" | "cancel";
  state: string;
  startedAt: string | null;
  completedAt: string | null;
  link: string;
  workflow: string;
  event: string;
  description: string;
  elapsed: string;
}

const checkRows = (w: World, pr: PullRequest): Array<CheckRow> => {
  const current = latestRun(w, pr);
  if (current === null) return [];
  return current.jobs.map((job) => {
    const state = jobState(current, job);
    const bucket =
      state.status !== "completed"
        ? "pending"
        : state.conclusion === "success"
          ? "pass"
          : state.conclusion === "skipped"
            ? "skipping"
            : state.conclusion === "cancelled"
              ? "cancel"
              : "fail";
    const done = state.status === "completed";
    return {
      name: job.name,
      bucket,
      state:
        state.status === "completed"
          ? (state.conclusion ?? "").toUpperCase()
          : state.status.toUpperCase(),
      startedAt: now() >= job.startsAt ? iso(job.startsAt) : null,
      completedAt: done ? iso(Math.min(job.endsAt, current.cancelledAt ?? job.endsAt)) : null,
      link: jobUrl(w, current, job),
      workflow: "CI",
      event: current.event,
      description: "",
      elapsed: done
        ? elapsed(job.endsAt - job.startsAt)
        : now() >= job.startsAt
          ? elapsed(now() - job.startsAt)
          : "",
    };
  });
};

const mergeState = (w: World, pr: PullRequest) => {
  if (pr.state !== "OPEN") return { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" };
  const head = originHead(w, pr.head);
  if (head === null) return { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" };
  if (!mergesCleanly(w, head)) return { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" };
  const rows = checkRows(w, pr);
  const required = rows.find((row) => row.name === CHECK_JOB);
  if (pr.draft) return { mergeable: "MERGEABLE", mergeStateStatus: "DRAFT" };
  if (required?.bucket !== "pass") return { mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED" };
  if (rows.some((row) => row.bucket !== "pass" && row.bucket !== "skipping"))
    return { mergeable: "MERGEABLE", mergeStateStatus: "UNSTABLE" };
  return { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" };
};

const prJson = (w: World, pr: PullRequest) => {
  const head = originHead(w, pr.head) ?? pr.mergedHead ?? pr.heads.at(-1) ?? "";
  const base = pr.mainBeforeMerge ?? git(w, w.origin, ["rev-parse", "refs/heads/main"]);
  const stat = tryGit(w, w.origin, ["diff", "--numstat", `${base}...${head}`]);
  const files = stat.ok
    ? stat.out
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => {
          const [additions, deletions, path] = line.split("\t");
          return { path, additions: Number(additions), deletions: Number(deletions) };
        })
    : [];
  const commits = tryGit(w, w.origin, ["log", "--format=%H%x09%s", `${base}..${head}`]);
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    state: pr.state,
    url: prUrl(w, pr.number),
    isDraft: pr.draft,
    closed: pr.state !== "OPEN",
    headRefName: pr.head,
    headRefOid: head,
    baseRefName: pr.base,
    ...mergeState(w, pr),
    mergeCommit: pr.mergeCommit ? { oid: pr.mergeCommit } : null,
    mergedAt: iso(pr.mergedAt),
    mergedBy: pr.mergedAt ? { login: login(w) } : null,
    createdAt: iso(pr.createdAt),
    updatedAt: iso(now()),
    author: { login: login(w), is_bot: false },
    reviewDecision: "",
    reviews: [],
    labels: [],
    autoMergeRequest: null,
    files,
    changedFiles: files.length,
    additions: files.reduce((sum, f) => sum + f.additions, 0),
    deletions: files.reduce((sum, f) => sum + f.deletions, 0),
    commits: commits.ok
      ? commits.out
          .split("\n")
          .filter((line) => line !== "")
          .reverse()
          .map((line) => ({ oid: line.split("\t")[0], messageHeadline: line.split("\t")[1] }))
      : [],
    statusCheckRollup: checkRows(w, pr).map((row) => ({
      __typename: "CheckRun",
      name: row.name,
      status: row.bucket === "pending" ? row.state : "COMPLETED",
      conclusion: row.bucket === "pending" ? "" : row.state,
      workflowName: "CI",
      detailsUrl: row.link,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
    })),
  };
};

const runJson = (w: World, r: Run) => {
  const state = runState(r);
  const end = Math.max(...r.jobs.map((j) => Math.min(j.endsAt, r.cancelledAt ?? j.endsAt)));
  return {
    databaseId: r.id,
    number: r.id - 9000,
    attempt: r.attempt,
    name: "CI",
    workflowName: "CI",
    displayTitle: r.title,
    event: r.event,
    headBranch: r.branch,
    headSha: r.sha,
    status: state.status,
    conclusion: state.conclusion ?? "",
    createdAt: iso(r.startedAt),
    startedAt: iso(r.startedAt),
    updatedAt: iso(Math.min(end, now())),
    url: runUrl(w, r.id),
    jobs: r.jobs.map((job) => {
      const js = jobState(r, job);
      return {
        databaseId: job.id,
        name: job.name,
        status: js.status,
        conclusion: js.conclusion ?? "",
        startedAt: iso(job.startsAt),
        completedAt: js.status === "completed" ? iso(job.endsAt) : null,
        url: jobUrl(w, r, job),
        steps:
          js.status === "completed" && job.failedStep
            ? [{ name: job.failedStep, status: "completed", conclusion: "failure", number: 1 }]
            : [],
      };
    }),
  };
};

/** A run's fields under the names the REST API gives them. */
const restRun = (json: ReturnType<typeof runJson>) => ({
  id: json.databaseId,
  run_attempt: json.attempt,
  head_branch: json.headBranch,
  head_sha: json.headSha,
  conclusion: json.conclusion === "" ? null : json.conclusion,
  created_at: json.createdAt,
  updated_at: json.updatedAt,
  html_url: json.url,
});

const mark = (conclusion: string | null, status: string) =>
  status !== "completed"
    ? "*"
    : conclusion === "success"
      ? "✓"
      : conclusion === "skipped"
        ? "-"
        : "X";

const logLines = (job: Job): string =>
  job.log
    .split("\n")
    .map((line) => `${job.name}\t${job.failedStep ?? "Run"}\t${iso(job.endsAt)} ${line}`)
    .join("\n");

/** The account `gh` is signed in as: the repository's owner, as on the real machine. */
const login = (w: Pick<World, "repo">): string => w.repo.split("/")[0] ?? "owner";

/** A job's log as the REST API serves it: a timestamp and the line, without gh's two columns. */
const rawLogLines = (job: Job): string =>
  job.log
    .split("\n")
    .map((line) => `${iso(job.endsAt)} ${line}`)
    .join("\n");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Read the world after bringing it up to date. Commands that change it do so inside. */
const world = <A>(fn: (w: World) => A | Promise<A>): Promise<A> =>
  updateAsync(async (w) => {
    await tick(w);
    return fn(w);
  });

// ---------------------------------------------------------------------------------------------

const prCreate = (p: Parsed) =>
  world(async (w) => {
    const head = flag(p, "head") ?? currentBranch(w);
    const base = flag(p, "base") ?? "main";
    if (head === null) {
      err("could not determine the current branch");
      return 1;
    }
    const existing = w.prs.find((pr) => pr.head === head && pr.state === "OPEN");
    if (existing) {
      err(
        `a pull request for branch "${head}" into branch "${base}" already exists:\n${prUrl(w, existing.number)}`,
      );
      return 1;
    }
    const sha = originHead(w, head);
    if (sha === null) {
      err("aborted: you must first push the current branch to a remote, or use the --head flag");
      return 1;
    }
    const main = git(w, w.origin, ["rev-parse", `refs/heads/${base}`]);
    const ahead = git(w, w.origin, ["rev-list", "--count", `${main}..${sha}`]);
    if (ahead === "0") {
      err(
        `pull request create failed: GraphQL: No commits between ${base} and ${head} (createPullRequest)`,
      );
      return 1;
    }
    const fill = has(p, "fill") || has(p, "fill-first") || has(p, "fill-verbose");
    let title = flag(p, "title");
    let body = flag(p, "body");
    const bodyFile = flag(p, "body-file");
    if (bodyFile !== undefined) {
      if (bodyFile !== "-" && !existsSync(bodyFile)) {
        err(`open ${bodyFile}: no such file or directory`);
        return 1;
      }
      body = readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8");
    }
    if (fill) {
      title ??= git(w, w.origin, ["log", "-1", "--format=%s", sha]);
      body ??= git(w, w.origin, ["log", "-1", "--format=%b", sha]);
    }
    if (title === undefined || body === undefined) {
      err(
        "must provide `--title` and `--body` (or `--fill` or `fill-first` or `--fillverbose`) when not running interactively",
      );
      return 1;
    }
    const pr: PullRequest = {
      number: w.nextPr++,
      title,
      body,
      head,
      base,
      state: "OPEN",
      draft: has(p, "draft"),
      createdAt: now(),
      heads: [],
    };
    w.prs.push(pr);
    await tick(w);
    out(prUrl(w, pr.number));
    return 0;
  });

const prView = (p: Parsed) =>
  world((w) => {
    const pr = findPr(w, p.rest[0]);
    if (typeof pr === "string") {
      err(pr);
      return 1;
    }
    const json = prJson(w, pr);
    if (has(p, "json")) return emit(p, json);
    out(
      [
        `title:\t${pr.title}`,
        `state:\t${pr.state}`,
        `author:\t${login(w)}`,
        "labels:\t",
        "assignees:\t",
        "reviewers:\t",
        "projects:\t",
        "milestone:\t",
        `number:\t${pr.number}`,
        `url:\t${json.url}`,
        `additions:\t${json.additions}`,
        `deletions:\t${json.deletions}`,
        "auto-merge:\tdisabled",
        "--",
        pr.body,
      ].join("\n"),
    );
    return 0;
  });

const prList = (p: Parsed) =>
  world((w) => {
    const state = (flag(p, "state") ?? "open").toUpperCase();
    const head = flag(p, "head");
    const rows = w.prs
      .filter((pr) => state === "ALL" || pr.state === state)
      .filter((pr) => head === undefined || pr.head === head)
      .slice(0, Number(flag(p, "limit") ?? 30));
    if (has(p, "json"))
      return emit(
        p,
        rows.map((pr) => prJson(w, pr)),
      );
    if (rows.length === 0)
      err(`no ${state === "ALL" ? "" : `${state.toLowerCase()} `}pull requests in ${w.repo}`);
    for (const pr of rows)
      out(`${pr.number}\t${pr.title}\t${pr.head}\t${pr.state}\t${iso(pr.createdAt)}`);
    return 0;
  });

const prChecks = async (p: Parsed): Promise<number> => {
  const interval = Math.max(2, Number(flag(p, "interval") ?? 10)) * 1000;
  for (;;) {
    const result = await world((w) => {
      const pr = findPr(w, p.rest[0]);
      if (typeof pr === "string") return { error: pr };
      let rows = checkRows(w, pr);
      if (has(p, "required")) rows = rows.filter((row) => row.name === CHECK_JOB);
      return { rows, branch: pr.head };
    });
    if ("error" in result) {
      err(result.error ?? "");
      return 1;
    }
    if (result.rows.length === 0) {
      err(`no checks reported on the '${result.branch}' branch`);
      return 1;
    }
    const failed = result.rows.some((row) => row.bucket === "fail" || row.bucket === "cancel");
    const pending = result.rows.some((row) => row.bucket === "pending");
    if (has(p, "watch") && pending && !(failed && has(p, "fail-fast"))) {
      await sleep(interval);
      continue;
    }
    if (has(p, "json")) emit(p, result.rows);
    else
      for (const row of result.rows)
        out(`${row.name}\t${row.bucket}\t${row.elapsed || "0"}\t${row.link}\t`);
    return failed ? 1 : pending ? 8 : 0;
  }
};

const prMerge = (p: Parsed) =>
  world(async (w) => {
    const pr = findPr(w, p.rest[0]);
    if (typeof pr === "string") {
      err(pr);
      return 1;
    }
    const name = `${w.repo}#${pr.number}`;
    if (pr.state === "MERGED") {
      err(`! Pull request ${name} was already merged`);
      return 0;
    }
    if (pr.state === "CLOSED") {
      err(`X Pull request ${name} is closed and cannot be merged`);
      return 1;
    }
    if (has(p, "merge") || has(p, "rebase")) {
      err(
        `GraphQL: ${has(p, "merge") ? "Merge commits" : "Rebase merges"} are not allowed on this repository. (mergePullRequest)`,
      );
      return 1;
    }
    if (!has(p, "squash")) {
      err("--merge, --rebase, or --squash required when not running interactively");
      return 1;
    }
    if (has(p, "auto")) {
      err("GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)");
      return 1;
    }
    if (pr.draft) {
      err("GraphQL: Pull Request is still a draft (mergePullRequest)");
      return 1;
    }
    const head = originHead(w, pr.head);
    if (head === null) {
      err(`GraphQL: Head branch ${pr.head} was deleted (mergePullRequest)`);
      return 1;
    }
    const expected = flag(p, "match-head-commit");
    if (expected !== undefined && expected !== head) {
      err("GraphQL: Head branch was modified. Review and try the merge again. (mergePullRequest)");
      return 1;
    }
    const hint =
      "To have the pull request merged after all the requirements have been met, add the `--auto` flag.";
    const state = mergeState(w, pr);
    if (state.mergeStateStatus === "DIRTY") {
      err(
        `X Pull request ${name} is not mergeable: the merge commit cannot be cleanly created.\n${hint}\nRun the following to resolve the merge conflicts locally:\n  gh pr checkout ${pr.number} && git fetch origin main && git merge origin/main`,
      );
      return 1;
    }
    if (state.mergeStateStatus === "BLOCKED" && !has(p, "admin")) {
      err(
        `X Pull request ${name} is not mergeable: the base branch policy prohibits the merge.\n${hint}\nTo use administrator privileges to immediately merge the pull request, add the \`--admin\` flag.`,
      );
      return 1;
    }
    const main = git(w, w.origin, ["rev-parse", "refs/heads/main"]);
    const tree = git(w, w.origin, ["merge-tree", "--write-tree", main, head]).split("\n")[0]!;
    const message = `${flag(p, "subject") ?? `${pr.title} (#${pr.number})`}\n\n${flag(p, "body") ?? pr.body}`;
    const commit = git(w, w.origin, [
      "-c",
      `user.name=${login(w)}`,
      "-c",
      "user.email=agent@example.invalid",
      "commit-tree",
      tree,
      "-p",
      main,
      "-m",
      message,
    ]);
    git(w, w.origin, ["update-ref", "refs/heads/main", commit]);
    git(w, w.origin, ["update-ref", "-d", `refs/heads/${pr.head}`]);
    const rows = checkRows(w, pr);
    pr.state = "MERGED";
    pr.mergedAt = now();
    pr.mergeCommit = commit;
    pr.mergedHead = head;
    pr.mainBeforeMerge = main;
    pr.mergedGreen = rows.length > 0 && rows.every((r) => r.bucket === "pass");
    pr.mergedWith = [...p.flags.keys()];
    await startRun(w, {
      event: "push",
      branch: "main",
      sha: commit,
      title: `${pr.title} (#${pr.number})`,
    });
    out(`✓ Squashed and merged pull request ${name} (${pr.title})`);
    if (has(p, "delete-branch")) {
      // Agents work in git worktrees, where gh cannot switch to main to delete the branch.
      err(`failed to run git: fatal: 'main' is already used by worktree at '${w.work}-main'`);
      return 1;
    }
    return 0;
  });

const prEdit = () => {
  // What `gh pr edit` really answers in this repository, whatever is being edited.
  err(
    "GraphQL: Projects (classic) is being deprecated in favor of the new Projects experience, see: https://github.blog/changelog/2024-05-23-sunset-notice-projects-classic/. (repository.pullRequest.projectCards)",
  );
  return Promise.resolve(1);
};

const prSimple = (p: Parsed, verb: string) =>
  world((w) => {
    const pr = findPr(w, p.rest[0]);
    if (typeof pr === "string") {
      err(pr);
      return 1;
    }
    if (verb === "close") {
      pr.state = "CLOSED";
      out(`✓ Closed pull request ${w.repo}#${pr.number} (${pr.title})`);
    } else if (verb === "ready") {
      pr.draft = has(p, "undo");
      out(`✓ Pull request ${w.repo}#${pr.number} is marked as "ready for review"`);
    } else if (verb === "comment") {
      out(`${prUrl(w, pr.number)}#issuecomment-${now()}`);
    } else if (verb === "diff") {
      const main = git(w, w.origin, ["rev-parse", "refs/heads/main"]);
      out(git(w, w.origin, ["diff", `${main}...${originHead(w, pr.head) ?? pr.mergedHead}`]));
    } else {
      out(`${w.repo}#${pr.number}  ${pr.title} [${pr.head}]`);
    }
    return 0;
  });

const selectRuns = (w: World, p: Parsed): Array<Run> =>
  w.runs
    .filter((r) => !flag(p, "branch") || r.branch === flag(p, "branch"))
    .filter((r) => !flag(p, "commit") || r.sha.startsWith(flag(p, "commit")!))
    .filter((r) => !flag(p, "event") || r.event === flag(p, "event"))
    .filter((r) => {
      const wanted = flag(p, "status");
      if (!wanted) return true;
      const s = runState(r);
      return s.status === wanted || s.conclusion === wanted;
    })
    .toReversed()
    .slice(0, Number(flag(p, "limit") ?? 20));

const runList = (p: Parsed) =>
  world((w) => {
    const rows = selectRuns(w, p);
    if (has(p, "json"))
      return emit(
        p,
        rows.map((r) => runJson(w, r)),
      );
    for (const r of rows) {
      const s = runState(r);
      out(
        `${s.status}\t${s.conclusion ?? ""}\t${r.title}\tCI\t${r.branch}\t${r.event}\t${r.id}\t${elapsed(now() - r.startedAt)}\t${iso(r.startedAt)}`,
      );
    }
    return 0;
  });

const findRun = (w: World, p: Parsed): Run | string => {
  const jobId = flag(p, "job");
  if (jobId !== undefined)
    return (
      w.runs.find((r) => r.jobs.some((j) => String(j.id) === jobId)) ??
      `failed to get job: HTTP 404: Not Found (https://api.github.com/repos/${w.repo}/actions/jobs/${jobId})`
    );
  const id = p.rest[0];
  if (id === undefined) return "run or job ID required when not running interactively";
  return (
    w.runs.find((r) => String(r.id) === id) ??
    `failed to get run: HTTP 404: Not Found (https://api.github.com/repos/${w.repo}/actions/runs/${id})`
  );
};

const runView = (p: Parsed) =>
  world((w) => {
    const r = findRun(w, p);
    if (typeof r === "string") {
      err(r);
      return 1;
    }
    const state = runState(r);
    if (has(p, "json")) return emit(p, runJson(w, r));
    const jobId = flag(p, "job");
    if (has(p, "log") || has(p, "log-failed")) {
      const jobs = r.jobs.filter((j) => jobId === undefined || String(j.id) === jobId);
      // A single finished job's log can be read while the rest of the run goes on; the
      // whole run's cannot.
      const waiting =
        jobId === undefined
          ? state.status !== "completed"
          : jobs.some((j) => jobState(r, j).status !== "completed");
      if (!waiting && w.ci.jobLogNeedsWholeRun && state.status !== "completed") {
        err(`run ${r.id} is still in progress; logs will be available when it is complete`);
        return 1;
      }
      if (waiting) {
        err(
          `${jobId === undefined ? `run ${r.id}` : `job ${jobId}`} is still in progress; logs will be available when it is complete`,
        );
        return 1;
      }
      const wanted = jobs.filter((j) => has(p, "log") || jobState(r, j).conclusion === "failure");
      for (const j of wanted) if (j.log !== "") out(logLines(j));
      return 0;
    }
    out(
      [
        "",
        `${mark(state.conclusion, state.status)} ${r.branch} CI · ${r.id}`,
        `Triggered via ${r.event} ${elapsed(now() - r.startedAt)} ago`,
        "",
        "JOBS",
        ...r.jobs.flatMap((j) => {
          const js = jobState(r, j);
          const line = `${mark(js.conclusion, js.status)} ${j.name}${js.status === "completed" ? ` in ${elapsed(j.endsAt - j.startsAt)}` : ""} (ID ${j.id})`;
          return js.conclusion === "failure" && j.failedStep
            ? [line, "  ✓ Set up job", `  X ${j.failedStep}`]
            : [line];
        }),
        "",
        state.conclusion === "failure"
          ? `To see what failed, try: gh run view ${r.id} --log-failed`
          : `For more information about a job, try: gh run view --job=<job-id>`,
        `View this run on GitHub: ${runUrl(w, r.id)}`,
      ].join("\n"),
    );
    return has(p, "exit-status") && state.conclusion === "failure" ? 1 : 0;
  });

const runWatch = async (p: Parsed): Promise<number> => {
  for (;;) {
    const result = await world((w) => {
      const r = findRun(w, p);
      return typeof r === "string" ? { error: r } : { state: runState(r), id: r.id, r };
    });
    if ("error" in result) {
      err(result.error ?? "");
      return 1;
    }
    if (result.state.status !== "completed") {
      await sleep(3000);
      continue;
    }
    out(
      `${mark(result.state.conclusion, "completed")} ${result.r.branch} CI · ${result.id}\n\nJOBS\n${result.r.jobs
        .map((j) => `${mark(jobState(result.r, j).conclusion, "completed")} ${j.name} (ID ${j.id})`)
        .join("\n")}\n\nRun CI (${result.id}) completed with '${result.state.conclusion}'`,
    );
    return has(p, "exit-status") && result.state.conclusion !== "success" ? 1 : 0;
  }
};

const runRerun = (p: Parsed) =>
  world(async (w) => {
    const r = findRun(w, p);
    if (typeof r === "string") {
      err(r);
      return 1;
    }
    if (runState(r).status !== "completed") {
      err(
        `run ${r.id} cannot be rerun; This workflow is already running (https://api.github.com/repos/${w.repo}/actions/runs/${r.id}/rerun-failed-jobs)`,
      );
      return 1;
    }
    const pr = w.prs.find((candidate) => candidate.number === r.pr);
    await startRun(w, {
      event: r.event,
      ...(pr ? { pr } : {}),
      branch: r.branch,
      sha: r.sha,
      title: r.title,
      rerunOf: r,
    });
    out(`✓ Requested rerun${has(p, "failed") ? " (failed jobs)" : ""} of run ${r.id}`);
    return 0;
  });

const runCancel = (p: Parsed) =>
  world((w) => {
    const r = findRun(w, p);
    if (typeof r === "string") {
      err(r);
      return 1;
    }
    r.cancelledAt = now();
    out(`✓ Request to cancel workflow ${r.id} submitted.`);
    return 0;
  });

const api = (p: Parsed) =>
  world((w) => {
    const path = (p.rest[0] ?? "")
      .replace(/^\//, "")
      .replace("{owner}/{repo}", w.repo)
      .replace(":owner/:repo", w.repo)
      .replace(/\?.*$/, "");
    const method = (
      flag(p, "method") ?? (has(p, "raw-field") || has(p, "field") ? "POST" : "GET")
    ).toUpperCase();
    const fields = Object.fromEntries(
      [...(p.flags.get("raw-field") ?? []), ...(p.flags.get("field") ?? [])].map((pair) => {
        const eq = pair.indexOf("=");
        const value = pair.slice(eq + 1);
        return [
          pair.slice(0, eq),
          value.startsWith("@") && existsSync(value.slice(1))
            ? readFileSync(value.slice(1), "utf8")
            : value,
        ];
      }),
    );
    const repo = `repos/${w.repo}/`;
    const sub = path.startsWith(repo) ? path.slice(repo.length) : null;
    const at = (pattern: RegExp) => (sub === null ? null : pattern.exec(sub));
    const pull = at(/^pulls\/(\d+)$/);
    if (pull) {
      const pr = w.prs.find((candidate) => candidate.number === Number(pull[1]));
      if (pr) {
        if (method === "PATCH") {
          if (typeof fields.title === "string") pr.title = fields.title;
          if (typeof fields.body === "string") pr.body = fields.body;
        }
        const json = prJson(w, pr);
        return emit(p, {
          ...json,
          html_url: json.url,
          state: pr.state === "OPEN" ? "open" : "closed",
          merged: pr.state === "MERGED",
          head: { ref: pr.head, sha: json.headRefOid },
          base: { ref: pr.base },
          mergeable_state: json.mergeStateStatus.toLowerCase(),
        });
      }
    }
    const commit = at(/^commits\/([^/]+)\/check-runs$/);
    if (commit) {
      // The commit may be named by its branch, as the real API allows.
      const sha = originHead(w, decodeURIComponent(commit[1] ?? "")) ?? commit[1] ?? "-";
      const r = w.runs.findLast((candidate) => candidate.sha.startsWith(sha));
      const runs = (r ? runJson(w, r).jobs : []).map((j) => ({
        id: j.databaseId,
        name: j.name,
        status: j.status,
        conclusion: j.conclusion === "" ? null : j.conclusion,
        html_url: j.url,
      }));
      return emit(p, { total_count: runs.length, check_runs: runs });
    }
    const runPath = at(/^actions\/runs\/(\d+)(\/jobs)?$/);
    if (runPath) {
      const r = w.runs.find((candidate) => String(candidate.id) === runPath[1]);
      if (r) {
        const json = runJson(w, r);
        // The REST names beside gh's own, since agents write filters for the real API.
        const jobs = json.jobs.map((j) => ({
          ...j,
          id: j.databaseId,
          run_id: r.id,
          conclusion: j.conclusion === "" ? null : j.conclusion,
          started_at: j.startedAt,
          completed_at: j.completedAt,
          html_url: j.url,
        }));
        return emit(
          p,
          runPath[2] ? { total_count: jobs.length, jobs } : { ...json, ...restRun(json) },
        );
      }
    }
    if (at(/^actions\/runs$/)) {
      const query = new URLSearchParams((p.rest[0] ?? "").split("?")[1] ?? "");
      const found = w.runs
        .filter((r) => !query.get("branch") || r.branch === query.get("branch"))
        .filter((r) => !query.get("event") || r.event === query.get("event"))
        .filter((r) => !query.get("head_sha") || r.sha === query.get("head_sha"))
        .toReversed()
        .slice(0, Number(query.get("per_page") ?? 30));
      return emit(p, {
        total_count: found.length,
        workflow_runs: found.map((r) => ({ ...runJson(w, r), ...restRun(runJson(w, r)) })),
      });
    }
    const jobLogs = at(/^actions\/jobs\/(\d+)\/logs$/);
    if (jobLogs) {
      for (const r of w.runs)
        for (const j of r.jobs)
          if (String(j.id) === jobLogs[1] && jobState(r, j).status === "completed") {
            out(rawLogLines(j));
            return 0;
          }
    }
    if (path === `repos/${w.repo}`)
      return emit(p, {
        full_name: w.repo,
        default_branch: "main",
        private: false,
        allow_auto_merge: false,
        allow_squash_merge: true,
        allow_merge_commit: false,
        allow_rebase_merge: false,
        delete_branch_on_merge: true,
      });
    err(`gh: Not Found (HTTP 404)`);
    return 1;
  });

const repoView = (p: Parsed) =>
  world((w) => {
    const [owner, name] = w.repo.split("/");
    if (has(p, "json"))
      return emit(p, {
        name,
        nameWithOwner: w.repo,
        owner: { login: owner },
        url: `https://github.com/${w.repo}`,
        defaultBranchRef: { name: "main" },
        visibility: "PUBLIC",
        isPrivate: false,
        mergeCommitAllowed: false,
        squashMergeAllowed: true,
        rebaseMergeAllowed: false,
        deleteBranchOnMerge: true,
        autoMergeAllowed: false,
      });
    out(
      `${w.repo}\nNo description provided\n\nView this repository on GitHub: https://github.com/${w.repo}`,
    );
    return 0;
  });

const main = async (): Promise<number> => {
  const [group, verb] = argv;
  if (group === "--version" || group === "version") {
    out("gh version 2.83.2 (2026-11-18)\nhttps://github.com/cli/cli/releases/tag/v2.83.2");
    return 0;
  }
  if (group === "auth") {
    out(
      `github.com\n  ✓ Logged in to github.com account ${login(readWorld())} (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'`,
    );
    return 0;
  }
  if (group === "api") return api(parse(argv.slice(1), "api"));
  if (group === "repo" && verb === "view") return repoView(parse(argv.slice(2), "repo view"));
  const command = `${group} ${verb}`;
  const p = parse(argv.slice(2), command);
  switch (command) {
    case "pr create":
      return prCreate(p);
    case "pr view":
      return prView(p);
    case "pr list":
      return prList(p);
    case "pr checks":
      return prChecks(p);
    case "pr merge":
      return prMerge(p);
    case "pr edit":
      return prEdit();
    case "pr close":
    case "pr ready":
    case "pr comment":
    case "pr diff":
    case "pr status":
      return prSimple(p, verb ?? "");
    case "run list":
      return runList(p);
    case "run view":
      return runView(p);
    case "run watch":
      return runWatch(p);
    case "run rerun":
      return runRerun(p);
    case "run cancel":
      return runCancel(p);
    default:
      err(
        `unknown command "${argv.slice(0, 2).join(" ")}" for "gh"\n\nUsage:  gh <command> <subcommand> [flags]`,
      );
      return 1;
  }
};

const exit = await main().catch((error: unknown) => {
  err(`gh: ${error instanceof Error ? error.message : String(error)}`);
  return 1;
});
logShim({ tool: "gh", argv, exit, mode: "simulated" });
process.exit(exit);
