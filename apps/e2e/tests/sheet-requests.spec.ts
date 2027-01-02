import { expect, test } from "./fixtures.ts";
import { openDialog, openPage, press, says, shows } from "./screen.ts";
import { sheetJob } from "./sheet-jobs.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj): with a machine's requests off
 * its tablet is unchanged; turned on (Setup › Machines), an operator asks for the job's sheets
 * with one tap, the Forklift screen shows the machine, job, sheet size and quantity without a
 * refresh, and the operator sees the driver deliver them.
 */
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });
test.describe.configure({ timeout: 180_000 });

test("an operator asks for sheets and the forklift delivers them", async ({
  page,
  context,
  rpc,
}) => {
  test.slow();
  const { woNo, machineCode, grade } = await sheetJob(rpc);

  // Off: the job on the machine's tablet has no Request button.
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  await page.getByRole("region", { name: "To run now" }).getByText(String(woNo)).first().click();
  const job = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(job.getByRole("region", { name: "What to make" })).toBeVisible();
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
  await openPage(forklift, "/forklift", "Forklift");
  await shows(forklift.getByRole("article", { name: `Machine ${machineCode}` }), String(woNo));

  // One tap, and when it is needed: the job gives the rest.
  const request_ = job.getByRole("region", { name: "Forklift" });
  const dialog = await openDialog(request_, "Request sheets", "Request sheets", {
    timeout: 30_000,
  });
  await says(dialog, "525 sheets", "30″ × 60″");
  await press(dialog, "Need now");
  await expect(dialog).toHaveCount(0);
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("Requested");

  // The forklift sees it without a refresh: the machine, job, sheet size and quantity.
  const card = forklift.getByRole("listitem", { name: `Request from ${machineCode}` });
  await says(card, "525 sheets", "30″ × 60″", grade, String(woNo));
  await press(card, "Got it");
  await expect(card).toContainText("On the way");

  // The operator sees who has it, then that it is delivered.
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("On the way");
  await press(card, "Delivered");
  await expect(card).toContainText("Delivered");
  await expect(request_.getByRole("list", { name: "Requests" })).toContainText("Delivered");

  // Turn it off again, so other tests see the machine as they left it.
  await rpc.setSheetRequestsOn({ machineCode, on: false });
});
