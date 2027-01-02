import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./print-helpers.ts";
import { sheetJob } from "./sheet-jobs.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj): with a machine's requests off
 * its tablet is unchanged; turned on (Setup › Machines), an operator asks for the job's sheets
 * with one tap, the Forklift screen shows the machine, job, sheet size and quantity without a
 * refresh, and the operator sees the driver deliver them.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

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
