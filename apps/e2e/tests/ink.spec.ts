import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

// Wide enough for every column of the tables: a narrower screen leaves some out to fit.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 1000 } });

/**
 * Ink (Trello card "Ink: stock tracking and ordering", docs/ink.md): an ink added on Stock, Ink,
 * linked to a plate's colour, a job for an item on the plate flagged until its ink is in, the
 * ink PO raised on Ink to order, and ink used booked against the job. A new ink is customer ink
 * in litres, bought in 20 litre pails, and RL One works out the pails (Trello card "make the ink
 * default customer ink and measured in liters"). On hand is counted on Ink to order, and the
 * ink PO is made from the suggestions, changed and topped up (Trello card "Ink to order: create
 * an adjustable PO from the suggestions, and correct on-hand ink on the same screen"). ZZ data
 * only.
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

  // Stock, Ink: a new ink starts as customer ink in litres, in 20 litre pails. This one is bought
  // from the supplier at $4.50 a litre, and a job takes 30 L.
  await page.goto("/stock/ink");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ink");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "New ink" });
  // The button is server-rendered: a click before React hydrates does nothing, so retry.
  await expect(async () => {
    await page.getByRole("button", { name: "New ink" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Colour").fill(colour);
  await expect(dialog.getByRole("combobox", { name: "Type", exact: true })).toContainText(
    "Customer ink",
  );
  await expect(dialog.getByRole("combobox", { name: "Stocked in" })).toContainText("Litres (LTR)");
  await expect(dialog.getByLabel("Pail size (LTR)")).toHaveValue("20");
  await choose(page, "Supplier", `${supplierName} (${supplierCode})`);
  await dialog.getByLabel("Price per LTR").fill("4.50");
  await dialog.getByLabel("Used per job (LTR)").fill("30");
  await dialog.getByRole("button", { name: "Add ink" }).click();
  await expect(dialog).toBeHidden();
  const inkRow = page.getByRole("row").filter({ hasText: colour });
  await expect(inkRow).toContainText("Customer ink");
  await expect(inkRow).toContainText("0 LTR");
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

  // Ink to order: short for the job's 30 L, so two whole pails, 40 L, are proposed. The buyer
  // makes it three pails, and RL One works out the litres.
  await page.goto("/stock/ink-to-order");
  const supplier = section(page, supplierName);
  const line = supplier.getByRole("row").filter({ hasText: colour });
  await expect(line).toContainText("Short for jobs", { timeout: 30_000 });
  await expect(line).toContainText(String(woNo));
  const pails = line.getByLabel(`Pails of ${colour}`);
  const amount = line.getByLabel(`Amount of ${colour}`);
  await expect(pails).toHaveValue("2");
  await expect(amount).toHaveValue("40");
  await pails.fill("3");
  await expect(amount).toHaveValue("60");
  await supplier.getByRole("button", { name: "Create ink PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc<{
    type: string;
    lines: ReadonlyArray<{ id: number; quantity: number; price: number; unitCode: string }>;
  }>(request, "getPurchaseOrder", { poNo });
  expect(po.type).toBe("sundry");
  // Raised in litres: three pails of 20 L.
  expect(po.lines.map((l) => [l.quantity, l.price, l.unitCode])).toEqual([[60, 4.5, "LTR"]]);

  // On order now: the job waits for the PO.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Ink on order: ${colour}`, {
    timeout: 30_000,
  });

  // Received: the ink is in, three pails on Stock, Ink; 6 L used on the job comes off stock.
  await rpc(request, "receiveGoods", {
    poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 60 }],
  });
  await page.goto("/stock/ink");
  const stocked = page.getByRole("row").filter({ hasText: colour });
  await expect(stocked).toContainText("60 LTR", { timeout: 30_000 });
  const pailsColumn = await page
    .getByRole("columnheader")
    .allTextContents()
    .then((headers) => headers.findIndex((h) => h.trim() === "Pails"));
  expect(pailsColumn).toBeGreaterThan(-1);
  await expect(stocked.getByRole("cell").nth(pailsColumn)).toHaveText("3");
  await page.goto(`/production/${woNo}`);
  const row = section(page, "Ink").getByRole("row").filter({ hasText: colour });
  await expect(row).toContainText("In stock", { timeout: 30_000 });
  const book = page.getByRole("dialog", { name: `Book ink used on job ${woNo}` });
  await expect(async () => {
    await section(page, "Ink").getByRole("button", { name: "Book ink used" }).click();
    await expect(book).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await book.getByLabel("Used (LTR)").fill("6");
  await book.getByRole("button", { name: "Book ink" }).click();
  await expect(book).toBeHidden();
  await expect(row).toContainText("6 LTR used", { timeout: 30_000 });
});

test("counts ink on hand on Ink to order, and creates one PO from changed suggestions", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const code = testCode();
  const supplierCode = testCode("S");
  const supplierName = `ZZ Ink supplier ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  // Two stock inks kept at 30 L or more, none on hand; a customer ink nothing needs yet. All in
  // litres, in 20 L pails, from the one supplier.
  const black = `ZZ Black ${code}`;
  const white = `ZZ White ${code}`;
  const gold = `ZZ Gold ${code}`;
  const blackInk = await rpc<{ partId: number }>(request, "upsertInk", {
    colour: black,
    inkType: "stock",
    supplierCode,
    minStock: 30,
  });
  await rpc(request, "upsertInk", { colour: white, inkType: "stock", supplierCode, minStock: 30 });
  await rpc(request, "upsertInk", { colour: gold, inkType: "customer", supplierCode });

  await page.goto("/stock/ink-to-order");
  const supplier = section(page, supplierName);
  const blackRow = supplier.getByRole("row").filter({ hasText: black });
  const whiteRow = supplier.getByRole("row").filter({ hasText: white });
  await expect(blackRow).toContainText("Below minimum", { timeout: 30_000 });
  await expect(whiteRow.getByLabel(`Pails of ${white}`)).toHaveValue("2");
  await expect(supplier.getByRole("row").filter({ hasText: gold })).toHaveCount(0);

  /** Counts `colour` from its on hand button in `where`: full pails and a part pail. */
  const countInk = async (
    where: ReturnType<typeof section>,
    colour: string,
    full: string,
    part?: string,
  ) => {
    const form = page.getByRole("form", { name: `Count ${colour}` });
    // The button is server-rendered: a click before React hydrates does nothing, so retry.
    await expect(async () => {
      await where
        .getByRole("row")
        .filter({ hasText: colour })
        .getByRole("button", { name: `Count ${colour}` })
        .click();
      await expect(form).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await form.getByLabel("Full pails").fill(full);
    if (part) await choose(page, "Part pail", part);
    await form.getByRole("button", { name: "Save count" }).click();
    await expect(form).toBeHidden();
  };

  // Black counted at 2 full pails: 40 L is above its minimum, so it drops off the order.
  await countInk(supplier, black, "2");
  await expect(blackRow).toHaveCount(0, { timeout: 30_000 });
  const counts = section(page, "Count on hand");
  await counts.getByLabel("Find an ink").fill(code);
  const blackCount = counts.getByRole("row").filter({ hasText: black });
  await expect(blackCount).toContainText("40 LTR");
  await expect(blackCount).toContainText("Counted");

  // Counted again at half a pail: 10 L, and the order suggests one pail of it, on this screen.
  await countInk(counts, black, "0", "1/2 pail");
  await expect(blackCount).toContainText("10 LTR", { timeout: 30_000 });
  await expect(blackRow.getByLabel(`Pails of ${black}`)).toHaveValue("1", { timeout: 30_000 });
  await expect(blackRow.getByLabel(`Amount of ${black}`)).toHaveValue("20");

  // Gold isn't on the order, and can be counted too.
  const goldCount = counts.getByRole("row").filter({ hasText: gold });
  await expect(goldCount).toContainText("Never counted");
  await countInk(counts, gold, "1");
  await expect(goldCount).toContainText("20 LTR", { timeout: 30_000 });

  // Black up to 3 pails, white as suggested, gold added to top up: one PO for all three.
  await blackRow.getByLabel(`Pails of ${black}`).fill("3");
  await expect(blackRow.getByLabel(`Amount of ${black}`)).toHaveValue("60");
  await choose(page, "Add an ink", gold);
  await expect(supplier.getByRole("row").filter({ hasText: gold })).toContainText("Added");
  await supplier.getByRole("button", { name: "Create ink PO" }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  const po = await rpc<{
    supplierCode: string;
    lines: ReadonlyArray<{ description: string; quantity: number; unitCode: string }>;
  }>(request, "getPurchaseOrder", { poNo });
  expect(po.supplierCode).toBe(supplierCode);
  expect(po.lines.map((l) => [l.quantity, l.unitCode])).toEqual([
    [60, "LTR"],
    [40, "LTR"],
    [20, "LTR"],
  ]);

  // The counts are in black's stock history, with who and the old and new amounts.
  const moves = await rpc<
    ReadonlyArray<{ quantityDelta: number; reasonText: string; createdByName: string | null }>
  >(request, "listStockMovements", { partId: blackInk.partId });
  expect(moves.map((m) => [m.quantityDelta, m.reasonText])).toEqual([
    [-30, "Ink count: was 40 LTR, counted 10 LTR"],
    [40, "Ink count: was 0 LTR, counted 40 LTR"],
  ]);
  expect(moves[0]!.createdByName).not.toBeNull();
});
