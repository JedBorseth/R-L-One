import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newCustomer, newQuote, openQuote, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Converting a quote into a job that can be bought for and made (docs/quote-to-invoice-gaps.md
 * 1.1 to 1.6, 2.5): the convert dialog carries the quote's board, style and packing, warns
 * of steps with no machine, raises the order by default, and the job reaches Board to order. A
 * kitted quote asks for its components; a partition becomes a kit of an item per piece.
 * Made-up ZZ data only.
 */

/**
 * A board grade only this test quotes ("ECT" + six random digits, C flute), a mill that sells
 * it, and a price book for it from that mill. Returns the grade key and the book's code.
 */
async function boardOnFile(request: APIRequestContext) {
  const grade = `ECT${100000 + Math.floor(Math.random() * 899999)}`;
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${grade} C`,
    description: "ZZ e2e board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 120 }],
  });
  const book = testCode(10);
  await rpc(request, "upsertPriceBook", {
    code: book,
    name: `ZZ Convert ${book}`,
    supplierCode: mill,
    currency: "CAD",
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: grade,
          label: `ZZ ${grade}`,
          wall: "SW",
          flutes: ["C", "B"],
          liner: "kraft",
          mediums: 1,
          prices: [150],
        },
      ],
      adders: [],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });
  return { grade, book, mill };
}

/** A slotted box quote on that board, 250 to a pallet, with a step on no machine ("to be decided"). */
async function slottedQuote(
  request: APIRequestContext,
  customerCode: string,
  book: string,
  grade: string,
) {
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode,
    title: "ZZ convert to a job",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      L: 16,
      W: 12,
      D: 10,
      flaps: "RSC",
      board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
      machines: { gluing: true, tbd: true },
      freight: { truck: 0, perPallet: 250, orderQty: null },
      columns: { mode: "qty", values: [1000, 2500] },
    },
  });
  return quote;
}

test("a converted slotted quote's job shows on Board to order, with its board, style and pallet on the item", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  await rpc(request, "createDeliveryAddress", {
    customerCode: customer.code,
    name: "ZZ Dock",
    isDefault: true,
  });
  const quote = await slottedQuote(request, customer.code, book, grade);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an item` });

  // What the quote holds comes across; the board is the grade on file that matches it.
  await expect(dialog.getByRole("combobox", { name: "Board" })).toContainText(`${grade} C`);
  await expect(dialog.getByText(/Bought for the job on Board to order/)).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Pallet quantity" })).toHaveValue("250");
  await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toContainText("ZZ Dock");
  await expect(dialog.getByText("credit", { exact: true })).toBeVisible();

  // The "to be decided" step has no machine: the dialog says so and links to the rates.
  const warning = dialog.getByRole("alert");
  await expect(warning).toContainText("to be decided");
  await expect(warning.getByRole("link", { name: "Setup › Quoting rates" })).toHaveAttribute(
    "href",
    "/setup/quoting-rates",
  );

  // Raising the order is the default for someone who may enter orders.
  await expect(dialog.getByRole("checkbox", { name: "Also raise a sales order" })).toBeChecked();
  await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-JOB");
  await dialog.getByRole("button", { name: "Create item and order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const match = /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
  const specNo = match?.[1] ?? "";
  const orderNo = Number(match?.[2]);
  expect(specNo).not.toBe("");

  const order = await rpc<{
    deliveryAddressId: number | null;
    lines: ReadonlyArray<{ worksOrderNo: number | null }>;
  }>(request, "getSalesOrder", { orderNo });
  expect(order.deliveryAddressId).not.toBeNull();
  const woNo = order.lines[0]?.worksOrderNo;
  expect(woNo).toBeTruthy();

  // The spec has the board, style, blank and pallet, and leads back to the quote.
  await banner.getByRole("link", { name: specNo }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  const fact = (label: string) =>
    page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=..");
  await expect(fact("Board")).toContainText(grade);
  await expect(fact("Pallet")).toContainText("250");
  await expect(fact("Closure")).toContainText(/glue/i);
  await expect(page.getByText(/^Blank \d/)).toBeVisible();
  await expect(page.getByRole("link", { name: `From quote ${quote.reference}` })).toBeVisible();

  // The job is on Board to order, to buy from the mill.
  await page.goto("/board-to-order");
  await expect(page.getByRole("heading", { name: "Board to order", level: 1 })).toBeVisible();
  const card = page
    .getByRole("list", { name: "Board to order" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name: `Order board for job ${woNo}` }) });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(grade);

  // Orders by date can be limited to lines placed by converted quotes (PCKe005).
  await page.goto(`/order-lines?customer=${customer.code}&outstanding=false`);
  // The box follows the URL, so it shows ticked once the search has changed, not at the click.
  const converted = page.getByLabel("Converted quotes only");
  await expect(page.getByRole("link", { name: /ZZ-PO-JOB/ })).toBeVisible({ timeout: 20_000 });
  await converted.click();
  await expect(page).toHaveURL(/converted=true/);
  await expect(converted).toBeChecked();
  await expect(page.getByRole("link", { name: /ZZ-PO-JOB/ })).toBeVisible({ timeout: 20_000 });
});

