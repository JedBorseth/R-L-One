import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj): with a machine's requests off
 * its tablet is unchanged; turned on (Setup › Machines), an operator asks for the job's sheets
 * with one tap, the Forklift screen shows the machine, job, sheet size and quantity without a
 * refresh, and the operator sees the driver deliver them.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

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

/**
 * A job for 1,000 two up on a 30" x 60" stock sheet, planned for today: 525 sheets, with the 5%
 * more that Issue board issues.
 */
async function sheetJob(request: APIRequestContext) {
  const grade = `${testCode()}G`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e forklift board",
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const job = await newJob(request, { stockBoardPartId: sheet.id, numberOutDeckle: 2 });
  const details = await rpc<{ operations: ReadonlyArray<{ id: number; machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  const operationId = details.operations.find((o) => o.machineCode === job.machineCode)!.id;
  await planToday(request, operationId);
  return { ...job, grade };
}

test("an operator asks for sheets and the forklift delivers them", async ({
  page,
  context,
  request,
}) => {
  test.slow();
  const { woNo, machineCode, grade } = await sheetJob(request);

  // Off: the job on the machine's tablet has no Request button.
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  await page.getByRole("region", { name: "To run now" }).getByText(String(woNo)).first().click();
  const job = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(job.getByRole("region", { name: "What to make" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(job.getByRole("region", { name: "Forklift" })).toHaveCount(0);

  // A manager turns it on for this machine.
  const setup = await context.newPage();
  await setup.goto("/setup/machines");
  const toggle = setup
    .getByRole("list", { name: "Machines that take sheet requests" })
    .getByRole("switch", { name: new RegExp(machineCode) });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await setup.close();

  // The driver's screen is open before anyone asks.
  const forklift = await context.newPage();
  await forklift.goto("/forklift");
  await expect(forklift.getByRole("heading", { name: "Forklift", level: 1 })).toBeVisible();
  await expect(
    forklift.getByRole("article", { name: `Machine ${machineCode}` }).getByText(String(woNo)),
  ).toBeVisible({ timeout: 30_000 });

  // One tap, and when it is needed: the job gives the rest.
  const request_ = job.getByRole("region", { name: "Forklift" });
  await request_.getByRole("button", { name: "Request sheets" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Request sheets" });
  await expect(dialog).toContainText("525 sheets");
  await expect(dialog).toContainText("30″ × 60″");
  await dialog.getByRole("button", { name: "Need now" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("Requested");

  // The forklift sees it without a refresh: the machine, job, sheet size and quantity.
  const card = forklift.getByRole("listitem", { name: `Request from ${machineCode}` });
  await expect(card).toContainText("525 sheets", { timeout: 30_000 });
  await expect(card).toContainText("30″ × 60″");
  await expect(card).toContainText(grade);
  await expect(card).toContainText(String(woNo));
  await card.getByRole("button", { name: "Got it" }).click();
  await expect(card).toContainText("On the way");

  // The operator sees who has it, then that it is delivered.
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("On the way", {
    timeout: 30_000,
  });
  await card.getByRole("button", { name: "Delivered" }).click();
  await expect(card).toContainText("Delivered");
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("Delivered", {
    timeout: 30_000,
  });

  // Turn it off again, so other tests see the machine as they left it.
  await rpc(request, "setSheetRequestsOn", { machineCode, on: false });
});
