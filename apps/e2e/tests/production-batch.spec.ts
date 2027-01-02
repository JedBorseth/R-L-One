import { businessDaysFromToday, businessToday, nextMonday } from "./dates.ts";
import { dragOnPlan } from "./drag.ts";
import { expect, test } from "./fixtures.ts";
import { addToBatch, jobOf, jobToBook, openJob, planStep } from "./jobs.ts";
import { drawnRow } from "./long-table.ts";
import { prints } from "./pdf-text.ts";
import { cardIn, findUnplanned, rowOf } from "./plan-board.ts";
import { createTestMachine, jobSheet, newJob, stubPrint } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, openPage, press, says, shows } from "./screen.ts";

/**
 * Batch production bookings (PCKt033), amending a stock receipt (PCKt003), what-if and arrears
 * on the planning board (PCKt020, PCKt020c), a machine's kept alternates (WIPm002a) and a
 * spec's documents on the job sheet (PCKt001g, PCKt024). Every record is a made-up ZZ one.
 */
test.use({ viewport: { width: 1800, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

test("books several jobs in one batch and keeps the line it refused", async ({ page, rpc }) => {
  const first = await jobToBook(rpc);
  const second = await newJob(rpc);

  await openPage(page, "/bookings/batch", "Batch bookings");
  const good = await addToBatch(page, first.woNo);
  const other = await addToBatch(page, second.woNo);
  // A line ticks itself complete once it has a good quantity, not for hours alone.
  const complete = page.getByRole("checkbox", { name: `Complete, job ${first.woNo} step 10` });
  await page.getByRole("textbox", { name: `Run hours, job ${first.woNo} step 10` }).fill("1.5");
  await expect(complete).not.toBeChecked();
  await good.fill("400");
  await expect(complete).toBeChecked();
  const short = page.getByText("600 short of the 1,000 planned.");
  await expect(short).toBeVisible();
  // A partial run is unticked.
  await complete.click();
  await expect(short).toBeHidden();
  await other.fill("200");
  // Every booking names its operator: the batch's, unless a line picks another.
  await expect(page.getByRole("button", { name: "Book 2 lines" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Operator", exact: true }).click();
  await page.getByRole("option", { name: first.operator }).click();

  // Yesterday's paper, typed in today: tomorrow's can't have been made yet.
  const book = page.getByRole("button", { name: "Book 2 lines" });
  await page.getByLabel("Made on").fill(businessDaysFromToday(1));
  await expect(book).toBeDisabled();
  const yesterday = businessDaysFromToday(-1);
  await page.getByLabel("Made on").fill(yesterday);

  // The second job is cancelled before the batch goes in: that line alone is refused.
  await rpc.cancelWorksOrder({ woNo: second.woNo });
  await book.click();
  await expect(page.getByText("Booked 1, 1 refused")).toBeVisible();
  // It counts on the day it was made.
  const made = (on: string) => rpc.listBookings({ woNo: first.woNo, from: on, to: on });
  expect((await made(yesterday)).map((b) => b.goodQty)).toEqual([400]);
  expect(await made(businessToday())).toEqual([]);
  const lines = page.getByRole("table", { name: "Batch lines" });
  await expect(good).toHaveCount(0);
  const refused = lines.locator("[data-line]").filter({ hasText: String(second.woNo) });
  await expect(refused.getByRole("alert")).toBeVisible();
  await expect(refused.getByRole("textbox", { name: /^Good/ })).toHaveValue("200");

  expect(await jobOf(rpc, first.woNo)).toMatchObject({
    operations: [{ bookedQty: 400 }],
    status: "in_progress",
  });

  // The rest of it, left ticked, completes the step and its job.
  await press(page, `Remove job ${second.woNo} step 10`);
  await (await addToBatch(page, first.woNo)).fill("550");
  await expect(complete).toBeChecked();
  await expect(page.getByText("50 short of the 1,000 planned.")).toBeVisible();
  await press(page, "Book 1 line");
  await expect(page.getByText("Booked 1 line")).toBeVisible();
  expect((await jobOf(rpc, first.woNo)).status).toBe("complete");
});

test("amends a stock receipt, and its pallet with it", async ({ page, rpc }) => {
  const { woNo, operationId, operatorCode } = await jobToBook(rpc);
  await rpc.bookProduction({ operationId, goodQty: 1000, operatorCode });
  await rpc.bookToStock({ woNo, quantity: 1000 });

  await openJob(page, woNo);
  const dialog = await openDialog(page, "Amend receipt of 1,000");
  await fillIn(dialog, { "Quantity it should be": "940", Reason: "ZZ recount on the pallet" });
  await closeWith(dialog, "Amend receipt");
  await shows(page, "→ 940", /Amends #\d+/);
  // Amended, it is put right by amending again, not reversed.
  await expect(page.getByRole("button", { name: "Reverse receipt of 1,000" })).toHaveCount(0);
});

test("lists a spec's documents and reminds the job sheet of them", async ({ page, rpc }) => {
  const { specNo, woNo } = await newJob(rpc);
  await page.goto(`/specs/${specNo}`);
  const panel = page.locator("section, div").filter({
    has: page.getByRole("heading", { name: "Documents", exact: true }),
  });
  await page.getByRole("tab", { name: "Documents" }).click();
  const dialog = await openDialog(page, "Add document");
  await fillIn(dialog, { Reference: "ZZ artwork v2", Link: "ftp://not-a-share" });
  await dialog.getByLabel("Notes").fill("check the colours");
  await dialog.getByLabel("Remind on job sheet").check();
  await press(dialog, "Add document");
  // Only web addresses and file shares are kept.
  await expect(dialog.getByRole("alert")).toContainText("the link must start with");
  await dialog.getByLabel("Link").fill("https://example.com/zz-artwork.pdf");
  await closeWith(dialog, "Add document");
  await expect(panel.getByRole("link", { name: "ZZ artwork v2" }).first()).toBeVisible();
  await expect(panel.getByRole("cell", { name: "job sheet" }).first()).toBeVisible();

  // A linked document counts on the tab, like a file.
  await expect(page.getByRole("tab", { name: "Documents, 1" })).toBeVisible();

  await stubPrint(page);
  prints((await jobSheet(page, woNo)).text, "See documents: ZZ artwork v2 (check the colours)");
});

test("keeps a machine's alternates in order with their sheet widths", async ({ page, rpc }) => {
  const machine = await createTestMachine(rpc, { description: "ZZ main slotter" });
  const alternate = await createTestMachine(rpc, { description: "ZZ alternate slotter" });
  await page.goto("/setup/machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const row = await drawnRow(page, machine);
  const dialog = await openDialog(row, `Edit ${machine}`);
  await press(dialog, "Add alternate");
  await choose(dialog, "Alternate 1 machine", `${alternate} · ZZ alternate slotter`);
  await fillIn(dialog, { "Alternate 1 width from": "20", "Alternate 1 width to": "60 1/2" });
  await closeWith(dialog, "Save machine");

  await press(row, `Edit ${machine}`);
  await says(dialog.getByRole("combobox", { name: "Alternate 1 machine" }), alternate);
  await expect(dialog.getByLabel("Alternate 1 width to")).toHaveValue("60.5");
});

test("tries a move as a what-if, discards it, then saves it", async ({ page, rpc }) => {
  const { woNo, machineCode } = await newJob(rpc);
  await openPage(page, `/planning?layout=calendar&week=${nextMonday()}`, "Planning");
  const row = rowOf(page, machineCode);
  await expect(row).toBeVisible();
  const cell = row.locator("td[data-day]").filter({ hasNotText: "Closed" }).nth(1);
  const card = cardIn(cell, machineCode, woNo);

  await press(page, "What if");
  const banner = page.getByRole("status", { name: "What-if" });
  await expect(banner).toContainText("nothing is saved");
  const unplanned = await findUnplanned(page, woNo);
  await dragOnPlan(unplanned, cell);
  await expect(banner).toContainText("1 move shown, not saved.");
  await expect(card).toBeVisible();

  await closeWith(banner, "Discard");
  await expect(card).toHaveCount(0);

  await press(page, "What if");
  await dragOnPlan(unplanned, cell);
  await expect(banner).toContainText("1 move shown");
  await press(banner, "Save moves");
  await expect(page.getByText("Saved 1 move to the plan")).toBeVisible();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(card).toBeVisible();
});

test("moves a job's late step out of arrears", async ({ page, rpc }) => {
  const { woNo, operationId } = await jobToBook(rpc);
  const today = businessToday();
  // Planned on a working day before today: it is in arrears.
  for (let back = 3; back < 14; back++) {
    if ((await planStep(rpc, operationId, businessDaysFromToday(-back), false)) < today) break;
  }

  await page.goto("/planning?layout=calendar");
  const dialog = await openDialog(page, /^Overdue steps/);
  await expect(dialog.getByRole("heading", { name: "Reschedule overdue steps" })).toBeVisible();
  // Every late step starts ticked; move only this job's.
  const every = dialog.getByRole("checkbox", { name: "Tick every operation" });
  // Another test's step can come in unticked meanwhile, and the first press then ticks it too.
  await expect(async () => {
    if ((await every.getAttribute("aria-checked")) !== "false") await every.click();
    await expect(every).toHaveAttribute("aria-checked", "false", { timeout: 1_000 });
  }).toPass();
  await dialog.getByRole("checkbox", { name: `Tick job ${woNo} step 10` }).click();
  await closeWith(dialog, /^Move 1 to/);
  await expect(page.getByText(/^Moved 1 operation to/)).toBeVisible();

  const arrears = await rpc.planArrears({ before: today });
  expect(arrears.some((o) => o.woNo === woNo)).toBe(false);
});
