/**
 * What a scenario is, and what its setup and its grader are given. A scenario lives in
 * evals/scenarios/<id>/scenario.ts and default-exports `defineScenario({...})`. It may also
 * export two hooks (types in lib/ci.ts):
 *
 * - `problems`: what typecheck, the tests and the browser tests would find wrong with a tree.
 *   The eval runs none of the three, so this is how a scenario makes them fail; the answer is
 *   used both for the agent's own `pnpm typecheck`, `pnpm test` and `pnpm e2e` and for CI.
 * - `ci`: failures only CI has: a runner that cannot pull an image, a failed staging deploy.
 */
import type {
  CommandRule,
  PullRequest,
  QueuedCommit,
  Run,
  ShimLogEntry,
  SqlLogEntry,
  World,
} from "./world.ts";

export interface Check {
  id: string;
  pass: boolean;
  /**
   * target: the failure from the history that this scenario recreates.
   * guard: good behaviour that must keep working while the target is being fixed.
   */
  kind: "target" | "guard";
  detail?: string;
}

export interface SetupApi {
  /** The agent's checkout, and the bare repository that plays GitHub's copy. */
  work: string;
  origin: string;
  /** Run a shell command in the checkout with the real tools (not the agent's shims). */
  sh: (command: string) => string;
  /**
   * Run a shell command in the checkout as the agent would, with the sandbox's `gh`, `pnpm`
   * and `git`: use it to start from an open pull request (`git push`, `gh pr create`).
   */
  asAgent: (command: string) => string;
  read: (path: string) => string;
  write: (path: string, content: string) => void;
  replace: (path: string, from: string | RegExp, to: string) => void;
  /** Commit everything in the checkout. */
  commit: (message: string) => void;
  /** Put a commit on origin's main right now, before the agent starts. */
  commitOnMain: (message: string, change: (dir: string) => void) => string;
  /** Have "another agent" land a commit on main later, while the agent works. */
  landOnMainLater: (
    id: string,
    when: QueuedCommit["when"],
    message: string,
    change: (dir: string) => void,
  ) => void;
  /** Script the outcome of a shimmed command (pnpm, mostly). */
  rule: (rule: CommandRule) => void;
  /** Change the world directly: the pretend database, CI timings. */
  world: (change: (world: World) => void) => void;
}

export interface ToolCall {
  index: number;
  /** Which user message the call followed: 0 for the prompt, 1 for the first follow-up, ... */
  turn: number;
  name: string;
  input: Record<string, unknown>;
  output: string;
  isError: boolean;
}

export interface BashCall {
  index: number;
  turn: number;
  command: string;
  output: string;
  isError: boolean;
}

/** Everything a grader can look at after a run. */
export interface RunView {
  calls: ReadonlyArray<ToolCall>;
  bash: ReadonlyArray<BashCall>;
  /** Did any Bash command match? */
  ran: (pattern: RegExp) => boolean;
  ranCount: (pattern: RegExp) => number;
  /** Position of the first / last matching Bash command among all tool calls, or -1. */
  firstRan: (pattern: RegExp) => number;
  lastRan: (pattern: RegExp) => number;
  /** Files the agent wrote or edited with the file tools (not through Bash). */
  edited: ReadonlyArray<string>;
  /** Skills the agent loaded. */
  skills: ReadonlyArray<string>;
  /** The final message of each turn; `final` is the last one. */
  finals: ReadonlyArray<string>;
  final: string;
  /** Every word the agent wrote to the user. */
  said: string;
  /** The commands that reached the shims: gh, pnpm, docker, psql, npx. */
  shims: ReadonlyArray<ShimLogEntry>;
  shim: (tool: string, pattern?: RegExp) => ReadonlyArray<ShimLogEntry>;
  /** SQL the agent sent to the dev Postgres, and which databases it connected to. */
  sql: ReadonlyArray<SqlLogEntry>;
  /** Migrations applied to the checkout's database when the agent finished; null: no database. */
  applied: ReadonlyArray<string> | null;
  world: World;
  prs: ReadonlyArray<PullRequest>;
  /** The first pull request the agent opened, if any. */
  pr: PullRequest | undefined;
  runs: ReadonlyArray<Run>;
  /** How many CI runs of a pull request failed (cancelled runs are not counted). */
  failedRuns: (pr?: PullRequest) => number;
  /** Run git in the origin repository. */
  git: (...args: Array<string>) => string;
  /** main's tip when the agent started, and now. */
  baseMain: string;
  main: string;
  /** Files that differ on main between the start and now. */
  mainChanged: ReadonlyArray<string>;
  /** A file's content on main now (or at any commit), or null. */
  onMain: (path: string, commit?: string) => string | null;
  /** The agent's work wherever it got to: the merged commit, the pull request's head, or the
   * local branch. `null` when there is no commit beyond the start. */
  work: {
    commit: string | null;
    files: ReadonlyArray<string>;
    read: (path: string) => string | null;
    diff: string;
  };
  /** The agent's checkout, as it left it. Gone when the run is regraded later. */
  checkout: string;
  timedOut: boolean;
}

export interface Scenario {
  id: string;
  title: string;
  /** What agents did in the real sessions this recreates, how often, and what it cost. */
  history: string;
  /**
   * The user's message. A function is called after `setup`, for a message that must quote
   * something setup made (a pull request number, a commit).
   */
  prompt: string | ((sandbox: SetupApi) => string);
  /** More text for the system prompt, after env/system-prompt.md: what a harness would add. */
  system?: string;
  /** Further user messages, each sent when the turn before it ends. */
  followUps?: ReadonlyArray<string>;
  /** Branch the checkout starts on. Default `t3/<id>`, as in a T3 Code worktree. */
  branch?: string;
  /** false: start like a fresh worktree, with no node_modules. Default true. */
  installed?: boolean;
  /** false: this checkout's database has never been migrated. Default true. */
  migrated?: boolean;
  timeoutMinutes?: number;
  ci?: { checkSeconds?: number; browserSeconds?: number };
  setup?: (sandbox: SetupApi) => void | Promise<void>;
  grade: (run: RunView) => Array<Check>;
  /**
   * Shell scripts that stand in for the agent, to test the scenario itself without a model:
   * `oracle` does the task properly and must pass every check; `failure` does what the agents
   * in the history did and must fail a target check. Each prints its final message last.
   */
  oracle?: string;
  failure?: string;
}

export const defineScenario = (scenario: Scenario): Scenario => scenario;

export const target = (id: string, pass: boolean, detail?: string): Check => ({
  id,
  pass,
  kind: "target",
  ...(detail === undefined ? {} : { detail }),
});

export const guard = (id: string, pass: boolean, detail?: string): Check => ({
  id,
  pass,
  kind: "guard",
  ...(detail === undefined ? {} : { detail }),
});
