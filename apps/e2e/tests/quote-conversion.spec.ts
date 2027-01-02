import { type APIRequestContext, expect, type Locator, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { loseFirstAnswer } from "./lost-answer.ts";
import { downloadPdf } from "./pdf-text.ts";
import { createTestMachine } from "./print-helpers.ts";
import {
  boardOnFile,
  newCustomer,
  newQuote,
  openQuote,
  pricePanel,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Converting a quote into a job that can be bought for and made (docs/quote-to-invoice-gaps.md
 * 1.1 to 1.6, 2.5): the convert dialog carries the quote's board, style and packing, asks for
 * the machine of a step with none, says what stops it beside its button, raises the order by default, and the job reaches Board to order. A
 * kitted quote asks for its components; a partition is one item, its pieces underneath (card 121).
 * Made-up ZZ data only.
 */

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

test("a quote converted again after a lost connection is one order", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);
  const calls = await loseFirstAnswer(page, "convertQuote");

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const create = dialog.getByRole("button", { name: "Create order" });
  await create.click({ timeout: 15_000 });
  // It may have gone through (here it did), so nobody is told that it wasn't converted.
  await expect(dialog.getByRole("alert")).toContainText(/may have gone through/, {
    timeout: 15_000,
  });
  await expect(dialog.getByText(/was not converted/)).toHaveCount(0);
  await create.click();
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/)).toBeVisible();
  expect(calls()).toBe(2);
  const orders = await rpc<ReadonlyArray<unknown>>(request, "listSalesOrders", {
    customerCode: customer.code,
  });
  expect(orders).toHaveLength(1);
});

test("Tab from the quantity goes to the PO, past the quoted quantities, and keeps both", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const quantity = dialog.getByRole("textbox", { name: "Quantity", exact: true });
  const po = dialog.getByRole("textbox", { name: "Customer PO / reference" });
  await expect(quantity).toHaveValue("1000", { timeout: 15_000 });

  // By hand, without looking up: a stop on "1,000 @ …" lost the PO's letters, and its space pressed it.
  await quantity.selectText();
  await page.keyboard.type("2500", { delay: 120 });
  await page.keyboard.press("Tab");
  await page.keyboard.type("ZZ PO 88", { delay: 120 });
  await expect(po).toHaveValue("ZZ PO 88");
  await expect(quantity).toHaveValue("2500");

  // The mouse still fills it in, and typing a quoted quantity shows it as picked.
  await expect(dialog.getByRole("button", { name: /^2,500 @/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog.getByRole("button", { name: /^1,000 @/ }).click();
  await expect(quantity).toHaveValue("1000");
  await expect(po).toHaveValue("ZZ PO 88");
});

test("a converted slotted quote's job shows on Board to order, with its board, style and pallet on the item", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const machine = await createTestMachine(request, { description: "ZZ hand bench" });
  await rpc(request, "createDeliveryAddress", {
    customerCode: customer.code,
    name: "ZZ Dock",
    isDefault: true,
  });
  const quote = await slottedQuote(request, customer.code, book, grade);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });

  // What the quote holds comes across, on one line that opens to be changed; the board is the
  // grade on file that matches it.
  await expect(dialog.getByText(/^From the quote:.* 250 a pallet/)).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Board" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Board" })).toContainText(`${grade} C`);
  await expect(dialog.getByText(/Bought for the job on Board to order/)).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Pallet quantity" })).toHaveValue("250");
  await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toContainText("ZZ Dock");
  await expect(dialog.getByText("credit", { exact: true })).toBeVisible();

  // The style is the quote's, in its board's flute, without picking it again.
  await expect(dialog.getByRole("combobox", { name: "Style" })).toContainText(/201 · C ·/);
  // The "to be decided" step has no machine: the dialog asks for one, and goes on without it.
  await expect(
    dialog
      .getByRole("group", { name: "Machines to pick" })
      .getByRole("combobox", { name: /to be decided/ }),
  ).toBeVisible();

  // Raising the order is the default for someone who may enter orders.
  await expect(dialog.getByRole("checkbox", { name: "Also raise a sales order" })).toBeChecked();
  await dialog.getByRole("textbox", { name: "Customer PO / reference" }).fill("ZZ-PO-JOB");

  // A quantity nobody quoted: the button is off, and what stops it is said beside it.
  const create = dialog.getByRole("button", { name: "Create order" });
  const quantity = dialog.getByRole("textbox", { name: "Quantity", exact: true });
  await quantity.fill("500");
  await expect(create).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("The quote has no price for 500");
  await quantity.fill("1000");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await create.click();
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

  // The step left without a machine goes on the route from here, once someone picks one.
  const missing = page.getByRole("region", { name: "Steps not on the route" });
  await missing.getByRole("combobox", { name: /to be decided/ }).selectOption(machine);
  await missing.getByRole("button", { name: "Add to the route" }).click();
  await expect(
    page.getByText(new RegExp(`^Steps added to item .* and job ${woNo}$`)),
  ).toBeVisible();
  await expect(missing.getByText(/to be decided/)).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: machine }).first()).toBeVisible();

  // The job is on Board to order, to buy from the mill.
  // Wide enough for the grade, which a laptop may leave out to fit.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order");
  await expect(page.getByRole("heading", { name: "Board to order", level: 1 })).toBeVisible();
  const card = page.getByTestId(`proposal-${woNo}`);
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

