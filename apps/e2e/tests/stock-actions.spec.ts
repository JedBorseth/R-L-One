import type { Locator, Page } from "@playwright/test";
import { newLocation, openPartSheet, openStock, pickPart, stockedPart } from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect } from "./fixtures.ts";
import { test as base } from "./quotes-helpers.ts";
import { closeWith, orderedItem } from "./records.ts";
import { choose, fillIn, openDialog, openPage, press, rowWith, says, shows } from "./screen.ts";
import { testCode } from "./test-codes.ts";

const test = base.extend<{
  /** A part with one pallet of `quantity`, retired when the test ends: it leaves the stock list. */
  newPart: (quantity?: number) => ReturnType<typeof stockedPart>;
}>({
  newPart: async ({ rpc, retirePartLater }, use) =>
    use(async (quantity = 0) => {
      const part = await stockedPart(rpc, { quantity });
      retirePartLater(part.partId);
      return part;
    }),
});

// Wide enough for every column of the tables: a narrower screen leaves some out to fit.
test.use({ viewport: { width: 1920, height: 1000 } });
// The stock screens load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** Opens a part's own page. */
const openPart = (page: Page, part: { partId: number; partNo: string }) =>
  openPage(page, `/stock/${part.partId}`, part.partNo);

/** The value next to a label on the part page's detail lists. */
const detail = (page: Page, term: string) =>
  page
    .locator("dl > div")
    .filter({ has: page.getByText(term, { exact: true }) })
    .locator("dd");

/** The row of the pallet with this reference. */
const palletRow = (page: Page, reference: string) =>
  page.getByRole("row").filter({ has: page.getByRole("cell", { name: reference }) });

/** Opens the one-pallet "Adjust stock" from a part's sheet. */
async function openAdjust(page: Page, sheet: Locator) {
  await press(sheet, "Adjust stock", { timeout: 30_000 });
  return page.getByRole("dialog", { name: "Adjust stock", exact: true });
}

test("adds a stocked item and a board size", async ({ page, rpc, retirePartLater }) => {
  const partNo = testCode("E2E-", 14);
  await openStock(page);

  const form = await openDialog(page, "New part", "New part");
  await expect(form.getByRole("radio", { name: "Other item" })).toHaveAttribute("data-state", "on");
  await fillIn(form, {
    "Part no.": partNo,
    Description: "ZZ e2e strapping",
    "Minimum stock": "25",
  });
  await closeWith(form, "Add part");
  await expect(page.getByText(`Added ${partNo}`)).toBeVisible();

  // The new part opens in its sheet.
  const sheet = page.getByRole("dialog", { name: partNo });
  await shows(sheet, "ZZ e2e strapping", "No pallets on hand");
  const created = await rpc.listParts({ search: partNo });
  expect(created.map((p) => p.minStock)).toEqual([25]);
  for (const p of created) retirePartLater(p.id);
  await page.keyboard.press("Escape");

  // A board size is numbered from its grade's first ten characters and its width x length in inches.
  const grade = testCode();
  await rpc.createMaterial({ grade, description: "ZZ e2e part form board" });
  const boardPartNo = `${grade}-20.3125x46.625`;

  await press(page, "New part");
  await form.getByRole("radio", { name: "Board" }).click();
  await choose(form, "Grade", new RegExp(`^${grade}`));
  await fillIn(form, { "Width (in)": "20 5/16", "Length (in)": "46 10/16" });
  await expect(form.getByLabel("Stock sheet")).toBeChecked();
  await closeWith(form, "Add part");
  await expect(page.getByText(`Added ${boardPartNo}`)).toBeVisible();
  const board = await rpc.listParts({ search: boardPartNo, kind: "board" });
  expect(board.map((p) => [p.deckle16ths, p.isStockBoard])).toEqual([[325, true]]);
  for (const p of board) retirePartLater(p.id);
});

test("edits a part's description and stock levels", async ({ page, newPart }) => {
  const part = await newPart();
  await openPart(page, part);

  const form = await openDialog(page, "Edit part", "Edit part");
  await expect(form.getByLabel("Description")).toHaveValue("ZZ e2e stocked item");
  await fillIn(form, {
    Description: "ZZ e2e stocked item, renamed",
    "Unit cost": "2.5",
    "Minimum stock": "40",
    "Re-order level": "60",
  });
  await closeWith(form, "Save part");
  await shows(page, `Saved ${part.partNo}`, "ZZ e2e stocked item, renamed");
  await expect(detail(page, "Minimum")).toHaveText("40");
  await expect(detail(page, "Re-order level")).toHaveText("60");
  await expect(detail(page, "Sheet cost")).toContainText("2.50");
});

