import { expect, type Locator, type Page } from "@playwright/test";
import { sql } from "./db.ts";
import type { Rpc } from "./fixtures.ts";
import {
  addCode,
  approvedItem,
  customerNamed,
  millGrade,
  orderedItem,
  orderItem,
  TWO_OUT,
} from "./records.ts";
import { choose, openDialog, openPage, rowWith } from "./screen.ts";
import { testCode } from "./test-codes.ts";

/** Made-up suppliers, board, stock and purchase orders for the browser tests. ZZ data only. */

type Sent<Name extends keyof Rpc> = Parameters<Rpc[Name]>[0];

/** A made-up supplier called `label` and its code; returns its code and name. */
export async function newSupplier(
  rpc: Rpc,
  label = "ZZ Mill",
  more: Partial<Sent<"createSupplier">> = {},
) {
  const code = testCode("", 10);
  const name = `${label} ${code}`;
  await rpc.createSupplier({ code, name, ...more });
  return { code, name };
}

/** A made-up customer's approved item (`design`), and a proposal to buy it a new die, charged at 300. */
export async function dieToOrder(rpc: Rpc, design: Parameters<typeof approvedItem>[3] = {}) {
  const code = await customerNamed(rpc, "ZZ Tooling");
  const specNo = await approvedItem(rpc, code, "ZZ die-cut tray", design);
  await sql(
    "INSERT INTO tooling_needs (kind, spec_id, charge) SELECT 'die', id, 300 FROM specs WHERE item_no = $1",
    [specNo],
  );
  return specNo;
}

/** Opens Purchase orders. Returns its search box: once that shows, the page is interactive. */
export async function openPurchaseOrders(page: Page) {
  await page.goto("/purchasing");
  const search = page.getByPlaceholder("Search PO, supplier, job, grade, size…");
  await expect(search).toBeVisible();
  return search;
}

/** The title of a PO's page: its number and its status. */
export const poHeading = (page: Page, poNo: number) =>
  page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) });

/** Opens a PO. */
export async function openPo(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  await expect(poHeading(page, poNo)).toBeVisible();
}

/** The number of the PO that opens once it is raised on screen. */
export async function raisedPo(page: Page) {
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(poHeading(page, poNo)).toBeVisible();
  return poNo;
}

/** The first line of the PO on screen. */
export const poLine = (page: Page) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });

/** A location of its own, so no other test's stock or stocktake shares it. */
export async function newLocation(rpc: Rpc) {
  const code = testCode("L", 10);
  await addCode(rpc, "location", code, `ZZ e2e bay ${code}`);
  return code;
}

/** Puts `quantity` of a part on a new pallet at a location. */
export const stockAt = (rpc: Rpc, partId: number, quantity: number, locationCode?: string) =>
  rpc.adjustStock({
    partId,
    quantityDelta: quantity,
    reasonText: "ZZ e2e opening stock",
    confirmSharedStock: true,
    ...(locationCode && { locationCode }),
  });

type Stocked = { quantity?: number; locationCode?: string } & Partial<Sent<"createPart">>;

/**
 * A part that is neither board nor a box, with one pallet of `quantity` when that is given. Board
 * keeps the number and the description its grade and size give it.
 */
export async function stockedPart(rpc: Rpc, { quantity = 0, locationCode, ...part }: Stocked = {}) {
  const { id: partId, partNo } = await rpc.createPart({
    kind: "other",
    ...(part.kind !== "board" && {
      partNo: testCode("PT-", 14),
      description: "ZZ e2e stocked item",
    }),
    ...part,
  });
  const pallet = quantity > 0 ? await stockAt(rpc, partId, quantity, locationCode) : undefined;
  return { partId, partNo, palletId: pallet?.id ?? 0 };
}

/** A stock sheet of a grade, 48 x 96 in, with `quantity` of it free when that is given. */
export const stockBoard = (rpc: Rpc, materialId: number, sheet: Stocked = {}) =>
  stockedPart(rpc, {
    kind: "board",
    materialId,
    deckle16ths: 48 * 16,
    chop16ths: 96 * 16,
    isStockBoard: true,
    ...sheet,
  });

/**
 * A 32 ECT grade a mill sells at `bands` (null: no price on file), and a stock sheet of it, 48 x 80.5
 * in (26.833 ft²), with a minimum of 100 and `quantity` in stock. `label` is how re-orders name it.
 */
export async function sheetToReorder(
  rpc: Rpc,
  bands: NonNullable<Sent<"upsertSupplierMaterial">["bands"]> | null,
  quantity = 0,
) {
  const mill = await newSupplier(rpc);
  const grade = `ZZ ${testCode()} C`;
  const { id: materialId } = await rpc.createMaterial({
    grade,
    description: "ZZ e2e stock board",
    ect: 32,
  });
  await rpc.upsertSupplierMaterial({
    materialId,
    supplierCode: mill.code,
    ...(bands && { bands }),
  });
  const sheet = await stockBoard(rpc, materialId, {
    chop16ths: 80.5 * 16,
    sheetCost: 2.5,
    minStock: 100,
    quantity,
  });
  return { ...sheet, mill, grade, materialId, label: `${grade} 48 × 80.5 in` };
}

/** Opens Board inventory at a grade. Returns the row of the sheet. */
export async function openBoard(page: Page, { grade, partId }: { grade: string; partId: number }) {
  await openPage(page, `/stock/board?q=${encodeURIComponent(grade)}`, "Board inventory");
  const row = page.getByTestId(`board-${partId}`);
  await expect(row).toBeVisible();
  return row;
}