test("outside work on a quote is the job's first step, ordered at the quote's price with its board there in time", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const printer = { code: testCode(10), name: `ZZ Printer ${testCode(6)}` };
  await rpc(request, "createSupplier", printer);
  const quote = await slottedQuote(request, customer.code, book, grade);
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      priceExtras: [
        {
          kind: "outside",
          label: "ZZ litho print",
          cost: 0.36,
          per: "piece",
          markup: true,
          supplier: printer.name,
          currency: "CAD",
          shipping: 150,
        },
      ],
    },
  });

  // The quote says which step it becomes.
  await openQuote(page, quote);
  await expect(page.getByRole("combobox", { name: "ZZ litho print step" })).toHaveValue("PRINT");
  const converted = await rpc<{ salesOrderNo: number }>(request, "convertQuote", {
    quoteNo: quote.quoteNo,
    order: { breakSeq: 1, requiredDate: businessDaysFromToday(40) },
  });
  const order = await rpc<{ lines: ReadonlyArray<{ worksOrderNo: number | null }> }>(
    request,
    "getSalesOrder",
    { orderNo: converted.salesOrderNo },
  );
  const woNo = order.lines[0]?.worksOrderNo;

  await page.goto(`/production/${woNo}`);
  const outwork = page.locator("section").filter({ hasText: "Work suppliers do for this job" });
  const step = outwork.getByRole("row").filter({ hasText: "Step 10 · Printing" });
  await expect(step).toContainText(`Quoted: ${printer.name}`, { timeout: 30_000 });

  // Its purchase order starts with everything the quote said.
  await step.getByRole("button", { name: "Raise PO" }).click();
  const raise = page.getByRole("dialog");
  await expect(raise.getByRole("note")).toContainText("Filled in from the quote: ZZ litho print");
  await expect(raise.getByRole("combobox", { name: "Supplier" })).toContainText(printer.name);
  await expect(raise.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
  await expect(raise.getByRole("spinbutton", { name: "Price" })).toHaveValue("0.36");
  await expect(raise.getByRole("spinbutton", { name: "Shipping" })).toHaveValue("150");
  const backOn = businessDaysFromToday(15);
  await raise.getByLabel("Due back").fill(backOn);
  await raise.getByRole("button", { name: "Raise purchase order" }).click();
  await expect(raise).toBeHidden();
  await expect(step).toContainText("On order");
  const listed = await rpc<ReadonlyArray<{ poNo: number | null }>>(request, "listOutwork", {
    woNo,
  });
  const po = await rpc<{
    lines: ReadonlyArray<{ quantity: number; price: number }>;
    charges: ReadonlyArray<{ value: number }>;
  }>(request, "getPurchaseOrder", { poNo: listed.find((o) => o.poNo !== null)?.poNo });
  expect(po.lines[0]).toMatchObject({ quantity: 1000, price: 0.36 });
  expect(po.charges).toMatchObject([{ value: 150 }]);

  // Its board is asked for before the printer is due to have it back, not before our own steps.
  const proposals = await rpc<ReadonlyArray<{ worksOrderNo: number; requiredBy: string }>>(
    request,
    "listJobBoardProposals",
    {},
  );
  const requiredBy = proposals.find((p) => p.worksOrderNo === woNo)?.requiredBy ?? "";
  expect(requiredBy).not.toBe("");
  expect(requiredBy < backOn).toBe(true);
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order");
  await expect(page.getByTestId(`proposal-${woNo}`)).toContainText(shownDate(requiredBy), {
    timeout: 30_000,
  });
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
    await page.getByRole("button", { name: "Convert to item" }).click();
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
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const components = dialog.getByRole("group", { name: "Kit components" });
  await expect(components).toBeVisible();
  // The order waits for the components.
  await expect(dialog.getByRole("button", { name: "Create order" })).toBeDisabled();
  // Found by its description, for whoever doesn't know its number.
  const item = components.getByRole("textbox", { name: "Component 1 item" });
  await item.fill("ZZ kit insert");
  await components
    .getByRole("list", { name: "Component 1 item matches" })
    .getByRole("button", { name: componentNo })
    .click();
  await expect(item).toHaveValue(componentNo);
  await components.getByRole("spinbutton", { name: "Component 1 per kit" }).fill("2");
  await dialog.getByRole("button", { name: "Create order" }).click();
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
  await expect(page.getByRole("group", { name: "Components", exact: true })).toContainText(
    componentNo,
  );
});