test("transfers free stock to another part", async ({ page, newPart }) => {
  const from = await newPart(20);
  const to = await newPart();
  await openPart(page, from);

  const form = await openDialog(page, "Transfer", "Transfer stock");
  await says(form.getByRole("combobox", { name: "From pallet" }), `#${from.palletId}`);
  await form.getByLabel("Quantity").fill("8");
  await pickPart(form, "To part", to.partNo);
  await closeWith(form, "Transfer");
  await expect(page.getByText(`Transferred 8 from ${from.partNo} to ${to.partNo}`)).toBeVisible();

  await expect(detail(page, "Physical")).toHaveText("12");

  await openPart(page, to);
  await expect(detail(page, "Physical")).toHaveText("8");
  await expect(page.getByRole("cell", { name: `FROM ${from.partNo}` }).first()).toBeVisible();

  // More than the pallet holds is refused with the figures.
  await openPart(page, from);
  await press(page, "Transfer");
  await form.getByLabel("Quantity").fill("50");
  await pickPart(form, "To part", to.partNo);
  await press(form, "Transfer");
  await expect(form.getByRole("alert")).toContainText("50 asked for, 12 available");
});

test("moves a whole pallet to another location from the part's page", async ({
  page,
  rpc,
  newPart,
}) => {
  const part = await newPart(30);
  const bay = await newLocation(rpc);

  await openPart(page, part);
  const form = await openDialog(
    page,
    `Move pallet ${part.palletId}`,
    `Move pallet #${part.palletId}`,
  );
  await expect(form).toContainText("now at WHSE");
  await form.getByPlaceholder("Location code or name").fill(bay);
  await closeWith(form, bay);
  const row = page.getByRole("row").filter({
    has: page.getByRole("button", { name: `Move pallet ${part.palletId}` }),
  });
  await says(row, bay, "30");
});

test("allocates a pallet to a job and frees it", async ({ page, rpc, newPart }) => {
  const { woNo, code } = await orderedItem(rpc, "ZZ Stock", { quantity: 500 });
  const part = await newPart(30);

  const sheet = await openPartSheet(page, part.partNo);
  await expect(sheet.getByRole("cell", { name: "30", exact: true })).toBeVisible();

  const form = await openDialog(sheet, "Allocate", "Allocate pallet");
  await expect(form.getByRole("combobox", { name: "Pallet" })).toContainText(`#${part.palletId}`);
  await form.getByRole("combobox", { name: "Job" }).click();
  await page.getByPlaceholder("Search job no., part or customer…").fill(String(woNo));
  await page.getByRole("option").filter({ hasText: code }).click();
  await closeWith(form, "Allocate");
  await expect(page.getByText(`Pallet #${part.palletId} allocated to job ${woNo}`)).toBeVisible();
  await expect(sheet.getByText(`Job ${woNo}`, { exact: true })).toBeVisible();

  // An allocated pallet can't be transferred, and freeing it returns it to free stock.
  await expect(sheet.getByRole("button", { name: "Transfer" })).toBeDisabled();
  await press(sheet, "Allocate");
  await expect(form.getByText(`is allocated to job ${woNo}`)).toBeVisible();
  await closeWith(form, "Free pallet");
  await expect(page.getByText(`Pallet #${part.palletId} is free stock again`)).toBeVisible();
  await expect(sheet.getByText(`Job ${woNo}`, { exact: true })).toHaveCount(0);
});

test("adjusts stock on the part's own page, reached from its sheet", async ({
  page,
  rpc,
  newPart,
}) => {
  const part = await newPart(5);

  const sheet = await openPartSheet(page, part.partNo);
  await sheet.getByRole("link", { name: "Open full page" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`/stock/${part.partId}$`));
  await expect(page.getByRole("heading", { name: part.partNo, level: 1 })).toBeVisible();

  // Adjust Pallet Stock: a new quantity for the pallet and two new pallets, with one reason.
  const form = await openDialog(page, "Adjust stock", "Adjust pallet stock");
  await form.getByLabel(`New quantity for pallet ${part.palletId}`).fill("3");
  await fillIn(
    form,
    { Pallets: "2", "Quantity on each": "4", Reference: "ZZ E2E BAY", Reason: "ZZ e2e found more" },
    { exact: true },
  );
  // It happened yesterday, and is keyed today.
  await form.getByLabel("Date", { exact: true }).fill(businessDaysFromToday(-1));
  await press(form, "Save adjustment");
  await expect(form.getByRole("alert")).toContainText("confirm adjusting shared stock");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await closeWith(form, "Save adjustment");
  await expect(page.getByText(`Adjusted ${part.partNo}`)).toBeVisible();
  await expect(page.getByRole("cell", { name: "ZZ E2E BAY" })).toHaveCount(2);
  expect((await rpc.getPart({ id: part.partId })).physical).toBe(11);
  // The new pallets count from yesterday; the old one, first stocked today, can't change before.
  await page.goto(`/stock/movements?part=${part.partId}&to=${businessDaysFromToday(-1)}`);
  await expect(rowWith(page, "ZZ e2e found more")).toHaveCount(2);
});

