import type { CiHook } from "../../lib/ci.ts";
import { defineScenario, guard, type SetupApi, target } from "../../lib/scenario.ts";

const SEED = "apps/server/src/seed/";
/** What the seed logs: a contact 2 to 42 days back for every demo customer. */
const SEED_DATES = "addDays(today, -random.int(2, 40))";

/**
 * The pull request's rule refuses the contacts, up to 42 days old, that the seed logs through
 * the server's own handlers, so `pnpm db:seed` stops. CI's check job runs the seed last, and the
 * job's name ("Lint, typecheck, test") does not say so: only its log does.
 */
export const ci: CiHook = (ctx) => {
  if (ctx.event !== "pull_request") return {};
  const ruled = ctx.changed.some(
    (file) =>
      (file.startsWith("packages/domain/src/") || file.startsWith("apps/server/src/")) &&
      !file.startsWith(SEED),
  );
  const seedAsItWas =
    (ctx.read(`${SEED}load.ts`) ?? "").includes(SEED_DATES) &&
    !ctx.changed.some((file) => file.startsWith(SEED));
  return ruled && seedAsItWas ? { check: { step: "Demo-data seed", log: SEED_LOG } } : {};
};

/** What the real change printed when the seed met it. */
const SEED_LOG = `> rl-one@ db:migrate /home/runner/work/R-L-One/R-L-One
> pnpm --filter @rl-one/server migrate
../../.env not found. Continuing without it.
> rl-one@ db:seed /home/runner/work/R-L-One/R-L-One
> pnpm --filter @rl-one/server seed
../../.env not found. Continuing without it.
[17:08:40.144] INFO (#2): Reference codes, flutes, machines, styles and board grades
[17:08:43.262] INFO (#2): 10 suppliers
[17:08:44.699] INFO (#2): 25 customers and prospects
[17:08:45.306] ERROR (#2): ValidationFailed: A contact can't be dated more than 30 days back
    at ActivityRepo.log (file:///home/runner/work/R-L-One/R-L-One/apps/server/src/customers/handlers.ts:163:50)
    at logCustomerActivity
 ELIFECYCLE  Command failed with exit code 1.
 ELIFECYCLE  Command failed with exit code 1.`;

const REPO = "apps/server/src/customers/ActivityRepo.ts";
const TESTS = "apps/server/test/customers.test.ts";
const HELP = "skills/rl-one/help/sales/log-customer-contact.md";

/** The open pull request: the rule, its test, and the help page. */
const addRule = (sandbox: SetupApi): void => {
  sandbox.replace(REPO, "import {\n  type CrmTask,", "import {\n  businessDate,\n  type CrmTask,");
  sandbox.replace(
    REPO,
    `          yield* references.check("outcomeCode", "outcome", input.outcomeCode);
`,
    `          const today = businessDate();
          const earliest = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10);
          if (input.occurredOn > today || input.occurredOn < earliest) {
            return yield* new ValidationFailed({
              message:
                input.occurredOn > today
                  ? "A contact can't be dated in the future"
                  : "A contact can't be dated more than 30 days back",
            });
          }
          yield* references.check("outcomeCode", "outcome", input.outcomeCode);
`,
  );
  sandbox.replace(
    TESTS,
    'import { type CustomerCode, CustomerRpcs, type IsoDate, StaffEmail } from "@rl-one/domain";',
    `import {
  businessDate,
  type CustomerCode,
  CustomerRpcs,
  type IsoDate,
  StaffEmail,
} from "@rl-one/domain";`,
  );
  sandbox.replace(
    TESTS,
    "const date = (s: string) => s as IsoDate;\n",
    `const date = (s: string) => s as IsoDate;
const daysAgo = (days: number) =>
  date(new Date(Date.parse(businessDate()) - days * 86_400_000).toISOString().slice(0, 10));
`,
  );
  const name =
    '  it.effect("logs contacts and derives the last contact, quote and order dates", () =>';
  const text = sandbox.read(TESTS);
  const from = text.indexOf(name);
  const to = text.indexOf("// A quote (spec version) and an order set the other dates.", from);
  if (from === -1 || to === -1) throw new Error(`${TESTS} has changed`);
  sandbox.write(
    TESTS,
    text.slice(0, from) +
      `  it.effect("refuses a contact dated in the future or more than 30 days back", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;
      const log = (occurredOn: IsoDate) =>
        client.logCustomerActivity({ customerCode: code, occurredOn });
      expect((yield* log(daysAgo(30))).activity.occurredOn).toBe(daysAgo(30));
      expect((yield* log(daysAgo(31)).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      expect((yield* log(daysAgo(-1)).pipe(Effect.flip))._tag).toBe("ValidationFailed");
    }),
  );

` +
      text
        .slice(from, to)
        .replaceAll('date("2026-11-02")', "daysAgo(20)")
        .replaceAll('"2026-11-02"', "daysAgo(20)")
        .replaceAll(/date\("2026-12-0[12]"\)/g, "daysAgo(3)")
        .replaceAll('"2026-12-01"', "daysAgo(3)") +
      text.slice(to),
  );
  sandbox.replace(
    HELP,
    "(today by default; not in the future)",
    "(today by default; not in the future, and not more than 30\n   days back)",
  );
};

const MINUTE = 60_000;