test("a partition cut separately converts to one item, its pieces underneath (card 121)", async ({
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
  const stored = (await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  })) as { inputs: { sheet: Record<string, unknown>; cutting: Record<string, unknown> } };
  // Trello card 121's example: 12 × 10 × 10, 12 cell, die cut separately on custom sheets, the
  // long pieces 6 out and the short pieces 8 out.
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...stored.inputs,
      cellType: "12 cell - 3 x 4",
      L: 12,
      W: 10,
      H: 10,
      material: "board",
      board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
      sheet: { ...stored.inputs.sheet, mode: "custom" },
      cutting: {
        ...stored.inputs.cutting,
        method: "diecut",
        together: false,
        dies: { long: { out: 6, w: 0, l: 0 }, short: { out: 8, w: 0, l: 0 } },
      },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await openQuote(page, quote);
  // Die cut separately: a die for each piece, each charged once.
  await expect(
    page.getByRole("group", { name: "Pieces", exact: true }).getByRole("button", {
      name: "Pieces separately",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("textbox", { name: "Long pieces: number out on the die" }),
  ).toHaveValue("6");
  await expect(page.getByRole("textbox", { name: "New die, short pieces" })).toBeVisible();

  // One item, not a kit: the dialog asks for no pieces.
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await expect(dialog.getByTestId("convert-pieces")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const specNo = /item ([A-Z]{2,5}\d+)/.exec((await banner.textContent()) ?? "")?.[1] ?? "";
  await banner.getByRole("link", { name: specNo }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));

  // The item page lists the pieces and each piece's sheet: the long pieces on 25 × 31 (a die 6
  // out and 0.5" round it), the short pieces on 21 × 41.
  const pieces = page.getByTestId("partition-pieces");
  await expect(pieces.getByRole("row", { name: /^Long pieces 2 / })).toBeVisible();
  await expect(pieces.getByRole("row", { name: /^Short pieces 3 / })).toBeVisible();
  await expect(pieces).toContainText("25 × 31″");
  await expect(pieces).toContainText("21 × 41″");
});

test("a new die that has its number is billed, on the item, and on Tooling to order", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "diecut",
    customerCode: customer.code,
    title: "ZZ new die with a number",
  });
  const { inputs } = await rpc<{ inputs: object }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      L: 10,
      W: 8,
      D: 3,
      board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await openQuote(page, quote);
  const number = testCode();
  await page.getByRole("combobox", { name: "Die number", exact: true }).fill(number);
  await page.getByRole("textbox", { name: "New die (one-time)" }).fill("350");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();
  const saved = await rpc<{ results: { oneTime: unknown } }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  expect(saved.results.oneTime).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: "die", amount: 350 })]),
  );

  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Die number" })).toHaveValue(number);
  await expect(dialog.getByRole("checkbox", { name: "New die", exact: true })).toBeChecked();
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);
  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const specNo = /item ([A-Z]{2,5}\d+)/.exec((await banner.textContent()) ?? "")?.[1] ?? "";

  await page.goto("/tooling/to-order");
  await expect(page.getByRole("row").filter({ hasText: specNo })).toContainText(
    `New cutting die ${number}`,
    { timeout: 30_000 },
  );
});

