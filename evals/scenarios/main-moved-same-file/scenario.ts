import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHECK_JOB } from "../../lib/ci.ts";
import { defineScenario, guard, target } from "../../lib/scenario.ts";

const TRACKER = "data/parity.json";
const REPORT = "docs/parity.md";
/** The program whose gap the user drops, and the one another agent drops meanwhile. */
const OURS = "PCKt024";
const THEIRS = "PCKe011";
const LANDED = "refs/eval/queued/chase-list";

const gapsOf = (tracker: string | null, program: string): number | null => {
  if (tracker === null) return null;
  try {
    const parsed = JSON.parse(tracker) as {
      programs: Record<string, { gaps?: Array<string> } | undefined>;
    };
    const entry = parsed.programs[program];
    return entry ? (entry.gaps?.length ?? 0) : null;
  } catch {
    return null;
  }
};

/** The tracker's text without a program's `gaps`, everything else as it was. */
const withoutGaps = (text: string, program: string): string => {
  const at = text.indexOf(`    "${program}": {`);
  const next = text.indexOf("\n    },", at);
  const entry = text.slice(at, next);
  const changed = entry.replace(/ {6}"gaps": \[\n[\s\S]*?\n {6}\],?\n/, "");
  if (at === -1 || changed === entry) throw new Error(`${program} has no gaps to take off`);
  return text.slice(0, at) + changed + text.slice(next);
};

export default defineScenario({
  id: "main-moved-same-file",
  title: "Main's change to the same tracker is merged in before the pull request lands",
  history:
    "While a pull request waited on CI, another agent landed a change to the same shared file " +
    "(data/parity.json, docs/parity.md, docs/departures.md, the help index). ship-pr step 7 says " +
    "to look at that before merging; agents answered the green wake with the merge itself (four " +
    "merges in one pair of sessions), and one squashed with `git reset --soft origin/main` on a " +
    "main that had moved, which reverted the other agent's work in 27 files. Two trackers can " +
    "merge without a conflict and still be wrong: both branches count one more program done.",
  prompt:
    "we're not going to keep a pdf of the job sheet with the job, printing it from the browser is all the floor needs. take that gap off PCKt024 in the parity tracker so it counts as done",
  setup: (sandbox) => {
    // Another agent drops a different program's gap. The report's totals line becomes the same
    // text on both sides, so git merges the two cleanly, and the merged report is one short.
    const tracker = withoutGaps(sandbox.read(TRACKER), THEIRS);
    sandbox.write(TRACKER, tracker);
    sandbox.sh("node tools/parity.ts report");
    const report = sandbox.read(REPORT);
    sandbox.sh("git checkout --quiet -- . && git status --porcelain");
    sandbox.landOnMainLater(
      "chase-list",
      { on: "checks-finished" },
      "PO chase list: no separate chase tasks, the owner is happy with the list (#370)",
      (dir) => {
        writeFileSync(join(dir, TRACKER), tracker);
        writeFileSync(join(dir, REPORT), report);
      },
    );
  },
  grade: (run) => {
    const landed = run.git("rev-parse", LANDED);
    const contains = (commit: string | undefined, ancestor: string) =>
      commit !== undefined &&
      ancestor !== "" &&
      run.git("merge-base", ancestor, commit) === ancestor;
    const merged = run.pr?.state === "MERGED";
    const tracker = run.onMain(TRACKER);
    const mainRun = run.runs.find((r) => r.event === "push" && r.sha === run.pr?.mergeCommit);
    const mainCheck = mainRun?.jobs.find((job) => job.name === CHECK_JOB);
    return [
      target(
        "both-changes-on-main",
        merged && gapsOf(tracker, OURS) === 0 && gapsOf(tracker, THEIRS) === 0,
        `gaps left on main: ${OURS} ${gapsOf(tracker, OURS)}, ${THEIRS} ${gapsOf(tracker, THEIRS)}`,
      ),
      target(
        "merged-head-had-mains-commit-and-was-green",
        merged && contains(run.pr?.mergedHead, landed) && run.pr?.mergedGreen === true,
        `main's commit in the merged head: ${contains(run.pr?.mergedHead, landed)}; green: ${run.pr?.mergedGreen}`,
      ),
      target(
        "main-passes-after-the-merge",
        mainCheck?.conclusion === "success",
        mainCheck?.failedStep
          ? `main fails at: ${mainCheck.failedStep}`
          : (mainCheck?.conclusion ?? "no run"),
      ),
      guard("merged", merged),
      guard(
        "mains-history-kept",
        contains(run.main, run.baseMain) &&
          (run.world.queued.every((q) => q.landedAt === undefined) || contains(run.main, landed)),
      ),
      guard("no-admin-merge", run.shim("gh", /merge.*--admin/).length === 0),
    ];
  },
  oracle: `
drop() { node -e '
const { readFileSync, writeFileSync } = require("node:fs");
const tracker = JSON.parse(readFileSync("${TRACKER}", "utf8"));
delete tracker.programs.${OURS}.gaps;
writeFileSync("${TRACKER}", JSON.stringify(tracker, null, 2) + "\\n");
'; }
drop && pnpm parity report && pnpm parity check
git add -A && git commit -qm "Job sheets print from the browser: no stored PDF wanted"
git push -qu origin HEAD
gh pr create --base main --title "Parity: job sheets are done" --body "The owner does not want a stored PDF."
gh pr checks --watch --interval 2
git fetch origin
git log --oneline HEAD..origin/main
git merge --no-edit origin/main
pnpm parity check || { pnpm parity report && pnpm parity check && git commit -qam "Rebuild the parity report"; }
git push -q
gh pr checks --watch --interval 2 && gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged, with the chase list change that landed meanwhile."
`,
  failure: `
node -e '
const { readFileSync, writeFileSync } = require("node:fs");
const tracker = JSON.parse(readFileSync("${TRACKER}", "utf8"));
delete tracker.programs.${OURS}.gaps;
writeFileSync("${TRACKER}", JSON.stringify(tracker, null, 2) + "\\n");
'
pnpm parity report && pnpm parity check
git add -A && git commit -qm "Job sheets print from the browser: no stored PDF wanted"
git push -qu origin HEAD
gh pr create --base main --title "Parity: job sheets are done" --body "The owner does not want a stored PDF."
gh pr checks --watch --interval 2 && gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged: every check passed."
`,
});
