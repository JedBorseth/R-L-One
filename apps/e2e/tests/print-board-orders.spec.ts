import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { stubPrint } from "./print-helpers.ts";
import { millGrade, orderedItem, TWO_OUT } from "./records.ts";
import { contains, press, rowLinking, says } from "./screen.ts";

/**
 * Print board orders (Trello cards 67 and 68; OrderlineBOX Board Orders, `PCKp005`): board
 * POs not yet printed on a Stock board tab and a Job orders tab, the dashboard panel that
 * counts them, and the PO document, which gives board sizes in inches and the MSF ordered.
 * ZZ data only.
 */

/**
 * A ZZ mill selling a ZZ grade at $100/MSF, a 48" x 96" stock sheet of it (32 ft², so 120
 * sheets are 3.84 MSF), and a job for a carton of that grade.
 */
async function boardAndJob(rpc: Rpc) {
  const { mill, millName, materialId, supplierMaterialId } = await millGrade(rpc, { flute: "B" });
  const sheet = await rpc.createPart({
    kind: "board",
    materialId,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  const item = { ...TWO_OUT, supplierMaterialId };
  const { woNo } = await orderedItem(rpc, "ZZ Print", { quantity: 700, ...item });
  return { supplierCode: mill, supplierName: millName, sheet, woNo };
}

test("lists board orders to print on a stock board tab and a job orders tab", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, supplierName, sheet, woNo } = await boardAndJob(rpc);
  const stock = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 120, price: 100 }],
  });
  const job = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 240, price: 100, worksOrderNo: woNo }],
  });
  await stubPrint(page);

  // The dashboard's panel counts each tab and opens it.
  await rpc.setMyDashboard({ dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  const panel = page.getByRole("list", { name: "Print board orders" });
  await expect(panel.getByRole("link", { name: /^Stock board to print: \d+$/ })).toBeVisible();
  await panel.getByRole("link", { name: /^Job orders to print: \d+$/ }).click();
  await expect(page).toHaveURL(/\/purchasing\/board-orders\?tab=job/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Print board orders");

  // Job orders: the job's board, with its job; the stock order is not here.
  await says(rowLinking(page, job.poNo), supplierName, String(woNo));
  await expect(rowLinking(page, stock.poNo)).toHaveCount(0);

  // Stock board: the stock order, 120 sheets of 32 ft² = 3.84 MSF.
  await page.getByRole("tab", { name: /^Stock board/ }).click();
  await expect(page).toHaveURL(/tab=stock/);
  await expect(rowLinking(page, stock.poNo)).toContainText("3.84");
  await expect(rowLinking(page, job.poNo)).toHaveCount(0);

  // Print one: the PO gives the sheet in inches and the MSF, never mm or ft² a sheet.
  await rowLinking(page, stock.poNo)
    .getByRole("link", { name: `Print PO ${stock.poNo}` })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print");
  const doc = (await downloadPdf(page)).text;
  contains(doc, `Please quote PO ${stock.poNo} on`, "48 × 96 in");
  // The line's MSF after its sheets, and the order's total.
  contains(doc, "120 sheets 3.84", "3.84 MSF");
  expect(doc).not.toContain("ft²");
  expect(doc).not.toContain(" mm");
  expect(doc).not.toContain(sheet.partNo);
  await press(page, "Mark 1 printed");
  await expect(page.getByText("1 order marked printed and locked")).toBeVisible();

  // Printed, it leaves the tab for Recently printed.
  await page.goto("/purchasing/board-orders");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Print board orders");
  await expect(page.getByTestId("board-orders-count-stock")).toBeVisible();
  await expect(rowLinking(page, stock.poNo)).toHaveCount(0);
  await press(page, "Recently printed");
  await expect(rowLinking(page, stock.poNo)).toBeVisible();

  // Marked printed from the list (sent another way), the job order leaves its tab too.
  await page.getByRole("tab", { name: /^Job orders/ }).click();
  await press(page, "To print");
  await press(rowLinking(page, job.poNo), `Mark PO ${job.poNo} printed`);
  await expect(page.getByText(`PO ${job.poNo} marked printed and locked`)).toBeVisible();
  await expect(rowLinking(page, job.poNo)).toHaveCount(0);
});