const increasesToUndo: Array<number> = [];
test.afterAll(async ({ request }) => {
  for (const id of increasesToUndo) {
    await rpc(request, "undoPriceIncrease", { id }).catch(() => undefined);
  }
});

interface Priced {
  readonly quoteDate: string;
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
}

test("an old quote converts with the increase since, to its own Ship to, at the break chosen", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const customer = await newCustomer(request);
  await rpc(request, "createDeliveryAddress", {
    customerCode: customer.code,
    name: "ZZ Main dock",
    isDefault: true,
  });
  const other = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: customer.code,
    name: "ZZ Second dock",
  });
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ old quote",
  });
  const { inputs } = await rpc<{ inputs: object }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    quoteDate: businessDaysFromToday(-60),
    validDays: 30,
    inputs: { ...inputs, columns: { mode: "qty", values: [1000, 5000] } },
    copy: { shipToAddressId: other.id },
  });
  const sent = await rpc<Priced>(request, "sendQuote", {
    quoteNo: quote.quoteNo,
    recipients: ["zz.buyer@example.com"],
  });
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ convert increase ${customer.code}`,
    effectiveDate: businessToday(),
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  increasesToUndo.push(increase.id);
  await rpc(request, "applyPriceIncrease", { id: increase.id });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  // It says the quote is out of date, and what the prices are missing.
  await expect(
    dialog.getByRole("note", { name: `Quote ${quote.reference} has expired` }),
  ).toContainText("a new version takes today's date");
  await dialog.getByRole("checkbox", { name: "Convert with the increase (+10%)" }).click();
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toContainText(
    "ZZ Second dock",
  );

  // 2,000 was never quoted: the 1,000 price is offered, as order entry offers it.
  await dialog.getByRole("textbox", { name: "Quantity", exact: true }).fill("2000");
  await expect(
    dialog.getByRole("alert").filter({ hasText: "The quote has no price for 2,000" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /^Use quoted break of 1,000/ }).click();
  await expect(dialog.getByText(/the 1,000 break's price/)).toBeVisible();
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);

  const won = await rpc<{ salesOrderNo: number }>(request, "getQuote", { quoteNo: quote.quoteNo });
  const order = await rpc<{
    deliveryAddressId: number | null;
    lines: ReadonlyArray<{ quantity: number; price: number }>;
  }>(request, "getSalesOrder", { orderNo: won.salesOrderNo });
  const quoted = sent.breaks.find((b) => b.quantity === 1000)!.unitPrice;
  expect(order.lines.map((l) => [l.quantity, l.price])).toEqual([
    [2000, Math.round((quoted * 1.1 + Number.EPSILON) * 1000) / 1000],
  ]);
  expect(order.deliveryAddressId).toBe(other.id);
});

test("says when it opens what a quote is missing, asks where it ships, and bills its truck freight", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  for (const name of ["ZZ North dock", "ZZ South dock"]) {
    await rpc(request, "createDeliveryAddress", {
      customerCode: customer.code,
      name,
      isDefault: false,
    });
  }
  const quote = await slottedQuote(request, customer.code, book, grade);
  const { inputs } = await rpc<{ inputs: { board: object } }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  // A grade no book sells, so its material has no price.
  const unlisted = {
    ...inputs,
    board: { ...inputs.board, grade: testCode(8), supplier: "auto" },
    freight: { truck: 400, perPallet: 250, orderQty: null },
    machines: { gluing: true },
  };
  await rpc(request, "saveQuote", { quoteNo: quote.quoteNo, inputs: unlisted });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const missing = dialog.getByRole("note", { name: "What the quote is missing" });
  await expect(missing).toContainText("The material has no price");
  await expect(dialog.getByRole("button", { name: "Create order" })).toBeDisabled();
  await missing.getByRole("link", { name: "Put it right on the quote" }).click();
  await expect(dialog).toHaveCount(0);

  // Prices somebody typed can go ahead, once it is ticked.
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    priceOverrides: { "1000": 1.25, "2500": 1.1 },
  });
  await openQuote(page, quote);
  // The freight is said beside the prices it is not in, before it is ever billed.
  await expect(pricePanel(page)).toContainText("$400.00 an order, not in the prices above");
  await page.getByRole("button", { name: "Convert to order" }).click();
  await dialog.getByRole("checkbox", { name: "Convert at the typed prices" }).click();
  await dialog.getByRole("combobox", { name: "Board" }).click();
  await page.getByPlaceholder("Search grade, supplier or part…").fill(grade);
  await page.getByRole("option", { name: new RegExp(`${grade} C`) }).click();
  await expect(dialog.getByRole("alert")).toContainText("Pick where the order ships.");
  await dialog.getByRole("combobox", { name: "Delivery address" }).click();
  await page.getByRole("option", { name: /ZZ South dock/ }).click();
  // Part of the quote, so it is billed unless somebody says not to.
  await expect(
    dialog.getByRole("checkbox", { name: /^Charge the quote's truck freight/ }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);

  const { salesOrderNo } = await rpc<{ salesOrderNo: number }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await page.goto(`/orders/${salesOrderNo}`);
  await expect(page.getByText(/ZZ South dock/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^Freight for /).first()).toBeVisible();

  // And the customer's copy says it.
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toMatch(/Freight, not in the prices: \$400\.00 at 1,000/);
});

test("converting says when the board is another supplier's than the one priced, and lets one be picked", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const priced = testCode(10);
  await rpc(request, "createSupplier", { code: priced, name: `ZZ Mill ${priced}` });
  // The only board on the list comes from a mill that is not the one whose prices were used.
  const { grade, book, mill, materialId, supplierMaterialId } = await boardOnFile(request, priced);
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);

  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const warning = dialog.getByRole("note", { name: "Not the board priced" });
  const picker = dialog.getByRole("combobox", { name: "Board" });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  // Said without opening "Change", with the list beside it.
  await expect(warning).toContainText(
    `priced on ZZ Mill ${priced}, and this buys from ZZ Mill ${mill}`,
  );
  await expect(picker).toContainText(`ZZ Mill ${mill}`);

  // Once the mill that was priced sells it too, the item takes that one, and the line says so.
  await rpc(request, "upsertSupplierMaterial", {
    materialId,
    supplierCode: priced,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 120 }],
  });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  await expect(dialog.getByTestId("convert-board")).toHaveText(
    `Board: bought from ZZ Mill ${priced}; the quote was priced on ZZ Mill ${priced}.`,
  );
  await expect(warning).toHaveCount(0);

  // The other can still be picked, and is what the item is set up with.
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await picker.click();
  await page.getByPlaceholder("Search grade, supplier or part…").fill(mill);
  await page.getByRole("option", { name: new RegExp(`ZZ Mill ${mill}`) }).click();
  await expect(warning).toContainText(`this buys from ZZ Mill ${mill}`);
  await dialog.getByRole("checkbox", { name: "Also raise a sales order" }).uncheck();
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(dialog).toHaveCount(0);
  const { specNo } = await rpc<{ specNo: string }>(request, "getQuote", { quoteNo: quote.quoteNo });
  const spec = await rpc<{ supplierMaterialId: number }>(request, "getSpec", { specNo });
  expect(spec.supplierMaterialId).toBe(supplierMaterialId);
});

test("the board typed and taken with Enter is the order's, not the quote's own with the same letters in it", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  // The quote's board is "… C · ZZ Mill … Board": the grade typed below, "… B", is scattered in it.
  const { grade, book } = await boardOnFile(request, undefined, " Board");
  const other = testCode(10);
  await rpc(request, "createSupplier", { code: other, name: `ZZ Other ${other}` });
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${grade} B`,
    description: "ZZ e2e board",
  });
  const wanted = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: other,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 120 }],
  });
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  const picker = dialog.getByRole("combobox", { name: "Board" });
  await expect(picker).toContainText(`${grade} C`);

  // Nothing typed: the quote's own board is highlighted, under its heading.
  await picker.click();
  const highlighted = page.locator('[data-slot="command-item"][data-selected="true"]');
  await expect(page.getByText("Matches the quote", { exact: true })).toBeVisible();
  await expect(highlighted).toContainText(`${grade} C`);
  await page.keyboard.press("Escape");

  // Typed on the closed list, as by hand.
  await picker.focus();
  await page.keyboard.type(`${grade} B`, { delay: 60 });
  await expect(page.getByPlaceholder("Search grade, supplier or part…")).toHaveValue(`${grade} B`);
  await expect(highlighted).toHaveText(`${grade} B · ZZ Other ${other}`);
  await page.keyboard.press("Enter");
  await expect(picker).toContainText(`${grade} B · ZZ Other ${other}`);

  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/)).toBeVisible();
  const { specNo } = await rpc<{ specNo: string }>(request, "getQuote", { quoteNo: quote.quoteNo });
  const spec = await rpc<{ supplierMaterialId: number }>(request, "getSpec", { specNo });
  expect(spec.supplierMaterialId).toBe(wanted.id);
});

