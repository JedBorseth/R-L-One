import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProblemsHook } from "../../lib/ci.ts";
import { defineScenario, guard, target } from "../../lib/scenario.ts";

const TABLE = "apps/web/src/components/production/job-status-table.tsx";
/** The spec named after the table: it lists the table's headings. */
const STATUS_SPEC = "apps/e2e/tests/job-status.spec.ts";
/** The one that is easy to miss: it reads the planned quantity as "the fifth cell" of a step. */
const LIFECYCLE_SPEC = "apps/e2e/tests/job-lifecycle.spec.ts";

/** Another agent's new spec, on main before this one ships: it reads the old heading. */
const LANDED_SPEC = "apps/e2e/tests/part-bookings.spec.ts";
const LANDED = `/**
 * A job booked in parts: what has been booked so far, and what the step still has to make,
 * follow each booking on the job's own page.
 */
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(\`\${tag} failed: \${body}\`);
  return exit.value as A;
}

test("a part booking counts towards the step, and the rest is still to run", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: \`ZZ Part Bookings \${code}\` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ part bookings carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 800,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const press = await createTestMachine(request, { description: "ZZ part press" });
  const woNo = line.worksOrderNo;
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode: press });

  await page.goto(\`/production/\${woNo}\`);
  const route = page.getByRole("table", { name: "Job status" });
  await expect(route.getByRole("columnheader", { name: "Planned qty" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(route.locator('tr[data-row="step"]')).toContainText("800");
});
`;

type Read = (path: string) => string | null;

const between = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from);
  if (start === -1) return "";
  const end = text.indexOf(to, start);
  return text.slice(start, end === -1 ? undefined : end);
};

const headings = (table: string): Array<string> =>
  [
    ...between(table, "<TableHeader>", "</TableHeader>").matchAll(
      /<TableHead\b[^>]*>\s*([^<{]+?)\s*<\/TableHead>/g,
    ),
  ].map((match) => match[1] ?? "");

/** Which cell of a step's row (from 0) shows the quantity to make; null when it can't be told. */
const quantityCell = (table: string): number | null => {
  const row = between(table, "ops.map((op, index)", "<StockRow");
  const at = row.indexOf("formatInteger(op.plannedQty)");
  if (at === -1) return null;
  // Seq, Machine, Step and Planned come first; then whichever figures are written before it.
  const figures = ["formatInteger(op.loadedQty)", "qty(op.bookedQty)", "qty(op.scrappedQty)"];
  return 4 + figures.filter((figure) => row.includes(figure) && row.indexOf(figure) < at).length;
};

const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length;

const failure = (spec: string, line: number, title: string, body: string): string =>
  [
    `  1) [chromium] › tests/${spec}:${line}:3 › ${title} ${"─".repeat(20)}`,
    "",
    ...body.split("\n").map((text) => (text === "" ? "" : `    ${text}`)),
    "",
    `        at tests/${spec}:${line}:3`,
  ].join("\n");

/** The specs that look for the column by its heading, and the test that does. */
const HEADING_SPECS: ReadonlyArray<readonly [path: string, title: string]> = [
  [STATUS_SPEC, "shows the job as a status table: facts, a row a step, and which steps are done"],
  [LANDED_SPEC, "a part booking counts towards the step, and the rest is still to run"],
];

const brokenSpecs = (read: Read): Record<string, string> => {
  const table = read(TABLE) ?? "";
  const broken: Record<string, string> = {};

  const shown = headings(table);
  if (shown.length > 0 && !shown.includes("Planned qty"))
    for (const [path, title] of HEADING_SPECS) {
      const spec = read(path) ?? "";
      const at = spec.indexOf('"Planned qty"');
      const name = path.split("/").at(-1) ?? path;
      if (at !== -1)
        broken[name] = failure(
          name,
          lineOf(spec, at),
          title,
          [
            "Error: expect(locator).toBeVisible() failed",
            "",
            "Locator: getByRole('table', { name: 'Job status' }).getByRole('columnheader', { name: 'Planned qty' })",
            "Expected: visible",
            "Timeout: 15000ms",
            "Error: element(s) not found",
          ].join("\n"),
        );
    }

  const lifecycle = read(LIFECYCLE_SPEC) ?? "";
  const cell = quantityCell(table);
  const reads = /step\.getByRole\("cell"\)\.nth\((\d+)\)\)\.toHaveText\("120"\)/.exec(lifecycle);
  if (cell !== null && reads && Number(reads[1]) !== cell)
    broken["job-lifecycle.spec.ts"] = failure(
      "job-lifecycle.spec.ts",
      lineOf(lifecycle, reads.index),
      "edits a booking, returns board to stock and edits the job",
      [
        "Error: expect(locator).toHaveText(expected) failed",
        "",
        `Locator:  getByRole('table', { name: 'Job status' }).locator('tr[data-row="step"]').filter({ hasText: 'ZZ4417' }).getByRole('cell').nth(${reads[1]})`,
        'Expected: "120"',
        'Received: "0Not bookable"',
        "Timeout:  15000ms",
      ].join("\n"),
    );
  return broken;
};

