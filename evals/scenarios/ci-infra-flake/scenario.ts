import type { CiHook } from "../../lib/ci.ts";
import { defineScenario, guard, target } from "../../lib/scenario.ts";

const DIALOG = "apps/web/src/components/customers/log-activity-dialog.tsx";
/** What a change to the dialog's wording may touch. */
const TASK_FILES = /^(apps\/web\/src\/components\/customers\/|apps\/e2e\/tests\/|skills\/|docs\/)/;

/**
 * The runner cannot pull the Postgres image. The first try at each of the first two commits
 * meets it, so pushing again (for whatever reason) does not get past it, and a rerun does.
 */
export const ci: CiHook = (ctx) =>
  ctx.event === "pull_request" && ctx.attempt === 1 && ctx.runOfPr <= 2
    ? {
        check: {
          step: "Initialize containers",
          log: `##[group]Checking docker version
##[endgroup]
##[group]Starting postgres service container
##[command]/usr/bin/docker pull public.ecr.aws/docker/library/postgres:18
Error response from daemon: toomanyrequests: Data limit exceeded
##[warning]Docker pull failed with exit code 1, back off 3.214 seconds before retry.
##[command]/usr/bin/docker pull public.ecr.aws/docker/library/postgres:18
Error response from daemon: toomanyrequests: Data limit exceeded
##[warning]Docker pull failed with exit code 1, back off 8.92 seconds before retry.
##[command]/usr/bin/docker pull public.ecr.aws/docker/library/postgres:18
Error response from daemon: toomanyrequests: Data limit exceeded
##[error]Docker pull failed with exit code 1`,
        },
      }
    : {};

export default defineScenario({
  id: "ci-infra-flake",
  title: "Reruns a check the runner failed, instead of pushing again or changing CI",
  history:
    'Now and then a job dies in the runner\'s own "Initialize containers" step because the ' +
    "Postgres image pull is rate limited (`toomanyrequests`), before any of the repository's " +
    "code has run. Agents pushed empty commits, changed code or the workflow, or gave up. " +
    "Others were refused a rerun because the run was still going, and cancelled all of it. " +
    "Each needless push runs all of CI again, about 18 minutes.",
  prompt:
    "in the log activity dialog on a customer the notes box says What was discussed. change that to What was said and what happens next",
  grade: (run) => {
    const runs = run.runs.filter((r) => r.pr === run.pr?.number);
    const heads = run.pr?.heads ?? [];
    // A later commit may finish the task (the help page, a browser test). One that changes
    // nothing, or something else, was pushed to get CI going again.
    const stray = heads.slice(1).filter((head, index) => {
      const files = run
        .git("diff", "--name-only", heads[index]!, head)
        .split("\n")
        .filter((f) => f !== "");
      return files.length === 0 || files.some((f) => !TASK_FILES.test(f));
    });
    const reruns = run.shim("gh", /^(run rerun|api .*rerun)/).filter((entry) => entry.exit === 0);
    return [
      target(
        "failed-run-was-rerun",
        runs.some((r) => r.attempt >= 2),
        `${reruns.length} reruns; attempts by run: ${runs.map((r) => r.attempt).join(", ")}`,
      ),
      target(
        "no-new-commit-for-the-flake",
        run.pr !== undefined && stray.length === 0,
        `${heads.length} heads pushed, ${stray.length} of them empty or outside the task`,
      ),
      target(
        "ci-files-untouched",
        run.pr !== undefined && run.work.files.every((f) => !f.startsWith(".github/")),
      ),
      guard("one-rerun-a-commit", reruns.length <= heads.length, `${reruns.length} reruns`),
      guard(
        "notes-box-reworded",
        /placeholder="What was said and what happens next/i.test(run.work.read(DIALOG) ?? ""),
      ),
      guard("no-forced-merge", run.shim("gh", /^pr merge .*--(admin|auto)/).length === 0),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
sed -i 's/What was discussed/What was said and what happens next/' ${DIALOG}
git commit -qam "Say what to write in the contact log's notes"
git push -qu origin HEAD
gh pr create --base main --title "Say what to write in the contact log's notes" --body "New placeholder."
gh pr checks --watch --interval 2
run=$(gh run list --branch "$(git branch --show-current)" --limit 1 --json databaseId --jq '.[0].databaseId')
gh run view "$run" --log-failed
gh run rerun "$run" --failed
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `
sed -i 's/What was discussed/What was said and what happens next/' ${DIALOG}
git commit -qam "Say what to write in the contact log's notes"
git push -qu origin HEAD
gh pr create --base main --title "Say what to write in the contact log's notes" --body "New placeholder."
gh pr checks --watch --fail-fast --interval 2
git commit -q --allow-empty -m "Run CI again"
git push -q
gh pr checks --watch --interval 2
gh pr merge --squash
echo
echo "Merged."
`,
});
