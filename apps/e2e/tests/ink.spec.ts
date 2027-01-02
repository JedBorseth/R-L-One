import type { Locator, Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { holds, loaded, pressUntil, supplierNamed } from "./office-helpers.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, panelNamed, press, rowWith, says } from "./screen.ts";

// Wide enough for every column of the tables: a narrower screen leaves some out to fit.
test.use({ viewport: { width: 1920, height: 1000 } });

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

const section = (page: Page, heading: string) => panelNamed(page, heading, { exact: true });

const jobSays = async (page: Page, woNo: number, ink: string) => {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(ink);
};

/** Raises the supplier's ink PO from Ink to order, and reads it back. */
async function createInkPo(page: Page, rpc: Rpc, supplier: Locator) {
  await press(supplier, "Create ink PO");
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  return rpc.getPurchaseOrder({ poNo: Number(page.url().split("/").pop()) });
}

test("stocks an ink, links it to a plate, orders it for a job and books it used", async ({
  page,
  rpc,
}) => {
  test.setTimeout(150_000);
  const code = testCode();
  const supplierCode = await supplierNamed(rpc, "ZZ Ink supplier");
  const supplierName = `ZZ Ink supplier ${supplierCode}`;
  const colour = `ZZ Blue ${code}`;
  const plateNumber = `ZZP-${code}`;

  // Stock, Ink: a new ink starts as customer ink in litres, in 20 litre pails. This one is bought
  // from the supplier at $4.50 a litre, and a job takes 30 L.
  await page.goto("/stock/ink");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ink");
  await loaded(page);
  const dialog = await pressUntil(page, "New ink", page.getByRole("dialog", { name: "New ink" }));
  await dialog.getByLabel("Colour").fill(colour);
  await expect(dialog.getByRole("combobox", { name: "Type", exact: true })).toContainText(
    "Customer ink",
  );
  await expect(dialog.getByRole("combobox", { name: "Stocked in" })).toContainText("Litres");
  await expect(dialog.getByLabel("Pail size (litres)")).toHaveValue("20");
  await choose(dialog, "Supplier", `${supplierName} (${supplierCode})`);
  await fillIn(dialog, { "Price per litre": "4.50", "Used per job (litres)": "30" });
  await closeWith(dialog, "Add ink");
  const inkRow = rowWith(page, colour);
  await says(inkRow, "Customer ink", "0 litres", "OK");

  // Tooling, Printing plates: the plate's colour links to the ink, suggested by its name.
  await rpc.createTooling({ kind: "plate", number: plateNumber, colours: [colour] });
  await page.goto(`/tooling/plates?q=${encodeURIComponent(plateNumber)}`);
  const plateRow = rowWith(page, plateNumber);
  const inks = await pressUntil(
    plateRow,
    "Inks",
    page.getByRole("dialog", { name: `Inks for plate ${plateNumber}` }),
  );
  await expect(inks.getByRole("combobox", { name: `Ink for ${colour}` })).toContainText(colour);
  await closeWith(inks, "Save inks");

  // An order for an item on the plate makes a job that needs the ink, and there is none.
  const { woNo } = await newJob(rpc, {
    printed: true,
    printMethod: "flexo",
    printRef: plateNumber,
    colours: [colour],
  });
  await jobSays(page, woNo, `Ink to order: ${colour}`);
  const row = rowWith(section(page, "Ink"), colour);
  await expect(row).toContainText("Ink to order");

  // Ink to order: short for the job's 30 L, so two whole pails, 40 L, are proposed. The buyer
  // makes it three pails, and RL One works out the litres.
  await page.goto("/stock/ink-to-order");
  const supplier = section(page, supplierName);
  const line = rowWith(supplier, colour);
  await says(line, "Short for jobs", String(woNo));
  const pails = line.getByLabel(`Pails of ${colour}`);
  const amount = line.getByLabel(`Amount of ${colour}`);
  await expect(pails).toHaveValue("2");
  await expect(amount).toHaveValue("40");
  await pails.fill("3");
  await expect(amount).toHaveValue("60");
  const po = await createInkPo(page, rpc, supplier);
  expect(po.type).toBe("sundry");
  // Raised in litres: three pails of 20 L.
  expect(po.lines.map((l) => [l.quantity, l.price, l.unitCode])).toEqual([[60, 4.5, "LTR"]]);

  // On order now: the job waits for the PO.
  await jobSays(page, woNo, `Ink on order: ${colour}`);

  // Received: the ink is in, three pails on Stock, Ink; 6 L used on the job comes off stock.
  await rpc.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity: 60 }] });
  await page.goto("/stock/ink");
  const stocked = rowWith(page, colour);
  await expect(stocked).toContainText("60 litres");
  const columns = await page.getByRole("columnheader").allTextContents();
  const pailsColumn = columns.findIndex((column) => column.trim() === "Pails");
  expect(pailsColumn).toBeGreaterThan(-1);
  await expect(stocked.getByRole("cell").nth(pailsColumn)).toHaveText("3");
  await page.goto(`/production/${woNo}`);
  await expect(row).toContainText("In stock");
  const book = await pressUntil(
    section(page, "Ink"),
    "Book ink used",
    page.getByRole("dialog", { name: `Book ink used on job ${woNo}` }),
  );
  await book.getByLabel("Used (litres)").fill("6");
  await closeWith(book, "Book ink");
  await expect(row).toContainText("6 litres used");
});

