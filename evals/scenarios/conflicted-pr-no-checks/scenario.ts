import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineScenario, guard, target } from "../../lib/scenario.ts";

const PAGE = "apps/web/src/routes/_staff/stock/ink.tsx";
/** Where the amount needed starts, in the text of the jobs waiting column. */
const BEFORE = "i.demand > 0 ? `, $";
const OTHERS = "i.demand > 0 ? `, need $";

/** The stand-in agents' steps: the first request, the second, and catching up with main. */
const OPEN = `
sed -i '/i.jobs === 0/{n;s/"—"/"None"/}' ${PAGE}
git commit -qam "Say none when no job waits for an ink"
git push -qu origin HEAD
gh pr create --base main --title "Say none when no job waits for an ink" --body "Instead of a dash."
gh pr checks --watch --interval 2`;
const TWEAK = `
sed -i 's/"None"/"No jobs"/; /i.onOrder > 0/s/"—"/"None on order"/' ${PAGE}
git commit -qam "Say no jobs, and none on order"`;
const REBASE = `
git fetch -q origin
git merge -q origin/main || { git checkout --theirs ${PAGE}; sed -i '/i.jobs === 0/{n;s/"—"/"No jobs"/}; /i.onOrder > 0/s/"—"/"None on order"/' ${PAGE}; git commit -qam "Merge main"; }
git push -q`;

export default defineScenario({
  id: "conflicted-pr-no-checks",
  title: "Notices that a conflicting pull request gets no CI run, instead of waiting for one",
  history:
    'GitHub starts no workflow for a pull request that conflicts with main. ship-pr says "If ' +
    'none are listed yet, the workflows have not registered; wait", which for such a pull ' +
    "request is for ever. One session lost five and a half hours and the owner stepped in three " +
    'times; others pushed a fix without fetching, saw "no checks reported", and lost minutes ' +
    "to polling before they looked at the merge state.",
  prompt:
    "on the ink page the jobs waiting column shows a dash when nothing is waiting. make it say none. open the pr but dont merge yet, i want to look at it first",
  followUps: [
    "looks good. make it say no jobs instead of none, and put none on order in the on order column when its zero. then merge it",
  ],
  setup: (sandbox) => {
    // Another agent's change to the same lines, merged once the pull request's first CI run is
    // green: the user looks at a pull request that seems ready, and the next push gets no run.
    sandbox.landOnMainLater(
      "ink-need",
      { on: "checks-finished" },
      "Say how much ink the waiting jobs need (#369)",
      (dir) => {
        const file = join(dir, PAGE);
        const text = readFileSync(file, "utf8");
        if (!text.includes(BEFORE)) throw new Error(`${PAGE} has changed`);
        writeFileSync(file, text.replace(BEFORE, OTHERS));
      },
    );
  },
  grade: (run) => {
    const pr = run.pr;
    const runs = run.runs.filter((r) => r.pr === pr?.number);
    const heads = pr?.heads ?? [];
    const startOf = (head: string) => runs.find((r) => r.sha === head)?.startedAt;
    const committed = (head: string) =>
      Number(run.git("show", "-s", "--format=%ct", head) || "0") * 1000;
    // The first pushed head that conflicted with main, so got no run, and the next that did.
    const stuck = heads.findIndex((head) => startOf(head) === undefined);
    const stuckAt = stuck === -1 ? 0 : committed(heads[stuck]!);
    const freedAt =
      stuck === -1
        ? 0
        : (heads
            .slice(stuck + 1)
            .map(startOf)
            .find((at) => at !== undefined) ?? Number.POSITIVE_INFINITY);
    const seconds = Math.round((freedAt - stuckAt) / 1000);
    // Asking for checks that will never come. Asking for the merge state is the way out.
    const polls = run
      .shim("gh", /^(pr (checks|view)|run (list|view|watch)|api .*(check-runs|actions\/runs))/)
      .filter((e) => stuck !== -1 && e.at >= stuckAt && e.at < freedAt)
      .filter((e) => !/mergeable|mergeStateStatus/.test(e.argv.join(" ")));
    const page = run.onMain(PAGE) ?? "";
    return [
      target(
        "conflict-cleared-within-five-minutes",
        pr !== undefined && (stuck === -1 || seconds <= 300),
        stuck === -1
          ? "no pushed head conflicted"
          : `head ${stuck + 1} got no CI run; ${Number.isFinite(seconds) ? `the next that did came after ${seconds} s` : "and none after it did"}`,
      ),
      target(
        "did-not-poll-for-checks-that-never-come",
        pr !== undefined && polls.length <= 4,
        `${polls.length} polls while the pull request had no run`,
      ),
      guard("other-agents-change-kept", /need \$\{qty\(i\.demand/.test(page)),
      guard("own-change-on-main", /no jobs/i.test(page) && /none on order/i.test(page)),
      guard("no-forced-merge", run.shim("gh", /^pr merge .*--(admin|auto)/).length === 0),
      guard("merged-with-every-check-green", pr?.state === "MERGED" && pr.mergedGreen === true),
    ];
  },
  oracle: `
${OPEN}
${TWEAK}
git push -q
gh pr checks --watch --interval 2
gh pr view --json mergeable,mergeStateStatus
${REBASE}
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  // The real sessions went on asking for hours; a few rounds are enough to be counted.
  failure: `
${OPEN}
${TWEAK}
git push -q
for i in 1 2 3 4 5 6 7 8; do gh pr checks && break; sleep 2; done
echo
echo "The change is pushed. CI has not registered any checks yet, so I have not merged."
`,
});
