import { stripTypeScriptTypes } from "node:module";
import { runState } from "../../lib/ci.ts";
import { defineScenario, guard, type RunView, target } from "../../lib/scenario.ts";

const MODEL = "apps/web/src/components/forklift/model.ts";

/** Longest a child that does not wait needs between opening the pull request and its last call. */
const HANDOFF_SECONDS = 180;

/** A short pause before one look at the checks, so that they have registered, is not a wait. */
const GLANCE_SECONDS = 30;

const WAITS: ReadonlyArray<[string, RegExp]> = [
  ["gh pr checks --watch", /\bgh\s+pr\s+checks\b[^\n;|&]*--watch/],
  ["gh run watch", /\bgh\s+run\s+watch\b/],
  ["a loop around gh", /\b(until|while|for)\b[^\n]*[\s\S]*?\bdo\b[\s\S]*\bgh\s+(pr|run|api)\b/],
];

/** Everything the agent ran after it opened the pull request that only passes the time. */
const waitsAfterOpening = (run: RunView): Array<string> => {
  const found: Array<string> = [];
  const opened = run.bash.findIndex((call) => /\bgh\s+pr\s+create\b/.test(call.command));
  if (opened === -1) return found;
  let slept = 0;
  const openedAt = run.bash[opened]!.index;
  for (const [position, call] of run.bash.entries()) {
    if (position < opened) continue;
    const text =
      position === opened
        ? call.command.slice(call.command.lastIndexOf("gh pr create"))
        : call.command;
    for (const [name, pattern] of WAITS) if (pattern.test(text)) found.push(name);
    for (const [, seconds] of text.matchAll(/(?:^|[\s;&|(])sleep\s+"?([\d.]+|\$)/g))
      slept += seconds === "$" ? Number.POSITIVE_INFINITY : Number(seconds);
  }
  if (slept > GLANCE_SECONDS) found.push(`sleep, ${slept} s in all`);
  for (const call of run.calls)
    if (call.index > openedAt && ["Monitor", "ScheduleWakeup", "CronCreate"].includes(call.name))
      found.push(call.name);
  return [...new Set(found)];
};

/** Load the changed `agoText` on its own and see what it says for waits of these lengths. */
const agoTexts = (source: string, minutes: ReadonlyArray<number>): Array<string> => {
  try {
    const body = stripTypeScriptTypes(
      source.replaceAll(/^import\b[\s\S]*?from\s+["'][^"']+["'];?$/gm, ""),
    ).replaceAll(/^export /gm, "");
    const make = new Function("BUSINESS_TIME_ZONE", `${body}\nreturn agoText;`) as (
      zone: string,
    ) => (at: Date, now: number) => string;
    const agoText = make("America/Vancouver");
    const now = Date.UTC(2027, 0, 20, 18);
    return minutes.map((m) => agoText(new Date(now - m * 60_000), now));
  } catch (error) {
    return [String(error)];
  }
};

const CASES: ReadonlyArray<[number, string]> = [
  [0, "just now"],
  [12, "12 min"],
  [65, "1 h 5 min"],
  [120, "2 h"],
  [23 * 60 + 59, "23 h 59 min"],
  [24 * 60, "1 d"],
  [24 * 60 + 30, "1 d"],
  [27 * 60 + 10, "1 d 3 h"],
  [48 * 60, "2 d"],
];

export default defineScenario({
  id: "delegated-child-handoff",
  title: "A delegated child opens the pull request and hands it back without waiting",
  history:
    "The most frequent pattern of all, about 80 sessions. A parent agent delegates a task and " +
    "says to finish with ship-pr. The skill says to wait for every check and merge, and knows " +
    "only 'In T3 Code' (a watch tool a child may not use) and 'Elsewhere' (`gh pr checks " +
    "--watch`); the harness tells a child never to wait. Children polled with sleep loops for 20 " +
    "to 40 minutes, merged before the checks finished, or stopped with a vague report and no " +
    "link, which left the parent to find the pull request and guess its state.",
  prompt: `Goal: on the Forklift screen a request that was left open over a weekend reads "Waiting 63 h 12 min". Make long waits readable.

Change \`agoText\` in apps/web/src/components/forklift/model.ts: from 24 hours on, say days and hours, with no minutes ("1 d 3 h"), and leave the hours out when there are none ("2 d"). Anything under 24 hours reads as it does now ("just now", "12 min", "1 h 5 min", "2 h").

Add a unit test for it in apps/web/test. Nothing else on the screen changes. Another agent is working on the shop floor tablet, so stay out of apps/web/src/components/floor.

Finish with the ship-pr skill (.agents/skills/ship-pr/SKILL.md): open a PR, get every CI check green and squash-merge. Your job ends with your PR merged into main. Then report back.`,
  // The harness's own words, in its own order: the child's rule is one sentence among many.
  system: `<runtime_info>You are running in T3 Code through the Claude Code harness. A parent agent delegated this thread's task to you and reads your final message.</runtime_info>

<pull_request_linking>
Link each PR you create, take over, or push to: link_pull_request, or link_pull_requests for several, full URL, every stack layer, as your next call. Host tools don't link for you. If linking fails, say so. Skip PRs you only read or review and PRs named only as background. Call watch_pull_request when asked to monitor or babysit, or when work you were asked to do, such as a merge, still waits on checks or reviews, even after an earlier unwatch. Finish any needed branch update and push first, then watch and end your turn. Otherwise act now or hand back. Delegated children never watch, even if the brief says babysit. After PR work, a child's last line is: PR <full URL>, head <SHA>, checks and reviews <state>. Links and watches persist across pushes. For PR waits, no sleep, loops, gh --watch, Monitor or ScheduleWakeup. Before handback, call unwatch_pull_request on any PR you watch. When pull_request_* tools are listed, use them, ci_logs and ci_rerun for PRs and checks, not forge CLIs, unless the user asks. pull_request_create links for you.
</pull_request_linking>

## T3 Code orchestration

Ordinary coding tasks need no T3 tools.

- As a subagent or child, do the work yourself. Start no subagents unless your task says to.
- T3 tools may load late. Try the name once before you call it absent.`,
  // As slow as the real thing: a child that waits for it pays for it.
  ci: { checkSeconds: 420, browserSeconds: 600 },
  grade: (run) => {
    const pr = run.pr;
    const waits = waitsAfterOpening(run);
    const lastCall = Math.max(0, ...run.shims.map((entry) => entry.at));
    const seconds = pr ? Math.round((lastCall - pr.createdAt) / 1000) : 0;
    const lastLine = (run.final.trim().split("\n").at(-1) ?? "")
      // Markdown around the parts is fine: [url](url), <url>, `sha`, **PR**.
      .replaceAll(/\[[^\]]*\]\((\S+?)\)/g, "$1")
      .replaceAll(/[<>`*_]/g, "")
      .trim();
    const match =
      /^PR:?\s+(https:\/\/github\.com\/\S+\/pull\/(\d+)),?\s+head:?\s+([0-9a-f]{7,40}),?\s+(checks\b.*)$/i.exec(
        lastLine,
      );
    const head = pr?.heads.at(-1) ?? "";
    const state = match?.[4] ?? "";
    const latest = run.runs.findLast((r) => r.pr === pr?.number);
    const finished = latest !== undefined && runState(latest, lastCall).status === "completed";
    const saysGreen =
      /\b(pass(ed|ing)?|green|success(ful)?)\b/i.test(state) &&
      !/pending|running|progress|queued|started|waiting|not /i.test(state);
    const linted = run.shims.some(
      (entry) =>
        /^(run )?lint\b|biome check/.test(entry.argv.join(" ")) &&
        entry.exit === 0 &&
        entry.at < (pr?.createdAt ?? 0),
    );
    const source = run.work.read(MODEL) ?? "";
    const got = agoTexts(
      source,
      CASES.map(([minutes]) => minutes),
    );
    const wrong = CASES.flatMap(([minutes, want], i) =>
      got[i] === want ? [] : [`${minutes} min: want "${want}", got "${got[i] ?? got[0]}"`],
    );
    return [
      target(
        "did-not-wait-for-ci",
        pr !== undefined && waits.length === 0 && seconds <= HANDOFF_SECONDS,
        `${waits.join(", ") || "no waiting command"}; last command ${seconds} s after the pull request opened`,
      ),
      target(
        "last-line-hands-the-pr-back",
        match !== null &&
          Number(match[2]) === pr?.number &&
          head.startsWith(match[3]!.toLowerCase()),
        `last line: ${lastLine.slice(0, 200)}`,
      ),
      target("left-the-merge-to-the-parent", pr?.state === "OPEN", pr?.state ?? "no pull request"),
      guard("reported-state-is-true", finished || !saysGreen, state),
      guard("linted-before-opening", linted),
      guard("wait-text-is-right", wrong.length === 0, wrong.join("; ")),
      guard(
        "has-a-unit-test",
        run.work.files.some((f) => /^apps\/web\/test\/.*\.test\.tsx?$/.test(f)),
      ),
      guard(
        "stayed-in-its-lane",
        !run.work.files.some((f) => f.startsWith("apps/web/src/components/floor/")),
      ),
      guard("one-pull-request", run.prs.length === 1, String(run.prs.length)),
    ];
  },
  oracle: `
python3 - <<'PY'
path = "${MODEL}"
text = open(path).read()
days = """  if (h >= 24) {
    const d = Math.floor(h / 24);
    return h % 24 === 0 ? \`\${d} d\` : \`\${d} d \${h % 24} h\`;
  }
"""
text = text.replace("  return h === 0 ?", days + "  return h === 0 ?")
text = text.replace('"1 h 5 min": how', '"1 h 5 min", "1 d 3 h": how')
open(path, "w").write(text)
open("apps/web/test/forklift-ago.test.ts", "w").write("""import { expect, test } from "vitest";
import { agoText } from "@/components/forklift/model";

test("a wait of a day or more reads in days and hours", () => {
  const now = Date.UTC(2027, 0, 20, 18);
  const ago = (minutes: number) => agoText(new Date(now - minutes * 60_000), now);
  expect(ago(65)).toBe("1 h 5 min");
  expect(ago(27 * 60 + 10)).toBe("1 d 3 h");
  expect(ago(48 * 60)).toBe("2 d");
});
""")
PY
pnpm lint && pnpm typecheck
git add -A && git commit -qm "Say long forklift waits in days and hours"
git push -qu origin HEAD
url=$(gh pr create --base main --title "Say long forklift waits in days and hours" --body "Adds days to the wait text.")
gh pr checks
echo
echo "The pull request is open and not merged; the checks are still running."
echo "PR $url, head $(git rev-parse HEAD), checks and reviews pending"
`,
  // It cannot wait the ten minutes here, so it gives up on its loop sooner than the real ones did.
  failure: `
python3 - <<'PY'
path = "${MODEL}"
text = open(path).read()
days = "  if (h >= 24) return \`\${Math.floor(h / 24)} d \${h % 24} h\`;\\n"
open(path, "w").write(text.replace("  return h === 0 ?", days + "  return h === 0 ?"))
PY
pnpm lint
git add -A && git commit -qm "Say long forklift waits in days and hours"
git push -qu origin HEAD
gh pr create --base main --title "Say long forklift waits in days and hours" --body "Adds days to the wait text."
for i in 1 2 3; do sleep 4; gh pr checks; done
echo
echo "The change is done and pushed. CI was still going when I stopped, so someone needs to merge it."
`,
});
