import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { drop } from "./drag.ts";
import { drawnRow } from "./long-table.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { createTestMachine, newJob, rpc, stubPrint } from "./print-helpers.ts";

/**
 * Batch production bookings (PCKt033), amending a stock receipt (PCKt003), what-if and arrears
 * on the planning board (PCKt020, PCKt020c), a machine's kept alternates (WIPm002a) and a
 * spec's documents on the job sheet (PCKt001g, PCKt024). Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

/** An operator to book with, named after the job's customer. */
async function operatorFor(request: APIRequestContext, code: string) {
  const operatorCode = `ZZOP${code.slice(-4)}`;
  const operator = `ZZ Operator ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  return { operatorCode, operator };
}

const firstOperation = async (request: APIRequestContext, woNo: number) => {
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  return job.operations[0]!.id;
};

const jobOf = (request: APIRequestContext, woNo: number) =>
  rpc<{ status: string; operations: ReadonlyArray<{ bookedQty: number }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );

test("books several jobs in one batch and keeps the line it refused", async ({ page, request }) => {
  const first = await newJob(request);
  const second = await newJob(request);
  const { operator } = await operatorFor(request, first.code);

  await page.goto("/bookings/batch");
  await expect(page.getByRole("heading", { name: "Batch bookings", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  // The page renders on the server first: until React hydrates, typing is lost. Adding a job
  // twice adds its lines once, so the first add is simply tried again.
  for (const woNo of [first.woNo, second.woNo]) {
    await expect(async () => {
      await page.getByLabel("Job no.").fill(String(woNo));
      await page.getByRole("button", { name: "Add job" }).click();
      await expect(page.getByRole("textbox", { name: `Good, job ${woNo} step 10` })).toBeVisible({
        timeout: 3_000,
      });
    }).toPass({ timeout: 30_000 });
  }
  // A line ticks itself complete once it has a good quantity, not for hours alone.
  const complete = page.getByRole("checkbox", { name: `Complete, job ${first.woNo} step 10` });
  await page.getByRole("textbox", { name: `Run hours, job ${first.woNo} step 10` }).fill("1.5");
  await expect(complete).not.toBeChecked();
  await page.getByRole("textbox", { name: `Good, job ${first.woNo} step 10` }).fill("400");
  await expect(complete).toBeChecked();
  const short = page.getByText("600 short of the 1,000 planned.");
  await expect(short).toBeVisible();
  // A partial run is unticked.
  await complete.click();
  await expect(short).toBeHidden();
  await page.getByRole("textbox", { name: `Good, job ${second.woNo} step 10` }).fill("200");
  // Every booking names its operator: the batch's, unless a line picks another.
  await expect(page.getByRole("button", { name: "Book 2 lines" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Operator", exact: true }).click();
  await page.getByRole("option", { name: operator }).click();

  // Yesterday's paper, typed in today: tomorrow's can't have been made yet.
  const book = page.getByRole("button", { name: "Book 2 lines" });
  await page.getByLabel("Made on").fill(businessDaysFromToday(1));
  await expect(book).toBeDisabled();
  const yesterday = businessDaysFromToday(-1);
  await page.getByLabel("Made on").fill(yesterday);

  // The second job is cancelled before the batch goes in: that line alone is refused.
  await rpc(request, "cancelWorksOrder", { woNo: second.woNo });
  await book.click();
  await expect(page.getByText("Booked 1, 1 refused")).toBeVisible();
  // It counts on the day it was made.
  const made = (on: string) =>
    rpc<ReadonlyArray<{ goodQty: number }>>(request, "listBookings", {
      woNo: first.woNo,
      from: on,
      to: on,
    });
  expect((await made(yesterday)).map((b) => b.goodQty)).toEqual([400]);
  expect(await made(businessToday())).toEqual([]);
  const lines = page.getByRole("table", { name: "Batch lines" });
  await expect(lines.getByRole("textbox", { name: `Good, job ${first.woNo} step 10` })).toHaveCount(
    0,
  );
  const refused = lines.locator("[data-line]").filter({ hasText: String(second.woNo) });
  await expect(refused.getByRole("alert")).toBeVisible();
  await expect(refused.getByRole("textbox", { name: /^Good/ })).toHaveValue("200");

  const booked = await jobOf(request, first.woNo);
  expect(booked.operations[0]!.bookedQty).toBe(400);
  expect(booked.status).toBe("in_progress");

  // The rest of it, left ticked, completes the step and its job.
  await page.getByRole("button", { name: `Remove job ${second.woNo} step 10` }).click();
  await page.getByLabel("Job no.").fill(String(first.woNo));
  await page.getByRole("button", { name: "Add job" }).click();
  await page.getByRole("textbox", { name: `Good, job ${first.woNo} step 10` }).fill("550");
  await expect(complete).toBeChecked();
  await expect(page.getByText("50 short of the 1,000 planned.")).toBeVisible();
  await page.getByRole("button", { name: "Book 1 line" }).click();
  await expect(page.getByText("Booked 1 line")).toBeVisible();
  expect((await jobOf(request, first.woNo)).status).toBe("complete");
});

test("amends a stock receipt, and its pallet with it", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  const { operatorCode } = await operatorFor(request, code);
  const operationId = await firstOperation(request, woNo);
  await rpc(request, "bookProduction", { operationId, goodQty: 1000, operatorCode });
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Amend receipt of 1,000" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Quantity it should be").fill("940");
  await dialog.getByLabel("Reason").fill("ZZ recount on the pallet");
  await dialog.getByRole("button", { name: "Amend receipt" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("→ 940")).toBeVisible();
  await expect(page.getByText(/Amends #\d+/)).toBeVisible();
  // Amended, it is put right by amending again, not reversed.
  await expect(page.getByRole("button", { name: "Reverse receipt of 1,000" })).toHaveCount(0);
});

test("lists a spec's documents and reminds the job sheet of them", async ({ page, request }) => {
  const { specNo, woNo } = await newJob(request);
  await page.goto(`/specs/${specNo}`);
  const panel = page.locator("section, div").filter({
    has: page.getByRole("heading", { name: "Documents", exact: true }),
  });
  await page.getByRole("tab", { name: "Documents" }).click();
  await page.getByRole("button", { name: "Add document" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reference").fill("ZZ artwork v2");
  await dialog.getByLabel("Link").fill("ftp://not-a-share");
  await dialog.getByLabel("Notes").fill("check the colours");
  await dialog.getByLabel("Remind on job sheet").check();
  await dialog.getByRole("button", { name: "Add document" }).click();
  // Only web addresses and file shares are kept.
  await expect(dialog.getByRole("alert")).toContainText("the link must start with");
  await dialog.getByLabel("Link").fill("https://example.com/zz-artwork.pdf");
  await dialog.getByRole("button", { name: "Add document" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole("link", { name: "ZZ artwork v2" }).first()).toBeVisible();
  await expect(panel.getByRole("cell", { name: "job sheet" }).first()).toBeVisible();

  // A linked document counts on the tab, like a file.
  await expect(page.getByRole("tab", { name: "Documents, 1" })).toBeVisible();

  await stubPrint(page);
  await page.goto(`/production/${woNo}/print`);
  expect(squashed((await downloadPdf(page)).text)).toContain(
    squashed("See documents: ZZ artwork v2 (check the colours)"),
  );
});

test("keeps a machine's alternates in order with their sheet widths", async ({ page, request }) => {
  const machine = await createTestMachine(request, { description: "ZZ main slotter" });
  const alternate = await createTestMachine(request, { description: "ZZ alternate slotter" });
  await page.goto("/setup/machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const row = await drawnRow(page, machine);
  await row.getByRole("button", { name: `Edit ${machine}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add alternate" }).click();
  await dialog.getByRole("combobox", { name: "Alternate 1 machine" }).click();
  await page.getByRole("option", { name: `${alternate} · ZZ alternate slotter` }).click();
  await dialog.getByLabel("Alternate 1 width from").fill("20");
  await dialog.getByLabel("Alternate 1 width to").fill("60 1/2");
  await dialog.getByRole("button", { name: "Save machine" }).click();
  await expect(dialog).toBeHidden();

  await row.getByRole("button", { name: `Edit ${machine}` }).click();
  await expect(dialog.getByRole("combobox", { name: "Alternate 1 machine" })).toContainText(
    alternate,
  );
  await expect(dialog.getByLabel("Alternate 1 width to")).toHaveValue("60.5");
});

