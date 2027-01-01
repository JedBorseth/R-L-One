import { expect } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./print-helpers.ts";
import { sheetJob } from "./sheet-jobs.ts";
import { screenGroups, sweepAll, test } from "./sideways.ts";

/** More sidebar screens fit the screen (`sideways.ts`). The file's name puts it in CI's third shard. */
test.use({ storageState: STAFF_STATE });

for (const { name, paths } of screenGroups(2, 5)) {
  // `records`: a screen shows its table whatever other tests have made by now.
  test(`${name} do not scroll sideways`, async ({ page, records: _ }) => {
    test.setTimeout(120_000 + paths.length * 45_000);
    await sweepAll(page, name, paths);
  });
}

/** Its rows are big on purpose (`lib/touch-screen.ts`), but a number on them is never cut. */
test("the forklift's jobs fit its screen, with sheets to stage and sheets still to come", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const staged = await sheetJob(request);
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: staged.sheetPartId,
    quantityDelta: 2000,
    reasonText: "ZZ e2e sheets to stage",
  });
  const waiting = await sheetJob(request);
  await page.goto("/forklift");
  const jobs = (section: string) => page.getByRole("region", { name: section }).getByRole("row");
  await expect(jobs("Stage next").filter({ hasText: staged.machineCode })).toContainText(
    "30″ × 60″",
    { timeout: 30_000 },
  );
  await expect(jobs("Not in yet").filter({ hasText: waiting.machineCode })).toContainText(
    "30″ × 60″",
  );
  await sweepAll(page, "forklift", ["/forklift"]);
});