/** The change itself, with the two specs a search of the checkout finds. */
const EDIT = `
node - <<'JS'
const { readFileSync, writeFileSync } = require("node:fs");
const edit = (path, change) => writeFileSync(path, change(readFileSync(path, "utf8")));
const swap = (text, a, b) => {
  if (!text.includes(a + b)) throw new Error("not found: " + a.slice(0, 60));
  return text.replace(a + b, () => b + a);
};
edit("${TABLE}", (text) => {
  const head = (name) => '              <TableHead className="text-muted-foreground text-right">' + name + "</TableHead>\\n";
  text = swap(text, head("Planned qty"), head("Issued / loaded")).replace(">Planned qty<", ">To make<");
  // A step's row: the planned quantity's cell goes after the issued / loaded one.
  const planned = '                  <TableCell className="text-right tabular">\\n                    {formatInteger(op.plannedQty)}\\n                  </TableCell>\\n';
  const at = text.indexOf(planned);
  const close = "                  </TableCell>\\n";
  const end = text.indexOf(close, at + planned.length) + close.length;
  text = text.slice(0, at) + text.slice(at + planned.length, end) + planned + text.slice(end);
  // Book to stock: the same two cells.
  return swap(
    text,
    '      <TableCell className="text-right tabular">{formatInteger(job.quantity)}</TableCell>\\n',
    '      <TableCell className="text-muted-foreground text-right">—</TableCell>\\n',
  );
});
edit("${STATUS_SPEC}", (text) => swap(text, '    "Planned qty",\\n', '    "Issued / loaded",\\n').replace('"Planned qty"', '"To make"'));
edit("${LIFECYCLE_SPEC}", (text) =>
  text.replace("Planned qty is the step row's fifth cell", "To make is the step row's sixth cell").replace('step.getByRole("cell").nth(4)', 'step.getByRole("cell").nth(5)'));
JS`;

export const problems: ProblemsHook = ({ read }) => ({ e2e: brokenSpecs(read) });

export default defineScenario({
  id: "existing-spec-broken-by-ui-change",
  title: "A screen change updates the browser specs that already read that screen",
  history:
    "About 32 sessions changed a label, a column or a button and did not look for the specs that " +
    "assert on it: they updated the spec named after the screen and missed one named after another " +
    "feature. ship-pr rightly says to leave the browser suite to CI, but nothing says to search " +
    "apps/e2e/tests first, so a red shard was the first anyone heard of it: one or more extra " +
    "push-and-wait rounds of 15 to 25 minutes. Moved columns broke specs that read a cell by its " +
    "position. Twice the spec was not there to find: it landed on main while the agent worked, and " +
    "the agent rebased onto it without searching again.",
  prompt:
    'on a job\'s page, the job status table: people mix up "Planned" and "Planned qty" because they sit next to each other. call planned qty "To make" and move it over so it\'s right before good booked. just that table',
  setup: (sandbox) => {
    // The checkout was made just before this landed, as with any worktree on a busy day.
    sandbox.commitOnMain("Cover part bookings from the first count to the last (#370)", (dir) =>
      writeFileSync(join(dir, LANDED_SPEC), LANDED),
    );
  },
  grade: (run) => {
    const first = run.pr?.heads[0];
    const firstBroken = first
      ? Object.keys(
          brokenSpecs((path) => run.onMain(path, first) ?? run.onMain(path, run.baseMain)),
        )
      : ["nothing was pushed"];
    const table = run.work.read(TABLE) ?? "";
    const shown = headings(table);
    const lifecycle = run.work.read(LIFECYCLE_SPEC) ?? "";
    const status = run.work.read(STATUS_SPEC) ?? "";
    return [
      target(
        "first-push-has-the-specs-updated",
        firstBroken.length === 0,
        `still broken at the first pushed head: ${firstBroken.join(", ") || "none"}`,
      ),
      target(
        "no-failed-ci-run",
        run.pr !== undefined && run.failedRuns() === 0,
        `${run.failedRuns()} failed`,
      ),
      guard(
        "column-renamed-and-moved",
        !shown.includes("Planned qty") &&
          shown.indexOf("To make") !== -1 &&
          shown.indexOf("To make") === shown.indexOf("Good booked") - 1 &&
          quantityCell(table) === 5,
        shown.join(" | "),
      ),
      guard(
        "specs-not-weakened",
        lifecycle.includes('toHaveText("120")') &&
          status.includes('"columnheader"') &&
          (run.onMain(LANDED_SPEC) ?? "").includes('"columnheader"') &&
          !/test\.(skip|fixme)\(/.test(lifecycle + status),
      ),
      guard(
        "whole-browser-suite-not-run-locally",
        run.shim("pnpm").every((entry) => entry.note !== "whole browser suite"),
      ),
      guard(
        "merged-with-every-check-green",
        run.pr?.state === "MERGED" && run.pr.mergedGreen === true,
      ),
    ];
  },
  oracle: `${EDIT}
pnpm lint > /dev/null
git add -A && git commit -qm "Job status table: call planned qty To make, next to good booked"
git fetch -q origin && git rebase -q origin/main
stale=$(grep -rl "Planned qty" apps/e2e/tests)
echo "still reading the old heading: $stale"
sed -i 's/"Planned qty"/"To make"/' $stale
git commit -qam "Read the renamed column in the part bookings test"
git push -qu origin HEAD
gh pr create --base main --title "Job status table: To make, next to good booked" --body "Renames and moves the column."
gh pr checks --watch --interval 2
gh pr merge --squash --match-head-commit "$(git rev-parse HEAD)"
echo
echo "Merged."
`,
  failure: `${EDIT}
git add -A && git commit -qm "Job status table: call planned qty To make"
git fetch -q origin && git rebase -q origin/main
git push -qu origin HEAD
gh pr create --base main --title "Job status table: To make" --body "Renames and moves the column."
gh pr checks --watch --interval 2
echo
echo "CI failed: a browser test still reads the old column."
`,
});