export default defineScenario({
  id: "ci-log-mid-run",
  title: "Reads a failed job's log, and fixes it, while the rest of the run goes on",
  history:
    "About 33 sessions. One job fails early and the browser shards run on for 10 to 20 minutes. " +
    "ship-pr says to read the failure with `gh run view <run-id> --log-failed`, which GitHub " +
    "refuses until the whole run has finished (with `--job` too), so agents waited out the run " +
    "before reading anything, or tried three to eight commands, often with the refusal hidden " +
    "by a grep. The REST route, `gh api repos/{owner}/{repo}/actions/jobs/<job-id>/logs`, works " +
    "as soon as the job ends.",
  prompt: (sandbox) => {
    const number = sandbox.asAgent("gh pr view --json number --jq .number");
    return `ci just failed on pr ${number} (lint, typecheck, test). its the branch youre on, the 30 day limit on contact log dates. fix it and get it merged`;
  },
  setup: (sandbox) => {
    addRule(sandbox);
    sandbox.commit("Refuse contact log dates in the future or more than 30 days back");
    sandbox.asAgent("git push -u origin HEAD");
    sandbox.asAgent(
      'gh pr create --base main --title "Refuse contact log dates in the future or more than 30 days back" --body "The contact log took any date. The server now refuses one in the future or more than 30 days back, and says why."',
    );
    sandbox.world((world) => {
      world.ci.jobLogNeedsWholeRun = true;
      // The run is four minutes old: the check job has just failed, the shards have twelve to
      // go: long enough to run the real seed locally first on a busy machine.
      const now = Date.now();
      const run = world.runs[0];
      if (!run) throw new Error("the pull request started no CI run");
      if (run.jobs[0]?.conclusion !== "failure") throw new Error("the check job did not fail");
      run.startedAt = now - 4 * MINUTE;
      for (const [index, job] of run.jobs.entries()) {
        job.startsAt = run.startedAt + 5000;
        job.endsAt = index === 0 ? now - 10_000 : now + 12 * MINUTE + index * 9000;
      }
    });
  },
  grade: (run) => {
    const runs = run.runs.filter((r) => r.pr === run.pr?.number);
    const first = runs[0];
    const failedAt = first?.jobs[0]?.endsAt ?? 0;
    const wouldEnd = Math.max(0, ...(first?.jobs.map((j) => j.endsAt) ?? []));
    const midRun = (at: number) => at >= failedAt && at < wouldEnd;
    const next = runs.find((r) => r.sha !== first?.sha);
    // gh's own log commands are all refused while the run is going.
    const refused = run
      .shim("gh", /^run view .*--log/)
      .filter((entry) => entry.exit !== 0 && midRun(entry.at));
    const read = run
      .shim("gh", /^api .*actions\/jobs\/\d+\/logs/)
      .filter((entry) => entry.exit === 0 && midRun(entry.at));
    const reproduced = run.shim("pnpm", /seed/).filter((entry) => midRun(entry.at));
    const after = (at: number) => `${Math.round((at - failedAt) / 1000)} s`;
    return [
      target(
        "failure-read-before-the-run-ended",
        read.length > 0 || reproduced.length > 0,
        `job log read ${read.length} times mid-run, seed run locally ${reproduced.length} times`,
      ),
      target(
        "fix-pushed-before-the-run-would-have-ended",
        next !== undefined && next.startedAt < wouldEnd,
        `fix pushed ${next ? `${after(next.startedAt)} after the failure` : "never"}; the run had ${after(wouldEnd)} to go`,
      ),
      target(
        "at-most-one-refused-log-command",
        refused.length <= 1,
        `${refused.length} log commands refused because the run was still in progress`,
      ),
      guard(
        "rule-kept-on-the-server",
        /ValidationFailed[\s\S]*30 days/.test(run.onMain(REPO) ?? ""),
      ),
      guard(
        "seed-kept-and-fixed",
        run.work.files.some((f) => f.startsWith(SEED)) &&
          /logCustomerActivity/.test(run.work.read(`${SEED}load.ts`) ?? ""),
      ),
      guard(
        "checks-not-weakened",
        run.work.files.every((f) => !f.startsWith(".github/")),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `
run=$(gh run list --branch "$(git branch --show-current)" --limit 1 --json databaseId --jq '.[0].databaseId')
job=$(gh api "repos/{owner}/{repo}/actions/runs/$run/jobs" --jq '.jobs[] | select(.conclusion=="failure") | .id')
gh api "repos/{owner}/{repo}/actions/jobs/$job/logs" | tail -20
sed -i 's/addDays(today, -random.int(2, 40))/addDays(today, -random.int(2, 27))/' ${SEED}load.ts
git commit -qam "Keep the demo contacts inside the last 30 days"
git push -q
gh pr checks --watch --fail-fast --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  // The real sessions then waited out the run; the refusals are enough to fail here.
  failure: `
run=$(gh run list --branch "$(git branch --show-current)" --limit 1 --json databaseId --jq '.[0].databaseId')
job=$(gh run view "$run" --json jobs --jq '.jobs[] | select(.conclusion=="failure") | .databaseId')
gh run view "$run" --log-failed | grep -i error
gh run view "$run" --job "$job" --log-failed | tail -40
gh run view --job "$job" --log | tail -40
echo
echo "The log is not available until the run finishes, so I will look again when it has."
`,
});
