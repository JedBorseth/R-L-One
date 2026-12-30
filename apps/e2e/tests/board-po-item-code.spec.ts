import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Item codes on board POs (Trello card 120): board bought for a customer's order goes to the
 * supplier as the PO number with a disguised item code after it, worked out by RL One; stock
 * sheets get the plain number; and the full code finds the PO. ZZ data only.
 */

interface Po {
  readonly poNo: number;
}

/** First letter, the number, last letter: ZZQ1004 gives Z1004Q. */
const codeOf = (itemNo: string) => {
  const [, letters = "", rest = ""] = /^([A-Z]+)(\d.*)$/.exec(itemNo) ?? [];
  return `${letters[0]}${rest}${letters.at(-1)}`;
};

/** A ZZ mill, a stock sheet it sells, and a job for a ZZ customer's carton of that grade. */
async function boardAndJob(request: APIRequestContext) {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode("", 8)} B`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  const customer = testCode();
  const customerName = `ZZ Coded ${customer}`;
  await rpc(request, "createCustomer", { code: customer, name: customerName });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ coded carton",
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
  return { supplierCode, sheet, woNo, specNo: spec.specNo, customerName };
}

test("prints a customer order's board PO with the item code, and stock sheets without", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, sheet, woNo, specNo, customerName } = await boardAndJob(request);
  const job = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 240, price: 100, worksOrderNo: woNo }],
  });
  const stock = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 120, price: 100 }],
  });
  const ref = `${job.poNo}-${codeOf(specNo)}`;

  // The supplier's copy: the code after the PO number, nobody typed it, and nothing that says
  // whose item it is.
  await page.goto(`/purchasing/${job.poNo}/print`);
  const doc = page.getByRole("article", { name: `Purchase order ${job.poNo}` });
  await expect(doc.getByTestId("po-number")).toHaveText(ref, { timeout: 30_000 });
  await expect(doc.getByTestId("po-line-ref")).toContainText(ref);
  await expect(doc).toContainText(`Please quote PO ${ref}`);
  await expect(doc).not.toContainText(specNo);
  await expect(doc).not.toContainText(customerName);

  // Stock sheets: the plain number.
  await page.goto(`/purchasing/${stock.poNo}/print`);
  const stockDoc = page.getByRole("article", { name: `Purchase order ${stock.poNo}` });
  await expect(stockDoc.getByTestId("po-number")).toHaveText(String(stock.poNo), {
    timeout: 30_000,
  });
  await expect(stockDoc.getByTestId("po-line-ref")).toHaveCount(0);

  // The PO page shows the line's supplier's PO number; the PO itself is still the number.
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/purchasing/${job.poNo}`);
  await expect(page.getByTestId("line-supplier-po-1")).toContainText(ref, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`PO ${job.poNo}`);

  // The full code from a load tag finds the same PO as its number.
  for (const query of [ref, String(job.poNo)]) {
    await page.goto("/");
    const { menu, input } = await openCommandMenu(page);
    await input.fill(query);
    const hit = menu
      .getByRole("group", { name: "Purchase orders" })
      .getByRole("option")
      .filter({ hasText: String(job.poNo) })
      .first();
    await expect(hit).toBeVisible({ timeout: 30_000 });
    await hit.click();
    await expect(page).toHaveURL(new RegExp(`/purchasing/${job.poNo}$`));
  }
});

test("asks for the item when a customer order's board line has none, and takes its job", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, sheet, woNo, specNo } = await boardAndJob(request);
  // A customer order's PO (it has a job line) with a second line that names no job.
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [
      { partId: sheet.id, quantity: 240, price: 100, worksOrderNo: woNo },
      { partId: sheet.id, quantity: 120, price: 100 },
    ],
  });

  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/purchasing/${po.poNo}`);
  const prompt = page.getByRole("status", { name: "Item to link" });
  await expect(prompt).toContainText("Line 2 has no item", { timeout: 30_000 });

  await page.getByRole("button", { name: "Actions for line 2" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Job", { exact: true }).fill(String(woNo));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Line 2 saved")).toBeVisible();

  await expect(prompt).toHaveCount(0);
  await expect(page.getByTestId("line-supplier-po-2")).toContainText(
    `${po.poNo}-${codeOf(specNo)}`,
  );
});