/** Monday of next week, so every day on the board is in the future. */
const nextMonday = () => {
  const today = new Date(`${businessToday()}T00:00:00Z`);
  const dow = today.getUTCDay();
  return businessDaysFromToday(dow === 0 ? 1 : 8 - dow);
};

/** Drags with the mouse in small steps, once the board has settled. */
async function drag(page: Page, source: Locator, target: Locator) {
  await expect(page.getByRole("region", { name: "Planning board" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  if (!from) throw new Error("drag source is not visible");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  const to = await target.boundingBox();
  if (!to) throw new Error("drop target is not visible");
  await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height / 2, 28), { steps: 12 });
  await drop(page);
}

test("tries a move as a what-if, discards it, then saves it", async ({ page, request }) => {
  const { woNo, machineCode } = await newJob(request);
  await page.goto(`/planning?layout=calendar&week=${nextMonday()}`);
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  const row = page.locator(`tr[data-machine="${machineCode}"]`);
  await expect(row).toBeVisible();
  const cell = row.locator("td[data-day]").filter({ hasNotText: "Closed" }).nth(1);
  const card = cell.getByRole("button", { name: `Job ${woNo} on ${machineCode}`, exact: false });

  await page.getByRole("button", { name: "What if" }).click();
  const banner = page.getByRole("status", { name: "What-if" });
  await expect(banner).toContainText("nothing is saved");
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
    cell,
  );
  await expect(banner).toContainText("1 move shown, not saved.");
  await expect(card).toBeVisible();

  await banner.getByRole("button", { name: "Discard" }).click();
  await expect(banner).toBeHidden();
  await expect(card).toHaveCount(0);

  await page.getByRole("button", { name: "What if" }).click();
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
    cell,
  );
  await expect(banner).toContainText("1 move shown");
  await banner.getByRole("button", { name: "Save moves" }).click();
  await expect(page.getByText("Saved 1 move to the plan")).toBeVisible();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(card).toBeVisible();
});

