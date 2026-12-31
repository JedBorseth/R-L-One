import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Problems from the shop floor (Trello card 118): with a machine's problems off its tablet is
 * unchanged; turned on (Setup › Machines), with a buyer set for board problems, the operator
 * reports a board problem with a photo without typing the job number, the buyer is alerted on
 * the bell, answers "OK to run" from the alert, the operator sees it on the tablet, and the photo
 * opens from the job's page.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

/** A 1 x 1 PNG: a photo the server accepts as a picture. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Plans an operation for today, or the last day the machine worked (see floor.spec.ts). */
async function planToday(request: APIRequestContext, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: day.toISOString().slice(0, 10) },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return;
  }
  throw new Error("the machine has no working day to plan on");
}

test("an operator reports a board problem with a photo and the buyer answers it", async ({
  page,
  context,
  request,
  browser,
}) => {
  test.slow();
  const job = await newJob(request);
  const { woNo, machineCode } = job;
  const details = await rpc<{ operations: ReadonlyArray<{ id: number; machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  const operationId = details.operations.find((o) => o.machineCode === machineCode)!.id;
  await planToday(request, operationId);
  const operatorCode = `ZZOP${job.code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${job.code}`,
  });

  // A buyer, signed in once so they can be picked.
  const buyerEmail = `zz-e2e-buyer-${testCode("", 8).toLowerCase()}@rlpackaging.ca`;
  const buyerContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const buyer = await buyerContext.newPage();
  await signIn(buyer.request, buyerEmail, ["purchasing"]);

  try {
    // Off: the job on the machine's tablet has no Problem button.
    await page.goto(`/floor?machine=${machineCode}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
    await page.getByRole("region", { name: "To run now" }).getByText(String(woNo)).first().click();
    const tablet = page.getByRole("article", { name: `Job ${woNo}` });
    await expect(tablet.getByRole("region", { name: "What to make" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(tablet.getByRole("region", { name: "Problems", exact: true })).toHaveCount(0);

    // A manager turns it on for this machine and sets the buyer for board problems.
    const setup = await context.newPage();
    await setup.goto("/setup/machines");
    const toggle = setup
      .getByRole("list", { name: "Machines that take problem reports" })
      .getByRole("switch", { name: new RegExp(machineCode) });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await setup.getByRole("button", { name: "Change who Board alerts" }).click();
    const who = setup.getByRole("dialog", { name: "Board problems" });
    await who.getByRole("combobox", { name: "Add a person" }).fill(buyerEmail);
    await who.getByRole("button", { name: "Add", exact: true }).click();
    await expect(who.getByRole("list", { name: "People alerted" })).toBeVisible();
    await who.getByRole("button", { name: "Save" }).click();
    await expect(who).toHaveCount(0);
    await expect(
      setup.getByRole("table", { name: "Who each kind of problem alerts" }).getByRole("row", {
        name: /Board/,
      }),
    ).toContainText(buyerEmail.split("@")[0]!);
    await setup.close();

    // The operator taps Problem while the run is on the clock: the job is filled in already.
    await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
    const clock = page.getByRole("region", { name: "Running timer" });
    await expect(clock.getByRole("heading")).toHaveText("Run", { timeout: 30_000 });
    const problems = tablet.getByRole("region", { name: "Problems", exact: true });
    await problems.getByRole("button", { name: "Problem", exact: true }).click({ timeout: 30_000 });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(String(woNo));
    await dialog.getByRole("button", { name: /^Board/ }).click();
    await dialog.getByRole("button", { name: "Stopped", exact: true }).click();
    await dialog
      .getByLabel("Photo of the problem")
      .setInputFiles({ name: "problem.png", mimeType: "image/png", buffer: PHOTO });
    await expect(dialog.getByRole("img", { name: "What will be sent" })).toBeVisible();
    await dialog.getByRole("button", { name: "Send to the office" }).click();
    // The machine stopped: the run's clock is not left counting the breakdown.
    const down = page.getByRole("dialog", { name: "Why is the machine down?" });
    await expect(down).toContainText("The problem is sent.", { timeout: 30_000 });
    await down.getByRole("button", { name: "No reason" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(clock.getByRole("heading")).toContainText("Downtime");
    // The photo is the problem's, not a drawing to run the job from.
    await expect(tablet.getByRole("region", { name: "CAD and drawings" })).toHaveCount(0);
    const reported = problems.getByRole("list", { name: "Problems reported" });
    await expect(reported).toContainText("Sent");
    await expect(reported).toContainText("Board · Machine stopped");

    // The buyer is alerted on the bell, and the alert opens the problem to answer.
    await buyer.goto("/");
    const bell = buyer.getByRole("button", { name: "Notifications (1 unread)" });
    await expect(bell).toBeVisible({ timeout: 30_000 });
    await bell.click();
    const alerts = buyer.getByRole("list", { name: "Notifications" });
    await expect(alerts.getByRole("button").first()).toContainText(
      `Problem reported on Job ${woNo}`,
    );
    await expect(alerts.getByRole("button").first()).toContainText("Board · machine stopped");
    await alerts.getByRole("button").first().click();
    await expect(buyer).toHaveURL(/\/floor-problems/);
    const answer = buyer.getByRole("dialog", { name: "Board · Machine stopped" });
    await expect(answer.getByRole("img", { name: "What the operator saw" })).toBeVisible({
      timeout: 30_000,
    });
    await answer.getByRole("button", { name: "OK to run" }).click();
    await answer.getByRole("button", { name: "Seen", exact: true }).click();
    await expect(answer).toHaveCount(0);

    // The operator sees it was seen, by whom, and the reply.
    await expect(reported).toContainText("Seen", { timeout: 30_000 });
    await expect(reported).toContainText("OK to run");

    // The problem and its photo are on the job's page.
    await page.goto(`/production/${woNo}`);
    const onJob = page.locator("section[data-slot=panel]").filter({
      has: page.getByRole("heading", { name: "Problems from the shop floor" }),
    });
    await expect(onJob.getByRole("cell", { name: "Board", exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(onJob.getByRole("cell", { name: "Machine stopped", exact: true })).toBeVisible();
    const photo = onJob.getByRole("link", { name: "Photo" });
    const href = await photo.getAttribute("href");
    expect(href).toBeTruthy();
    const opened = await page.request.get(href!);
    expect(opened.status()).toBe(200);
    expect(opened.headers()["content-type"]).toContain("image/png");
  } finally {
    // Leave the setup as other tests expect it.
    await rpc(request, "setFloorProblemsOn", { machineCode, on: false });
    await rpc(request, "setFloorProblemRecipients", { type: "board", emails: [], roles: [] });
    await buyerContext.close();
  }
});