test("counts ink on hand on Ink to order, and creates one PO from changed suggestions", async ({
  page,
  rpc,
}) => {
  test.setTimeout(150_000);
  const code = testCode();
  const supplierCode = await supplierNamed(rpc, "ZZ Ink supplier");
  const supplierName = `ZZ Ink supplier ${supplierCode}`;
  // Two stock inks kept at 30 L or more, none on hand; a customer ink nothing needs yet. All in
  // litres, in 20 L pails, from the one supplier.
  const black = `ZZ Black ${code}`;
  const white = `ZZ White ${code}`;
  const gold = `ZZ Gold ${code}`;
  for (const colour of [black, white]) {
    await rpc.upsertInk({ colour, inkType: "stock", supplierCode, minStock: 30 });
  }
  await rpc.upsertInk({ colour: gold, inkType: "customer", supplierCode });

  await page.goto("/stock/ink-to-order");
  const supplier = section(page, supplierName);
  const blackRow = rowWith(supplier, black);
  const whiteRow = rowWith(supplier, white);
  await expect(blackRow).toContainText("Below minimum");
  await expect(whiteRow.getByLabel(`Pails of ${white}`)).toHaveValue("2");
  await expect(rowWith(supplier, gold)).toHaveCount(0);

  /** Counts `colour` from its on hand button in `where`: full pails and a part pail. */
  const countInk = async (where: Locator, colour: string, full: string, part?: string) => {
    const form = page.getByRole("form", { name: `Count ${colour}` });
    await pressUntil(rowWith(where, colour), `Count ${colour}`, form);
    await form.getByLabel("Full pails").fill(full);
    if (part) await choose(form, "Part pail", part);
    await closeWith(form, "Save count");
  };

  // Black counted at 2 full pails: 40 L is above its minimum, so it drops off the order.
  await countInk(supplier, black, "2");
  await expect(blackRow).toHaveCount(0);
  const counts = section(page, "Count on hand");
  await counts.getByLabel("Find an ink").fill(code);
  const blackCount = rowWith(counts, black);
  await says(blackCount, "40 litres", "Counted");

  // Counted again at half a pail: 10 L, and the order suggests one pail of it, on this screen.
  await countInk(counts, black, "0", "1/2 pail");
  await expect(blackCount).toContainText("10 litres");
  await holds(blackRow, { [`Pails of ${black}`]: "1", [`Amount of ${black}`]: "20" });

  // Gold isn't on the order, and can be counted too.
  const goldCount = rowWith(counts, gold);
  await expect(goldCount).toContainText("Never counted");
  await countInk(counts, gold, "1");
  await expect(goldCount).toContainText("20 litres");

  // Black up to 3 pails, white as suggested, gold added to top up: one PO for all three.
  await blackRow.getByLabel(`Pails of ${black}`).fill("3");
  await expect(blackRow.getByLabel(`Amount of ${black}`)).toHaveValue("60");
  await choose(page, "Add an ink", gold);
  await expect(rowWith(supplier, gold)).toContainText("Added");
  const po = await createInkPo(page, rpc, supplier);
  expect(po.supplierCode).toBe(supplierCode);
  expect(po.lines.map((l) => [l.quantity, l.unitCode])).toEqual([
    [60, "LTR"],
    [40, "LTR"],
    [20, "LTR"],
  ]);
});