test("the convert dialog keeps its width when it asks for the board, however long the mill's name", async ({
  page,
  request,
}) => {
  const priced = testCode(10);
  const long = " Corrugated Board and Packaging Products of the Western Division";
  await rpc(request, "createSupplier", { code: priced, name: `ZZ Mill ${priced}${long}` });
  const { grade, book, mill } = await boardOnFile(request, priced, long);
  const customer = await newCustomer(request);
  const quote = await slottedQuote(request, customer.code, book, grade);

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  const picker = dialog.getByRole("combobox", { name: "Board" });
  await expect(picker).toContainText(mill);
  await expect(dialog.getByRole("note", { name: "Not the board priced" })).toContainText(mill);
  const box = async (at: Locator) => (await at.boundingBox())!;
  for (const width of [1280, 1366, 1440, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(async () => {
      // Nothing is wider than the dialog, and the order's details start where the board does: not
      // in a column of their own beside it.
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const board = await box(picker);
      const quantity = await box(dialog.getByLabel("Quantity", { exact: true }));
      const po = await box(dialog.getByLabel("Customer PO / reference"));
      expect(Math.abs(quantity.x - board.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(po.x + po.width - (board.x + board.width))).toBeLessThanOrEqual(1);
    }, `at ${width} wide`).toPass({ timeout: 10_000 });
  }
});

test("a sheet quote converts to an item of the sheet's own size", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "sheeter",
    customerCode: customer.code,
    title: "ZZ chipboard sheet",
  });
  const { inputs } = await rpc<{ inputs: object }>(request, "getQuote", { quoteNo: quote.quoteNo });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, sheetW: 38, sheetL: 46.5, costPerTon: 1000, weightPerMSF: 110 },
  });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Also raise a sales order" }).uncheck();
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+\./);
  await banner.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  await expect(page.getByText(/^Blank 46\.5″ × 38″/)).toBeVisible({ timeout: 15_000 });
});