test("estimating converts without an order: the item is marked as waiting for approval", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);

  const page = await pageAs(browser, ["estimating"]);
  try {
    await openQuote(page, quote);
    await page.getByRole("button", { name: "Convert to order" }).click();
    const dialog = page.getByRole("dialog", {
      name: `Convert quote ${quote.reference} to an item`,
    });
    await expect(dialog.getByRole("checkbox", { name: "Also raise a sales order" })).toHaveCount(0);
    await expect(dialog).toContainText("The item starts pending");
    await dialog.getByRole("button", { name: "Create item", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+\./);
    await expect(banner).toContainText("The item is waiting for approval");
    await banner.getByRole("link", { name: "item page" }).click();
    await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
    await expect(page.getByText("Pending").first()).toBeVisible();
  } finally {
    await page.context().close();
  }
});

test("a kitted quote converts to a kit of the components the dialog names (1.4)", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const customer = await newCustomer(request);
  // An approved item that goes into the kit, two to a kit.
  const { specNo: componentNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer.code,
    description: "ZZ kit insert",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: componentNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 400, priceEach: 0.6 }],
  });
  await rpc(request, "setSpecStatus", { specNo: componentNo, status: "approved" });
  const quote = await newQuote(request, {
    quoteType: "kitting",
    customerCode: customer.code,
    title: "ZZ kit to convert",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { desc: "ZZ box with two inserts", columns: { mode: "qty", values: [500, 1000] } },
  });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an item` });
  const components = dialog.getByRole("group", { name: "Kit components" });
  await expect(components).toBeVisible();
  // The order waits for the components.
  await expect(dialog.getByRole("button", { name: "Create item and order" })).toBeDisabled();
  await components.getByRole("textbox", { name: "Component 1 item" }).fill(componentNo);
  await components.getByRole("spinbutton", { name: "Component 1 per kit" }).fill("2");
  await dialog.getByRole("button", { name: "Create item and order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const match = /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
  const specNo = match?.[1] ?? "";
  const orderNo = Number(match?.[2]);

  // The order's line is the kit's job, with a job to make the insert for 2 a kit.
  const kits = await rpc<
    ReadonlyArray<{
      quantity: number;
      components: ReadonlyArray<{ specNo: string | null; requiredQty: number }>;
    }>
  >(request, "listOrderKits", { orderNo });
  expect(kits).toHaveLength(1);
  expect(kits[0]?.components.map((c) => [c.specNo, c.requiredQty])).toEqual([
    [componentNo, (kits[0]?.quantity ?? 0) * 2],
  ]);

  // The kit's item lists the component.
  await banner.getByRole("link", { name: specNo }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page.getByRole("table", { name: "Components" })).toContainText(componentNo);
});

test("a partition converts to a kit of its long and short pieces, each on Board to order (1.5)", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ partition to convert",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      cellType: "12 cell - 3 x 4",
      material: "board",
      board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
    },
  });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an item` });
  const pieces = dialog.getByTestId("convert-pieces");
  await expect(pieces).toContainText("Made of 2 pieces");
  // Each piece gets the board on file that matches the quote's.
  await expect(pieces.getByRole("combobox", { name: /^Long pieces/ })).toContainText(`${grade} C`);
  await expect(pieces.getByRole("combobox", { name: /^Short pieces/ })).toContainText(`${grade} C`);
  await dialog.getByRole("button", { name: "Create item and order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const orderNo = Number(/with order (\d+)/.exec((await banner.textContent()) ?? "")?.[1]);

  // Each piece is made on its own job, and Board to order buys each one's board.
  const kits = await rpc<
    ReadonlyArray<{ components: ReadonlyArray<{ jobs: ReadonlyArray<{ woNo: number }> }> }>
  >(request, "listOrderKits", { orderNo });
  const jobs = kits[0]?.components.map((c) => c.jobs[0]?.woNo) ?? [];
  expect(jobs).toHaveLength(2);
  await page.goto("/board-to-order");
  await expect(page.getByRole("heading", { name: "Board to order", level: 1 })).toBeVisible();
  for (const woNo of jobs) {
    const card = page
      .getByRole("list", { name: "Board to order" })
      .getByRole("listitem")
      .filter({ has: page.getByRole("checkbox", { name: `Order board for job ${woNo}` }) });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText(grade);
  }
});
