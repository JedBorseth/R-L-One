import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Ink (Trello card "Ink: stock tracking and ordering", docs/ink.md): an ink added on Stock, Ink,
 * linked to a plate's colour, a job for an item on the plate flagged until its ink is in, the
 * ink PO raised on Ink to order, and ink used booked against the job. ZZ data only.
 */

/** Picks an option in a shadcn select found by its label. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

const section = (page: Page, heading: string) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: heading, exact: true }) });

test("stocks an ink, links it to a plate, orders it for a job and books it used", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const code = testCode();
  const supplierCode = testCode("S");
  const supplierName = `ZZ Ink supplier ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const colour = `ZZ Blue ${code}`;
  const plateNumber = `ZZP-${code}`;

  // Stock, Ink: a stock ink bought from the supplier at $4.50 a pound, 10 lb a job, a 20 lb pail.
  await page.goto("/stock/ink");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ink");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  // The five stock inks are there from the start.
  await expect(page.getByRole("row").filter({ hasText: "GCMI 90 Black" })).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "New ink" });
  // The button is server-rendered: a click before React hydrates does nothing, so retry.
  await expect(async () => {
    await page.getByRole("button", { name: "New ink" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Colour").fill(colour);
  await choose(page, "Supplier", `${supplierName} (${supplierCode})`);
  await dialog.getByLabel("Price per LB").fill("4.50");
  await dialog.getByLabel("Used per job (LB)").fill("10");
  await dialog.getByLabel("Order at least (LB)").fill("20");
  await dialog.getByRole("button", { name: "Add ink" }).click();
  await expect(dialog).toBeHidden();
  const inkRow = page.getByRole("row").filter({ hasText: colour });
  await expect(inkRow).toContainText("Stock ink");
  await expect(inkRow).toContainText("OK");

  // Tooling, Printing plates: the plate's colour links to the ink, suggested by its name.
  await rpc(request, "createTooling", { kind: "plate", number: plateNumber, colours: [colour] });
  await page.goto(`/tooling/plates?q=${encodeURIComponent(plateNumber)}`);
  const plateRow = page.getByRole("row").filter({ hasText: plateNumber });
  const inks = page.getByRole("dialog", { name: `Inks for plate ${plateNumber}` });
  await expect(async () => {
    await plateRow.getByRole("button", { name: "Inks" }).click();
    await expect(inks).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(inks.getByRole("combobox", { name: `Ink for ${colour}` })).toContainText(colour);
  await inks.getByRole("button", { name: "Save inks" }).click();
  await expect(inks).toBeHidden();

  // An order for an item on the plate makes a job that needs the ink, and there is none.
  const { woNo } = await newJob(request, {
    printed: true,
    printMethod: "flexo",
    printRef: plateNumber,
    colours: [colour],
  });
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Ink to order: ${colour}`, {
    timeout: 30_000,
  });
  const jobInk = section(page, "Ink");
  await expect(jobInk.getByRole("row").filter({ hasText: colour })).toContainText("Ink to order");

  // Ink to order: short for the job, 20 lb proposed (the pail beats the job's 10 lb).
  await page.goto("/stock/ink-to-order");
  const supplier = section(page, supplierName);
  const line = supplier.getByRole("row").filter({ hasText: colour });
  await expect(line).toContainText("Short for jobs", { timeout: 30_000 });
  await expect(line).toContainText(String(woNo));
  await expect(line.getByLabel(`Amount of ${colour}`)).toHaveValue("20");
  await supplier.getByRole("button", { name: "Raise ink PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc<{
    type: string;
    lines: ReadonlyArray<{ id: number; quantity: number; price: number; unitCode: string }>;
  }>(request, "getPurchaseOrder", { poNo });
  expect(po.type).toBe("sundry");
  expect(po.lines.map((l) => [l.quantity, l.price, l.unitCode])).toEqual([[20, 4.5, "LB"]]);

  // On order now: the job waits for the PO.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Ink on order: ${colour}`, {
    timeout: 30_000,
  });

  // Received: the ink is in, and 6 lb used on the job comes off stock.
  await rpc(request, "receiveGoods", {
    poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 20 }],
  });
  await page.reload();
  const row = section(page, "Ink").getByRole("row").filter({ hasText: colour });
  await expect(row).toContainText("In stock", { timeout: 30_000 });
  const book = page.getByRole("dialog", { name: `Book ink used on job ${woNo}` });
  await expect(async () => {
    await section(page, "Ink").getByRole("button", { name: "Book ink used" }).click();
    await expect(book).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await book.getByLabel("Used (LB)").fill("6");
  await book.getByRole("button", { name: "Book ink" }).click();
  await expect(book).toBeHidden();
  await expect(row).toContainText("6 LB used", { timeout: 30_000 });

  const after = await rpc<ReadonlyArray<{ colour: string; physical: number; usedLast90: number }>>(
    request,
    "listInks",
    {},
  );
  const ink = after.find((i) => i.colour === colour)!;
  expect([ink.physical, ink.usedLast90]).toEqual([14, 6]);
});