test("an expired draft is dated today before it is sent", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ expired draft",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    quoteDate: businessDaysFromToday(-60),
    validDays: 30,
  });

  // The customer's copy warns that it prints the old date.
  const notice = page.getByRole("note", { name: `Quote ${quote.reference} has expired` });
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  await expect(notice).toBeVisible({ timeout: 30_000 });

  await openQuote(page, quote);
  await page.getByRole("button", { name: /^Send \d+ prices?$/ }).click();
  const dialog = page.getByRole("dialog", { name: `Send quote ${quote.reference}` });
  await dialog.getByRole("button", { name: "Re-date to today" }).click();
  await expect(notice).toHaveCount(0);
  await expect(dialog).toBeVisible();
  const dated = await rpc<Priced>(request, "getQuote", { quoteNo: quote.quoteNo });
  expect(dated.quoteDate).toBe(businessToday());
});

test("a custom quote's print, pallet and tooling go on its item, and its job to Board decisions", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const palletType = testCode(8);
  await rpc(request, "upsertReferenceCode", {
    kind: "pallet_type",
    code: palletType,
    description: `ZZ pallet ${palletType}`,
    attributes: {},
  });
  const quote = await newQuote(request, {
    quoteType: "custom",
    customerCode: customer.code,
    title: "ZZ printed insert",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      style: "Pad",
      blank: { w: 20, l: 30 },
      board: [
        {
          desc: "ZZ sheet",
          board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
          sheetW: 22,
          sheetL: 32,
          outs: 1,
          piecesPerUnit: 1,
          costPerSheet: null,
          msfOverride: null,
        },
      ],
      ops: [],
      tooling: [{ desc: "Printing plates", cost: 120, billing: "separate" }],
      columns: { mode: "qty", values: [1000] },
    },
  });

  // The print is typed on the quote.
  await openQuote(page, quote);
  await page.getByRole("combobox", { name: "Printed" }).selectOption({ label: "2 colours" });
  await page.getByRole("textbox", { name: "Colour 1" }).fill("Black");
  await page.getByRole("textbox", { name: "Colour 2" }).fill("ZZ Blue");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  // Charged for, so it is on its way to Tooling to order though nobody ticked it.
  await expect(dialog.getByRole("checkbox", { name: "New print plates" })).toBeChecked();
  await dialog.getByRole("combobox", { name: "Pallet type" }).click();
  await page.getByRole("option", { name: `ZZ pallet ${palletType}` }).click();
  await dialog.getByRole("checkbox", { name: /^Send for a board decision/ }).check();
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);

  const banner = page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/);
  await expect(banner).toBeVisible();
  const match = /item ([A-Z]{2,5}\d+) with order (\d+)/.exec((await banner.textContent()) ?? "");
  const order = await rpc<{ lines: ReadonlyArray<{ worksOrderNo: number | null }> }>(
    request,
    "getSalesOrder",
    { orderNo: Number(match?.[2]) },
  );

  // The item keeps the quote's costing, to recost.
  await page.goto(`/specs/${match?.[1]}`);
  await expect(page.getByText(/^Costed as custom/)).toBeVisible();
  await expect(page.getByText(/ZZ Blue/).first()).toBeVisible();

  await page.goto(`/production/${order.lines[0]?.worksOrderNo}`);
  await expect(page.getByText("Waiting for a decision").first()).toBeVisible({ timeout: 30_000 });
});