/** The re-order of a sheet ticked on Board inventory: its boxes, and the details under them. */
export const reorderOf = (page: Page, partId: number) => ({
  size: page.getByTestId(`reorder-${partId}`),
  details: page.getByTestId(`reorder-${partId}-detail`),
});

/** Says which POs were raised. */
export const raisedNote = (page: Page) => page.getByRole("status").filter({ hasText: "Raised:" });

/**
 * A job for 700 of a new item cut two out of a 37 5/8 x 46 in sheet (`TWO_OUT`): 350 sheets of the
 * grade, or of no board when `supplierMaterialId` is null. `design` is more of the item.
 */
export const boardJob = (
  rpc: Rpc,
  supplierMaterialId: number | null,
  design: Parameters<typeof orderedItem>[2] = {},
) =>
  orderedItem(rpc, "ZZ Board", {
    quantity: 700,
    ...TWO_OUT,
    ...(supplierMaterialId !== null && { supplierMaterialId }),
    ...design,
  });

/** A customer's item bought in and kept in stock, with an order for 100, which makes its part. */
export async function boughtInItem(
  rpc: Rpc,
  design: Parameters<typeof approvedItem>[3] = {},
  description = "ZZ bought-in tray",
) {
  const code = await customerNamed(rpc, "ZZ Bought In");
  const specNo = await approvedItem(rpc, code, description, {
    boughtIn: true,
    boughtInType: "receive_to_stock",
    ...design,
  });
  const { orderNo } = await orderItem(rpc, specNo, 100, { dueIn: 15 });
  return { code, specNo, orderNo };
}

/** Raises the PO for a job's board: 350 sheets from a mill. */
export async function jobBoardPo(rpc: Rpc, woNo: number, mill: string, quantity = 350) {
  const [po] = await rpc.raiseJobBoardPurchaseOrders({
    lines: [{ worksOrderNo: woNo, supplierCode: mill, quantity }],
  });
  return po!;
}

/** A PO for stock sheets, 48 x 96 in, of a mill's own grade at 100 per MSF: a line of each quantity. */
export async function boardPo(
  rpc: Rpc,
  quantities: ReadonlyArray<number>,
  more: Partial<Sent<"createPurchaseOrder">> = {},
) {
  const board = await millGrade(rpc, { flute: "B" });
  const sheet = await stockBoard(rpc, board.materialId);
  const { poNo, lines } = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode: board.mill,
    lines: quantities.map((quantity) => ({ partId: sheet.partId, quantity })),
    ...more,
  });
  return { ...board, ...sheet, poNo, lines };
}

/** A sundry PO for these lines to a supplier of its own, `ZZ Supplier CODE` unless labelled. */
export async function sundryPo(
  rpc: Rpc,
  lines: Sent<"createPurchaseOrder">["lines"],
  { label = "ZZ Supplier", ...supplier }: { label?: string } & Partial<Sent<"createSupplier">> = {},
) {
  const { code, name } = await newSupplier(rpc, label, supplier);
  const po = await rpc.createPurchaseOrder({ type: "sundry", supplierCode: code, lines });
  return { code, name, poNo: po.poNo, lines: po.lines };
}

/** Books these quantities in on a PO's lines, in their order; 0 is a line nothing came on. */
export const receivePo = (
  rpc: Rpc,
  { poNo, lines }: Pick<Awaited<ReturnType<typeof sundryPo>>, "poNo" | "lines">,
  quantities: ReadonlyArray<number>,
  more: Partial<Sent<"receiveGoods">> = {},
) =>
  rpc.receiveGoods({
    poNo,
    lines: lines.flatMap(({ id }, i) =>
      quantities[i] ? [{ poLineId: id, quantity: quantities[i] }] : [],
    ),
    ...more,
  });

/** Opens a PO and its "Receive goods". Returns the dialog. */
export async function openReceipt(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  const dialog = await openDialog(page, "Receive goods", "Receive goods", { timeout: 30_000 });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Opens Inventory. Returns its search box, which only the browser renders. */
export async function openStock(page: Page) {
  await openPage(page, "/stock", "Inventory");
  const search = page.getByPlaceholder("Search parts…");
  await expect(search).toBeVisible();
  return search;
}

/** Opens Inventory and a part on it, beside the list. Returns the part's sheet. */
export async function openPartSheet(page: Page, partNo: string) {
  await (await openStock(page)).fill(partNo);
  await rowWith(page, partNo).click();
  return page.getByRole("dialog", { name: partNo });
}

/** Finds a part by its number in a form's picker, and picks it. */
export async function pickPart(form: Locator, label: string, partNo: string) {
  await form.getByRole("combobox", { name: label, exact: true }).click();
  await form.page().getByPlaceholder("Search part no. or description…").fill(partNo);
  await form.page().getByRole("option", { name: partNo }).click();
}

/** Opens "New stocktake" on the stocktakes and chooses the location to count. Returns the dialog. */
export async function startStocktake(page: Page, location: string) {
  await openPage(page, "/stock/stocktakes", "Stocktakes");
  // The list renders in the browser only: once it has, the page is hydrated and clickable.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const dialog = await openDialog(page, "New stocktake", "New stocktake");
  await choose(dialog, "Location", new RegExp(location));
  return dialog;
}