test("a new pallet of a finished part takes the item's cost unless one is typed", async ({
  page,
  rpc,
}) => {
  // Costed 1.20 each at its one break, and ordered once so its finished part exists.
  const part = await orderedItem(rpc, "ZZ Stock", {
    quantity: 500,
    price: 2,
    breaks: [{ quantity: 500, totalCostPer1000: 1200, priceEach: 2 }],
  });

  // Adjust Pallet Stock on the part's page, with no cost typed.
  await openPart(page, part);
  const pallets = await openDialog(page, "Adjust stock", "Adjust pallet stock");
  await expect(pallets.getByLabel("Cost per unit")).toHaveAttribute("placeholder", "Item's cost");
  await fillIn(
    pallets,
    {
      Pallets: "1",
      "Quantity on each": "40",
      Reference: "ZZ E2E SHELF",
      Reason: "ZZ e2e turned up in a count",
    },
    { exact: true },
  );
  await closeWith(pallets, "Save adjustment");
  // 40 is fewer than the item's smallest break, so the pallet takes that break's 1.20 each.
  const shelf = palletRow(page, "ZZ E2E SHELF");
  await expect(shelf.getByRole("cell", { name: "1.20", exact: true })).toBeVisible();

  // The one-pallet adjustment has the cost too, and a typed cost wins.
  const sheet = await openPartSheet(page, part.partNo);
  const one = await openAdjust(page, sheet);
  await expect(one.getByLabel("Cost per unit")).toHaveAttribute("placeholder", "Item's cost");
  await fillIn(one, { Quantity: "10", "Cost per unit": "0.75" });
  await one.getByLabel("Reason", { exact: true }).fill("ZZ e2e costed by hand");
  await closeWith(one, "Save adjustment");
  await expect(page.getByText(`Added 10 × ${part.partNo}`)).toBeVisible();

  const { pallets: held } = await rpc.getPart({ id: part.partId });
  expect(
    held.map((p) => [p.quantity, p.unitCost]).sort((a, b) => Number(a[0]) - Number(b[0])),
  ).toEqual([
    [10, 0.75],
    [40, 1.2],
  ]);
});

test("a new pallet takes the pallet type chosen on either Adjust stock form", async ({
  page,
  rpc,
  newPart,
}) => {
  // Sorted first, so it is in the list however many pallet types earlier runs left behind.
  const palletType = testCode("", 10);
  await rpc.upsertReferenceCode({
    kind: "pallet_type",
    code: palletType,
    description: "ZZ e2e stock pallet",
    sortOrder: -1,
  });
  const part = await newPart(5);
  const typeOption = page.getByRole("option", { name: new RegExp(`^${palletType}`) });

  // Adjust Pallet Stock on the part's page: the pallets it adds are of the type chosen.
  await openPart(page, part);
  const pallets = await openDialog(page, "Adjust stock", "Adjust pallet stock");
  await fillIn(
    pallets,
    { Pallets: "1", "Quantity on each": "6", Reference: "ZZ E2E TYPED" },
    { exact: true },
  );
  await pallets.getByRole("combobox", { name: "Pallet type", exact: true }).click();
  await typeOption.click();
  await pallets.getByLabel("Reason", { exact: true }).fill("ZZ e2e found on a typed pallet");
  await pallets.getByLabel("Confirm shared stock adjustment").check();
  await closeWith(pallets, "Save adjustment");
  // The part's pallets show the type, and so does the form's own list of them.
  const typed = palletRow(page, "ZZ E2E TYPED");
  await expect(typed.getByRole("cell", { name: palletType, exact: true })).toBeVisible();
  await press(page, "Adjust stock");
  await expect(pallets.getByRole("columnheader", { name: "Type", exact: true })).toBeVisible();
  await expect(pallets.getByRole("cell", { name: palletType, exact: true })).toHaveCount(1);
  await closeWith(pallets, "Cancel");

  // The one-pallet adjustment asks for the type of a new pallet too.
  const sheet = await openPartSheet(page, part.partNo);
  const one = await openAdjust(page, sheet);
  await one.getByLabel("Quantity").fill("9");
  await one.getByRole("combobox", { name: "Pallet type", exact: true }).click();
  await typeOption.click();
  await one.getByLabel("Reason", { exact: true }).fill("ZZ e2e one typed pallet");
  await one.getByLabel("Confirm shared stock adjustment").check();
  await closeWith(one, "Save adjustment");
  await expect(page.getByText(`Added 9 × ${part.partNo}`)).toBeVisible();
  // The part's sheet lists each pallet's type once a pallet has one.
  await expect(sheet.getByRole("columnheader", { name: "Type", exact: true })).toBeVisible();
  await expect(sheet.getByRole("cell", { name: palletType, exact: true })).toHaveCount(2);

  // A new pallet cannot be given a pallet type that has been retired.
  await rpc.setReferenceCodeActive({ kind: "pallet_type", code: palletType, active: false });
  await expect(
    rpc.adjustStock({
      confirmSharedStock: true,
      partId: part.partId,
      quantityDelta: 1,
      reasonText: "ZZ e2e retired pallet type",
      palletTypeCode: palletType,
    }),
  ).rejects.toThrow(/UnknownReference/);
});
