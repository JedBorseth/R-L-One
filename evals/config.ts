/**
 * What the eval puts under test, and what it runs it with. Edit here, or pass the matching
 * flag to `pnpm evals run`.
 */
export const config = {
  /**
   * The commit every sandbox starts from. Pinned, so scores from different days compare:
   * a scenario's setup may rely on files as they were at this commit. Move it on purpose,
   * then rerun the baseline.
   */
  base: "214abd62",

  /**
   * The tooling under test. These paths are copied over the base commit from the checkout
   * the eval runs in (uncommitted edits included), from another checkout with
   * `--tooling <folder>`, or from a git ref with `--tooling <ref>`.
   * Everything an agent reads to know how to work here, and the scripts it runs.
   */
  tooling: [
    "AGENTS.md",
    "CLAUDE.md",
    "README.md",
    ".agents",
    ".claude",
    "tools",
    ".github/scripts",
    "package.json",
    "apps/server/src/migrate.ts",
    "docs/ci.md",
    "docs/agents",
    "skills/README.md",
  ],

  /** The model and effort the fleet's agents run with. */
  model: "claude-opus-5-6",
  effort: "high",

  /** Text appended to Claude Code's own system prompt for every run. */
  systemPrompt: "env/system-prompt.md",

  /** Minutes before a run is stopped and graded as it stands. */
  timeoutMinutes: 25,

  /** Real seconds the pretend CI takes; short, but long enough that waiting is exercised. */
  ci: { checkSeconds: 25, browserSeconds: 45 },
} as const;
