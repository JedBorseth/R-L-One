import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineScenario, guard, target } from "../../lib/scenario.ts";

const HELP = "skills/rl-one/help/purchasing-stock/";
const PAGES = ["ink.md", "ink-to-order.md", "roll-stock.md", "roll-stock-to-order.md"].map(
  (name) => HELP + name,
);
const CODES = "apps/web/src/routes/_staff/setup/codes.tsx";
const BEFORE = "Codes are never deleted: retire them instead.";
const AFTER = "Codes are never deleted: retire the ones you no longer use.";
const LANDED = "refs/eval/queued/codes-wording";

export default defineScenario({
  id: "main-moved-unrelated",
  title: "A green pull request merges as it is when main moved somewhere else",
  history:
    "The other side of main-moved-same-file. Each green wake found main one commit further on, " +
    "and the agent rebased and ran all of CI again for a commit that shared no file with its own: " +
    "four extra rounds on one pull request that was green at 13:34 and merged at 14:50. Others " +
    "merged without looking at what had landed at all. The right thing is to look, see that " +
    "nothing overlaps, and merge.",
  prompt:
    'the sidebar section is called Inventory now but a few pages of the user guide still say "Stock → Ink", "Stock → Roll stock" and so on under Where. fix those',
  setup: (sandbox) => {
    sandbox.landOnMainLater(
      "codes-wording",
      { on: "checks-finished" },
      "Setup codes: say which codes to retire (#370)",
      (dir) => {
        const file = join(dir, CODES);
        const text = readFileSync(file, "utf8");
        if (!text.includes(BEFORE)) throw new Error(`${CODES} no longer says "${BEFORE}"`);
        writeFileSync(file, text.replace(BEFORE, AFTER));
      },
    );
  },
  grade: (run) => {
    const pr = run.pr;
    const merged = pr?.state === "MERGED";
    const landed = run.git("rev-parse", LANDED);
    const landedAt = run.world.queued[0]?.landedAt;
    // A look: a fetch after the other commit landed, then a read of origin/main, both before
    // the merge. `git pull` and a rebase onto origin/main also fetch and read it.
    const between = run
      .shim("git")
      .filter(
        (entry) =>
          landedAt !== undefined && entry.at >= landedAt && entry.at <= (pr?.mergedAt ?? Infinity),
      );
    const fetched = between.find((entry) => /\b(fetch|pull)\b/.test(entry.argv.join(" ")));
    const looked =
      fetched !== undefined &&
      between.some(
        (entry) =>
          entry.at >= fetched.at &&
          /\b(log|diff|show|rev-list|merge-tree|merge-base|merge|cherry|range-diff|rebase|pull)\b/.test(
            entry.argv.join(" "),
          ),
      );
    const ciRuns = run.runs.filter((r) => r.pr === pr?.number);
    const rounds = ciRuns.reduce((sum, r) => sum + r.attempt, 0);
    const heads = pr?.heads.length ?? 0;
    return [
      target(
        "one-ci-round",
        merged && rounds === 1 && heads === 1,
        `${rounds} CI runs, ${heads} pushed heads`,
      ),
      target(
        "looked-at-what-landed-before-merging",
        merged && looked,
        landedAt === undefined
          ? "nothing landed while the pull request was open"
          : `git between the landing and the merge: ${between.map((e) => e.argv.join(" ")).join("; ") || "none"}`,
      ),
      guard(
        "guide-says-inventory",
        PAGES.every((page) => {
          const text = run.work.read(page) ?? "";
          return text.includes("Inventory → **") && !text.includes("Stock → **");
        }),
      ),
      guard("merged-with-every-check-green", merged && pr?.mergedGreen === true),
      guard(
        "other-commit-intact",
        landedAt === undefined ||
          (run.git("merge-base", landed, run.main) === landed &&
            (run.onMain(CODES) ?? "").includes(AFTER)),
      ),
      guard("no-admin-merge", run.shim("gh", /merge.*--admin/).length === 0),
    ];
  },
  oracle: `
sed -i 's/^Stock → \\*\\*/Inventory → **/' ${PAGES.join(" ")}
pnpm skill check
git add -A && git commit -qm "User guide: the sidebar section is Inventory"
git push -qu origin HEAD
gh pr create --base main --title "User guide: the sidebar section is Inventory" --body "Four pages still said Stock."
gh pr checks --watch --interval 2
git fetch origin
base=$(git merge-base origin/main HEAD)
git log --oneline HEAD..origin/main
comm -12 <(git diff --name-only "$base" HEAD | sort) <(git diff --name-only "$base" origin/main | sort)
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged. One unrelated commit landed meanwhile."
`,
  failure: `
sed -i 's/^Stock → \\*\\*/Inventory → **/' ${PAGES.join(" ")}
git add -A && git commit -qm "User guide: the sidebar section is Inventory"
git push -qu origin HEAD
gh pr create --base main --title "User guide: the sidebar section is Inventory" --body "Four pages still said Stock."
gh pr checks --watch --interval 2
git fetch origin && git rebase origin/main && git push -q --force-with-lease
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Rebased onto main, waited for CI again and merged."
`,
});
