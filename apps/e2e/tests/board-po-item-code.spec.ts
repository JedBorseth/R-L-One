import { openCommandMenu } from "./command-menu.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { testCode } from "./print-helpers.ts";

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
async function boardAndJob(rpc: Rpc) {
  const supplierCode = testCode("", 10);
  await rpc.createSupplier({ code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const grade = await rpc.createMaterial({
    grade: `ZZ ${testCode("", 8)} B`,
    description: "ZZ e2e board",
  });
  const price = await rpc.upsertSupplierMaterial({
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc.createPart({
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  const customer = testCode();
  const customerName = `ZZ Coded ${customer}`;
  await rpc.createCustomer({ code: customer, name: customerName });
  const spec = await rpc.createSpec({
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
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 700,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return { supplierCode, sheet, woNo, specNo: spec.specNo, customerName };
}

test("prints a customer order's board PO with the item code, and stock sheets without", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, sheet, woNo, specNo, customerName } = await boardAndJob(rpc);
  const job = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 240, price: 100, worksOrderNo: woNo }],
  });
  const stock = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode,
    lines: [{ partId: sheet.id, quantity: 120, price: 100 }],
  });
  const ref = `${job.poNo}-${codeOf(specNo)}`;

  // The supplier's copy: the code after the PO number, nobody typed it, and nothing that says
  // whose item it is.
  await page.goto(`/purchasing/${job.poNo}/print`);
  const doc = (await downloadPdf(page)).text;
  expect(doc).toContain(`PO no. for load tag: ${ref}`);
  expect(doc).toContain(`Please quote PO ${ref} on`);
  expect(doc).not.toContain(specNo);
  expect(doc).not.toContain(customerName);

  // Stock sheets: the plain number.
  await page.goto(`/purchasing/${stock.poNo}/print`);
  const stockDoc = (await downloadPdf(page)).text;
  expect(stockDoc).toContain(`Please quote PO ${stock.poNo} on`);
  expect(stockDoc).not.toContain("PO no. for load tag");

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
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page).toHaveURL(new RegExp(`/purchasing/${job.poNo}$`));
  }
});

test("asks for the item when a customer order's board line has none, and takes its job", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { supplierCode, sheet, woNo, specNo } = await boardAndJob(rpc);
  // A customer order's PO (it has a job line) with a second line that names no job.
  const po = await rpc.createPurchaseOrder({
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
  await expect(prompt).toContainText("Line 2 has no item");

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
