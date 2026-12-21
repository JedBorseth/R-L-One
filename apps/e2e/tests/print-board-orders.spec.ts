import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Print board orders (Trello cards 67 and 68; OrderlineBOX Board Orders, `PCKp005`): board
 * POs not yet printed on a Stock board tab and a Job orders tab, the dashboard panel that
 * counts them, and the PO document, which gives board sizes in inches and the MSF ordered.
 * ZZ data only.
 */

interface Po {
  readonly poNo: number;
}

/**
 * A ZZ mill selling a ZZ grade at $100/MSF, a 48" x 96" stock sheet of it (32 ft², so 120
 * sheets are 3.84 MSF), and a job for a carton of that grade.
 */
async function boardAndJob(request: APIRequestContext) {
  const supplierCode = testCode("", 10);
  const supplierName = `ZZ Mill ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode("", 8)} B`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Print ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ board order carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return { supplierCode, supplierName, sheet, woNo };
}

const row = (page: Page, poNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: String(poNo), exact: true }) });

test("lists board orders to print on a stock board tab and a job orders tab", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, supplierName, sheet, woNo } = await boardAndJob(request);
  const stock = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 120, price: 100 }],
  });
  const job = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 240, price: 100, worksOrderNo: woNo }],
  });
  await stubPrint(page);

  // The dashboard's panel counts each tab and opens it.
  await rpc(request, "setMyDashboard", { dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  const panel = page.getByRole("list", { name: "Print board orders" });
  await expect(panel.getByRole("link", { name: /^Stock board to print: \d+$/ })).toBeVisible({
    timeout: 30_000,
  });
  await panel.getByRole("link", { name: /^Job orders to print: \d+$/ }).click();
  await expect(page).toHaveURL(/\/purchasing\/board-orders\?tab=job/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Print board orders");

  // Job orders: the job's board, with its job; the stock order is not here.
  await expect(row(page, job.poNo)).toContainText(supplierName, { timeout: 30_000 });
  await expect(row(page, job.poNo)).toContainText(String(woNo));
  await expect(row(page, stock.poNo)).toHaveCount(0);

  // Stock board: the stock order, 120 sheets of 32 ft² = 3.84 MSF.
  await page.getByRole("tab", { name: /^Stock board/ }).click();
  await expect(page).toHaveURL(/tab=stock/);
  await expect(row(page, stock.poNo)).toContainText("3.84", { timeout: 30_000 });
  await expect(row(page, job.poNo)).toHaveCount(0);

  // Print one: the PO gives the sheet in inches and the MSF, never mm or ft² a sheet.
  await row(page, stock.poNo)
    .getByRole("link", { name: `Print PO ${stock.poNo}` })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print", {
    timeout: 30_000,
  });
  const doc = page.getByRole("article", { name: `Purchase order ${stock.poNo}` });
  await expect(doc).toContainText("48 × 96 in");
  await expect(doc).toContainText("120 sheets");
  await expect(doc.getByTestId("po-line-msf")).toHaveText("3.84");
  await expect(doc.getByTestId("po-total-msf")).toHaveText("3.84 MSF");
  await expect(doc).not.toContainText("ft²");
  await expect(doc).not.toContainText(" mm");
  await expect(doc).not.toContainText(sheet.partNo);
  await page.getByRole("button", { name: "Mark 1 printed" }).click();
  await expect(page.getByText("1 order marked printed and locked")).toBeVisible();

  // Printed, it leaves the tab for Recently printed.
  await page.goto("/purchasing/board-orders");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Print board orders");
  await expect(page.getByTestId("board-orders-count-stock")).toBeVisible({ timeout: 30_000 });
  await expect(row(page, stock.poNo)).toHaveCount(0);
  await page.getByRole("button", { name: "Recently printed" }).click();
  await expect(row(page, stock.poNo)).toBeVisible({ timeout: 30_000 });

  // Marked printed from the list (sent another way), the job order leaves its tab too.
  await page.getByRole("tab", { name: /^Job orders/ }).click();
  await page.getByRole("button", { name: "To print" }).click();
  await row(page, job.poNo)
    .getByRole("button", { name: `Mark PO ${job.poNo} printed` })
    .click();
  await expect(page.getByText(`PO ${job.poNo} marked printed and locked`)).toBeVisible();
  await expect(row(page, job.poNo)).toHaveCount(0);
});