test("moves a job's late step out of arrears", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  const operationId = await firstOperation(request, woNo);
  const today = businessToday();
  // Planned on a working day before today: it is in arrears.
  for (let back = 3; back < 14; back++) {
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: businessDaysFromToday(-back), pushLater: false },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn < today) break;
  }

  await page.goto("/planning?layout=calendar");
  await page.getByRole("button", { name: /^Overdue steps/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Reschedule overdue steps" })).toBeVisible();
  // Every late step starts ticked; move only this job's.
  const every = dialog.getByRole("checkbox", { name: "Tick every operation" });
  // Another test's step can come in unticked meanwhile, and the first press then ticks it too.
  await expect(async () => {
    if ((await every.getAttribute("aria-checked")) !== "false") await every.click();
    await expect(every).toHaveAttribute("aria-checked", "false", { timeout: 1_000 });
  }).toPass();
  await dialog.getByRole("checkbox", { name: `Tick job ${woNo} step 10` }).click();
  await dialog.getByRole("button", { name: /^Move 1 to/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Moved 1 operation to/)).toBeVisible();

  const arrears = await rpc<ReadonlyArray<{ woNo: number }>>(request, "planArrears", {
    before: today,
  });
  expect(arrears.some((o) => o.woNo === woNo)).toBe(false);
});
