import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { createTestMachine } from "./print-helpers.ts";
import { newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Order entry on screen (go-live questionnaire S1, Q2, Q6 and S6, 2026-12-14): one order with
 * many lines, priced from breaks then bands, minimum order values and deliver-to prices.
 */
test.use({ storageState: STAFF_STATE });

interface SavedOrder {
  readonly deliveryAddressId: number | null;
  readonly customerPo: string;
  readonly orderDate: string;
  readonly charges: ReadonlyArray<{ readonly description: string; readonly value: number }>;
  readonly lines: ReadonlyArray<{
    readonly lineNo: number;
    readonly partId: number;
    readonly quantity: number;
    readonly price: number;
    readonly priceSource: string;
    readonly dueOn: string;
    readonly worksOrderNo: number | null;
    readonly belowMinOrderValue: number | null;
    readonly exactQty: boolean;
    readonly disposablePallets: boolean;
    readonly vOnFlats: boolean;
  }>;
}

async function newAccount(request: APIRequestContext, accountType = "customer") {
  const code = testCode();
  const name = `ZZ Entry ${code}`;
  // A tax code, so a prospect converts without being asked for one.
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name, accountType, taxCode: taxCode.code });
  return { code, name };
}

/** An approved spec quoted at 500 for 2.00 and 1,000 for 1.50 each. */
async function approvedSpec(
  request: APIRequestContext,
  customerCode: string,
  description: string,
  minOrderValue: number | null = null,
  priceUnitCode = "EAC",
) {
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description,
    priceUnitCode,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [
      { quantity: 500, totalCostPer1000: 1300, priceEach: 2, minOrderValue },
      { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  return specNo;
}

const line = (page: Page, n: number) =>
  page.getByRole("region", { name: `Line ${n}`, exact: true });

/** Picks a spec on the empty line, which "Add line" puts the cursor on. */
async function addLine(page: Page, search: string) {
  // The customer list hands focus back as it closes, which would close this one if it were open.
  await expect(page.getByPlaceholder("Search customer name or code…")).toBeHidden();
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByPlaceholder("Item, part number, their reference or description…").fill(search);
  await page.getByRole("option").filter({ hasText: search }).first().click();
}

async function fillLine(page: Page, n: number, quantity: number, dueOn: string) {
  await line(page, n).getByLabel("Quantity", { exact: true }).fill(String(quantity));
  await line(page, n).getByLabel("Due date", { exact: true }).fill(dueOn);
}

/** Saves and returns the order as the server has it. */
async function enterOrder(page: Page, request: APIRequestContext) {
  await page.getByRole("button", { name: "Enter order" }).click();
  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);
  return { orderNo, order: await rpc<SavedOrder>(request, "getSalesOrder", { orderNo }) };
}

test("enters a two-line order with different due dates from the order book", async ({
  page,
  request,
}) => {
  const { code, name } = await newAccount(request);
  await approvedSpec(request, code, "ZZ outer carton");
  await approvedSpec(request, code, "ZZ inner carton");
  const [first, second] = [businessDaysFromToday(10), businessDaysFromToday(25)];

  await page.goto("/orders");
  await page.getByRole("link", { name: "New order" }).click();
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name }).click();
  await expect(page.getByTestId("account-facts")).toContainText("Clear");
  await expect(page.getByTestId("account-facts")).toContainText("No credit limit set");

  await page.getByLabel("Customer PO").fill("ZZPO-100");
  await addLine(page, "ZZ outer carton");
  await fillLine(page, 1, 1000, first);
  // A first order takes the quoted break.
  await expect(line(page, 1)).toContainText("Quoted break of 1,000");
  await expect(line(page, 1).getByLabel("Price each")).toHaveValue("1.5");
  await expect(line(page, 1)).toContainText("$1,500.00");

  // What the floor and the customer have to know of the line, and their PO as they sent it.
  await line(page, 1)
    .getByRole("button", { name: /price choices/ })
    .click();
  await line(page, 1).getByLabel("Exact quantity").check();
  await line(page, 1).getByLabel("Disposable pallets").check();
  await page.getByLabel("Customer's PO file").setInputFiles({
    name: "zz-po-100.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await expect(page.getByText("zz-po-100.pdf")).toBeVisible();

  await addLine(page, "ZZ inner carton");
  // Not a quoted quantity: it takes the price of the break below, and says so.
  await fillLine(page, 2, 600, second);
  await expect(line(page, 2).getByLabel("Price each")).toHaveValue("2");
  await expect(line(page, 2).getByRole("note", { name: "Price note" })).toHaveText(
    "The price for 500, the break below",
  );
  await expect(line(page, 2)).toContainText("$1,200.00");
  await expect(page.getByText("$2,700.00").first()).toBeVisible();

  // Enter order stays on top of whatever scrolls under it, the Charges heading included.
  const covered = await page.getByRole("button", { name: "Enter order" }).evaluate(async (el) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const under: string[] = [];
    for (let y = 0; y <= document.documentElement.scrollHeight; y += 20) {
      window.scrollTo({ top: y, behavior: "instant" });
      await frame();
      const box = el.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) continue;
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (top !== null && !el.contains(top)) under.push(top.textContent?.slice(0, 40) ?? "");
    }
    return under;
  });
  expect(covered).toEqual([]);

  const { orderNo, order } = await enterOrder(page, request);
  expect(order.customerPo).toBe("ZZPO-100");
  expect(order.lines.map((l) => [l.quantity, l.price, l.priceSource, l.dueOn])).toEqual([
    [1000, 1.5, "break", first],
    [600, 2, "break", second],
  ]);
  expect(order.lines.map((l) => [l.exactQty, l.disposablePallets, l.vOnFlats])).toEqual([
    [true, true, false],
    [false, false, false],
  ]);
  await expect(page.getByText("zz-po-100.pdf").first()).toBeVisible();
  const jobs = order.lines.map((l) => l.worksOrderNo);

  // Every line leads to its job, and their sheets print in one run.
  await expect(page.getByRole("link", { name: String(jobs[0]), exact: true })).toHaveAttribute(
    "href",
    `/production/${jobs[0]}`,
  );
  await expect(page.getByRole("link", { name: "Print 2 job sheets" })).toHaveAttribute(
    "href",
    new RegExp(`/production/print\\?wos=.*${jobs[0]}.*${jobs[1]}`),
  );

  // Planned to finish after its line is due, a job says so here, before the order is left.
  const machineCode = await createTestMachine(request, { description: "ZZ entry press" });
  const { id: operationId } = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo: jobs[0],
    seq: 10,
    machineCode,
  });
  await rpc(request, "planOperation", { operationId, plannedOn: businessDaysFromToday(40) });
  await expect(page.getByTestId("planned-after-due")).toContainText(
    `but job ${jobs[0]} is planned to finish on ZZ entry press`,
    { timeout: 30_000 },
  );

  await page.getByRole("link", { name: "Order acknowledgement" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}/acknowledgement$`));
  const ack = (await downloadPdf(page)).text;
  expect(ack).toContain("ZZPO-100");
  expect(ack).toContain("Line 1 is for the exact quantity: we ship no more than ordered.");
  // Once it has gone out, the order is one press away.
  await expect(page.getByRole("link", { name: "Back to order" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark sent" }).click();
  await page.getByRole("link", { name: "Back to order" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(page.getByRole("status", { name: "Next step" })).toContainText(
    "2 jobs can't start until their sheets are printed.",
  );
});

test("fills the price below the first break and says so, until one is typed", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  await approvedSpec(request, code, "ZZ short run carton");
  const unpriced = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ unpriced carton",
    priceUnitCode: "EAC",
  });
  // A price nobody filled in counts as none.
  await rpc(request, "setSpecQtyBreaks", {
    specNo: unpriced.specNo,
    breaks: [{ quantity: 500, priceEach: 0 }],
  });
  await rpc(request, "setSpecStatus", { specNo: unpriced.specNo, status: "approved" });

  // A new order starts with an empty line, ready to type in any order.
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toContainText("Clear");
  const blank = page.getByRole("region", { name: "New line" });
  await blank.getByLabel("Quantity", { exact: true }).fill("132");
  const item = blank.getByPlaceholder("Item, part number, their reference or description…");
  await item.click();
  await item.fill("ZZ short run");
  await page.getByRole("option").filter({ hasText: "ZZ short run carton" }).click();
  await expect(blank).toHaveCount(0);

  const price = line(page, 1).getByLabel("Price each");
  const note = line(page, 1).getByRole("note", { name: "Price note" });
  await expect(price).toHaveValue("2");
  await expect(note).toHaveText("Below the first break of 500: check the price");
  // The price follows the quantity until someone types their own.
  const quantity = line(page, 1).getByLabel("Quantity", { exact: true });
  await quantity.fill("1000");
  await expect(price).toHaveValue("1.5");
  await expect(note).toHaveCount(0);
  await price.fill("2.1");
  await quantity.fill("140");
  await expect(line(page, 1)).toContainText("$294.00");
  await expect(price).toHaveValue("2.1");

  // An item with no price at all says that, and needs one typed.
  await addLine(page, "ZZ unpriced carton");
  await line(page, 2).getByLabel("Quantity", { exact: true }).fill("132");
  await expect(line(page, 2).getByRole("note", { name: "Price note" })).toHaveText(
    "This item has no price on file: type one",
  );
  await page.getByRole("button", { name: "Enter order" }).click();
  await expect(line(page, 2).getByRole("alert")).toContainText("Enter a price");
  await line(page, 2).getByLabel("Price each").fill("3");
  const { order } = await enterOrder(page, request);
  expect(order.lines.map((l) => [l.quantity, l.price, l.priceSource])).toEqual([
    [140, 2.1, "manual"],
    [132, 3, "manual"],
  ]);
});

test("prices a repeat at the break its quantity falls in, and offers the last price", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ repeated carton");
  await rpc(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(5),
  });

  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  const price = line(page, 1).getByLabel("Price each");
  const quantity = line(page, 1).getByLabel("Quantity", { exact: true });
  // 700 costs what 500 does each, not the cheaper price the 1,000 of the first order paid.
  await fillLine(page, 1, 700, businessDaysFromToday(12));
  await expect(price).toHaveValue("2");
  await expect(line(page, 1).getByRole("note", { name: "Price note" })).toHaveText(
    "The price for 500, the break below",
  );
  await quantity.fill("3000");
  await expect(price).toHaveValue("1.5");
  await quantity.fill("120");
  await expect(price).toHaveValue("2");
  await expect(line(page, 1).getByRole("note", { name: "Price note" })).toHaveText(
    "Below the first break of 500: check the price",
  );
  // What it last sold for is there to pick.
  await line(page, 1).getByRole("button", { name: "Use $1.500 ea" }).click();
  await expect(price).toHaveValue("1.5");
  await expect(line(page, 1)).toContainText("$180.00");

  // A price under the cost of making them says so.
  await price.fill("0.9");
  await expect(line(page, 1).getByRole("note", { name: "Below cost" })).toBeVisible();
});

test("prices a repeat order from the customer's bands", async ({ page, request }) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ repeat carton");
  const first = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(5),
  });
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId: first.line.partId,
    bands: [
      { fromQty: 0, priceEach: 1.6 },
      { fromQty: 2000, priceEach: 1.35 },
    ],
    reason: "ZZ agreed bands",
  });

  // From the spec: the customer and the first line are filled in.
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: "New order" }).click();
  await expect(line(page, 1)).toContainText("Repeat");
  const price = line(page, 1).getByLabel("Price each");
  await fillLine(page, 1, 750, businessDaysFromToday(12));
  await expect(line(page, 1)).toContainText("Customer price list");
  await expect(price).toHaveValue("1.6");
  // The price follows the quantity into the next band.
  await line(page, 1).getByLabel("Quantity", { exact: true }).fill("2500");
  await expect(line(page, 1)).toContainText("Customer price list, from 2,000");
  await expect(price).toHaveValue("1.35");
  await expect(line(page, 1)).toContainText("$3,375.00");
  // A typed price is the line's own, and can be put back.
  await price.fill("1.3");
  await expect(line(page, 1)).toContainText("Typed price");
  await line(page, 1)
    .getByRole("button", { name: /price choices/ })
    .click();
  await line(page, 1)
    .getByRole("button", { name: /Back to \$1\.35/ })
    .click();
  await expect(price).toHaveValue("1.35");

  const { order } = await enterOrder(page, request);
  expect(order.lines.map((l) => [l.quantity, l.price, l.priceSource])).toEqual([
    [2500, 1.35, "band"],
  ]);
});

test("takes a line below the minimum order value only once it is accepted", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ small carton", 1200);

  // How the item is ordered is set on the item, and shows on its line.
  await page.goto(`/specs/${specNo}`);
  const ordering = page.getByRole("button", { name: "Edit ordering" });
  const minimum = page.getByRole("textbox", { name: "Minimum order" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await minimum.isVisible())) await ordering.click();
    await expect(minimum).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await minimum.fill("600");
  await page.getByRole("textbox", { name: "How often they order" }).fill("ZZ monthly");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(`Ordering saved for item ${specNo}`)).toBeVisible();

  // From the customer's record.
  await page.goto(`/customers/${code}`);
  await page.getByRole("link", { name: "New order" }).click();
  await addLine(page, "ZZ small carton");
  await fillLine(page, 1, 500, businessDaysFromToday(10));
  await expect(line(page, 1)).toContainText(
    "$1,000.00 is below the $1,200.00 minimum order value at 500.",
  );
  await expect(line(page, 1)).toContainText("500 is under the item's minimum order of 600.");
  await expect(line(page, 1)).toContainText("Ordered: ZZ monthly");
  await page.getByRole("button", { name: "Enter order" }).click();
  await expect(line(page, 1).getByRole("alert")).toContainText("below its minimum order value");
  await expect(page).toHaveURL(/\/orders\/new/);

  await line(page, 1).getByLabel("Take the line below the minimum").check();
  const { order } = await enterOrder(page, request);
  expect(order.lines[0]?.belowMinOrderValue).toBe(1200);
});

test("prices an order for a delivery address from that address's list", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ depot carton");
  const depot = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ north depot",
  });
  const first = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(5),
  });
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId: first.line.partId,
    deliveryAddressId: depot.id,
    bands: [{ fromQty: 0, priceEach: 1.85 }],
    reason: "ZZ depot freight",
  });

  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  await fillLine(page, 1, 800, businessDaysFromToday(10));
  const price = line(page, 1).getByLabel("Price each");
  await page.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: "Account address" }).click();
  await expect(price).toHaveValue("2");
  await page.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: /ZZ north depot/ }).click();
  await expect(line(page, 1)).toContainText("ZZ north depot price list");
  await expect(price).toHaveValue("1.85");

  const { order } = await enterOrder(page, request);
  expect(order.deliveryAddressId).toBe(depot.id);
  expect(order.lines[0]).toMatchObject({ price: 1.85, priceSource: "band" });
});

test("converts a prospect on its first order and calls a line off", async ({ page, request }) => {
  const { code, name } = await newAccount(request, "prospect");
  await approvedSpec(request, code, "ZZ first carton");
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByText(/Convert the prospect to a customer/)).toBeVisible();
  await page.getByRole("button", { name: "Convert to customer" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Convert without them").check();
  await dialog.getByRole("button", { name: "Convert", exact: true }).click();
  await expect(page.getByText(`${name} is now a customer`)).toBeVisible();
  await expect(page.getByText(/Convert the prospect to a customer/)).toHaveCount(0);

  await addLine(page, "ZZ first carton");
  await fillLine(page, 1, 1000, businessDaysFromToday(30));
  await line(page, 1)
    .getByRole("button", { name: /Call-offs, line PO/ })
    .click();
  const instalment = async (n: number, dueOn: string, quantity: number) => {
    await line(page, 1).getByRole("button", { name: "Add instalment" }).click();
    await line(page, 1).getByLabel(`Due date, call-off ${n}`).fill(dueOn);
    await line(page, 1).getByLabel(`Quantity, call-off ${n}`).fill(String(quantity));
  };
  await instalment(1, businessDaysFromToday(10), 400);
  await instalment(2, businessDaysFromToday(30), 600);
  const { orderNo } = await enterOrder(page, request);
  const [schedule] = await rpc<Array<{ callOffs: Array<{ quantity: number }> }>>(
    request,
    "listCallOffs",
    { orderNo },
  );
  expect(schedule?.callOffs.map((c) => c.quantity)).toEqual([400, 600]);
});

test("offers a quoted charge at the amount for the line's quantity break", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const title = `ZZ tooled box ${code}`;
  // A won quote's spec, with its tooling charged per quantity break.
  const quote = await rpc<{ quoteNo: number }>(request, "createQuote", {
    quoteType: "partition",
    customerCode: code,
    title,
  });
  // A divider pad: one piece, so one item (docs/quoting.md, "Pieces").
  await rpc(request, "saveQuote", { quoteNo: quote.quoteNo, inputs: { cellType: "PAD" } });
  const { specNo } = await rpc<{ specNo: string }>(request, "convertQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "setSpecStatus", { specNo, status: "unapproved" });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [
      { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
      { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecCharges", {
    specNo,
    charges: [
      { description: "ZZ die", price: 350, amounts: [{ quantity: 1000, amount: 300 }] },
      { description: "ZZ plate", price: 0, amounts: [{ quantity: 5000, amount: 80 }] },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toContainText("Clear");
  await addLine(page, specNo);
  const die = page.getByLabel("Charge 1 value", { exact: true });
  const plate = page.getByLabel("Charge 2 value", { exact: true });
  await fillLine(page, 1, 500, businessDaysFromToday(10));
  // Below 1,000 the die is its price; the plate is charged only from 5,000 off.
  await expect(die).toHaveValue("350");
  await expect(plate).toHaveValue("0");
  await expect(page.getByText("Quoted price below 1,000 off")).toBeVisible();
  await line(page, 1).getByLabel("Quantity", { exact: true }).fill("1000");
  await expect(die).toHaveValue("300");
  await expect(page.getByText("Quoted amount from 1,000 off")).toBeVisible();

  const { order } = await enterOrder(page, request);
  // The plate charges nothing at 1,000, so it is left off.
  expect(order.charges.map((c) => [c.description, c.value])).toEqual([["ZZ die", 300]]);
});

test("adds lines and a charge to an open order in place, and edits its details", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ first box");
  await approvedSpec(request, code, "ZZ second box");
  await rpc(request, "createDeliveryAddress", { customerCode: code, name: "ZZ south depot" });
  await approvedSpec(request, code, "ZZ third box");
  const due = businessDaysFromToday(5);
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: due,
    customerPo: "ZZPO-7",
  });

  // The old page's address opens a line to add on the order's own.
  await page.goto(`/orders/${order.orderNo}/add-lines`);
  await expect(page).toHaveURL(new RegExp(`/orders/${order.orderNo}$`));
  const form = page.getByRole("form", { name: "Add lines" });
  await expect(form).toBeVisible();
  // It opens with the items listed, over the buttons.
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);

  // Add line, at the foot of the lines, opens the items at once.
  await page.getByRole("button", { name: "Add line" }).click();
  await expect(form).toContainText("Customer PO ZZPO-7");
  await expect(page.getByRole("option").filter({ hasText: "ZZ first box" })).toContainText(
    "On this order",
  );
  await page.getByRole("option").filter({ hasText: "ZZ second box" }).click();
  // Due when the rest of the order is.
  await expect(line(page, 2).getByLabel("Due date", { exact: true })).toHaveValue(shownDate(due));
  await fillLine(page, 2, 500, businessDaysFromToday(15));
  await addLine(page, "ZZ third box");
  await line(page, 3).getByLabel("Quantity", { exact: true }).fill("1000");
  await page.getByRole("button", { name: "Add charge" }).click();
  await page.getByLabel("Charge 1 description").fill("ZZ printing plate");
  await page.getByLabel("Charge 1 value").fill("120");
  // 500 at 2.00, 1,000 at 1.50 and the plate.
  await expect(form.getByText("$2,620.00")).toBeVisible();
  await page.getByRole("button", { name: "Add to order" }).click();

  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/orders/${order.orderNo}$`));
  await expect(page.getByRole("row").filter({ hasText: "ZZ second box" })).toContainText("500");
  await expect(page.getByText("ZZ printing plate")).toBeVisible();

  await page.getByRole("button", { name: "Edit order date, delivery and instructions" }).click();
  await page.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: /ZZ south depot/ }).click();
  await page.getByLabel("Special instructions").fill("ZZ use dock 3");
  const placed = businessDaysFromToday(-3);
  await page.getByRole("dialog").getByLabel("Order date").fill(placed);
  await expect(page.getByLabel(/^Re-price the lines as of/)).not.toBeChecked();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/ZZ south depot/)).toBeVisible();
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText("ZZ use dock 3")).toBeVisible();
  await page.getByRole("tab", { name: "Details" }).click();

  await page.getByRole("button", { name: "Actions for line 2" }).click();
  await page.getByRole("menuitem", { name: /Edit PO, ship-to or description/ }).click();
  await page.getByLabel("Description on documents").fill("ZZ second box, printed");
  // The line's flags (PCKt014 Exact Qty?, V on Flats?).
  await page.getByLabel("Exact quantity").check();
  await page.getByLabel("V on flats").check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const described = page.getByRole("row").filter({ hasText: "ZZ second box, printed" });
  await expect(described).toBeVisible();
  await expect(described).toContainText("Exact quantity · V on flats");
  const saved = await rpc<SavedOrder>(request, "getSalesOrder", { orderNo: order.orderNo });
  expect(saved.orderDate).toBe(placed);
  expect(saved.lines.map((l) => [l.lineNo, l.quantity, l.price, l.dueOn])).toEqual([
    [1, 1000, 1.5, due],
    [2, 500, 2, businessDaysFromToday(15)],
    [3, 1000, 1.5, due],
  ]);
  expect(saved.charges.map((c) => [c.description, c.value])).toEqual([["ZZ printing plate", 120]]);
  expect(saved.lines.map((l) => [l.lineNo, l.exactQty, l.disposablePallets, l.vOnFlats])).toEqual([
    [1, false, false, false],
    [2, true, false, true],
    [3, false, false, false],
  ]);
});

test("asks before an amendment takes a line below the minimum order value", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ amended box", 1000);
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(5),
  });

  await page.goto(`/orders/${order.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByLabel("Quantity", { exact: true }).fill("600");
  await expect(dialog).toContainText("$900.00 is below the $1,000.00 minimum order value at 500.");
  const save = dialog.getByRole("button", { name: "Save amendment" });
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Take the line below the minimum").check();
  await save.click();
  await expect(page.getByText("Line 1 amended")).toBeVisible();
  const saved = await rpc<SavedOrder>(request, "getSalesOrder", { orderNo: order.orderNo });
  expect(saved.lines[0]).toMatchObject({ quantity: 600, price: 1.5, belowMinOrderValue: 1000 });
});

test("prices a per-1,000 item's line per 1,000, worth the same in dollars", async ({
  page,
  request,
}) => {
  const { code, name } = await newAccount(request);
  // Breaks hold a price per piece: 1,000 at 1.50 each is 1,500.00 per 1,000.
  const specNo = await approvedSpec(request, code, "ZZ per-thousand carton", null, "THO");
  const due = businessDaysFromToday(10);

  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name }).click();
  await addLine(page, "ZZ per-thousand carton");
  await fillLine(page, 1, 1000, due);
  await expect(line(page, 1)).toContainText("Quoted break of 1,000");
  await expect(line(page, 1).getByLabel("Price per 1,000")).toHaveValue("1500");
  await expect(line(page, 1)).toContainText("$1,500.00");

  const { orderNo, order } = await enterOrder(page, request);
  expect(order.lines.map((l) => [l.quantity, l.price, l.priceSource])).toEqual([
    [1000, 1500, "break"],
  ]);
  await expect(page.getByText("1,000 at $1,500.00 / 1,000")).toBeVisible();

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("row").filter({ hasText: specNo.toString() })).toContainText(
    "/ 1,000",
  );
});

/** An account with an item made from a mill's board, at `pricePerMsf` or with no price on file. */
async function itemOnMillBoard(request: APIRequestContext, pricePerMsf: number | null) {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: pricePerMsf === null ? [] : [{ fromFt2: 0, toFt2: 99999, pricePerMsf }],
  });
  const { code } = await newAccount(request);
  // An 18 5/16" x 46" blank two out across the deckle: 700 boxes take 350 sheets.
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ board with order",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
  });
  // Priced at the quantity ordered: order entry never proposes the break below.
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 700, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  return { mill, code, specNo };
}

/** Ticks "Order the board now" on the first line. */
async function orderBoardNow(page: Page) {
  const box = line(page, 1).getByRole("checkbox", { name: /Order the board now/ });
  await box.click();
  await expect(box).toBeChecked();
}

test("orders the job's board with the order, due on the board required date", async ({
  page,
  request,
}) => {
  const { mill, code, specNo } = await itemOnMillBoard(request, 100);
  const boardOn = businessDaysFromToday(5);

  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  await fillLine(page, 1, 700, businessDaysFromToday(12));
  await line(page, 1)
    .getByRole("button", { name: /Call-offs, line PO, ship-to, board and job options/ })
    .click();
  await line(page, 1).getByLabel("Board required", { exact: true }).fill(boardOn);
  await orderBoardNow(page);

  const { orderNo } = await enterOrder(page, request);
  await expect(page.getByRole("status").filter({ hasText: "Board for job" })).toContainText(
    "350 sheets at $100.00 per MSF",
  );
  const pos = await rpc<ReadonlyArray<{ poNo: number; type: string; supplierCode: string }>>(
    request,
    "listPurchaseOrders",
    { salesOrderNo: orderNo },
  );
  expect(pos).toEqual([expect.objectContaining({ type: "board", supplierCode: mill })]);
  const po = await rpc<{
    lines: ReadonlyArray<{ quantity: number; dueOn: string; worksOrderNo: number | null }>;
  }>(request, "getPurchaseOrder", { poNo: pos[0]!.poNo });
  expect(po.lines).toEqual([expect.objectContaining({ quantity: 350, dueOn: boardOn })]);
});

test("says the board ordered with the order has no price, and uses the last one paid after that", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { code, specNo } = await itemOnMillBoard(request, null);
  const enter = async () => {
    await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
    await fillLine(page, 1, 700, businessDaysFromToday(12));
    await line(page, 1)
      .getByRole("button", { name: /Call-offs, line PO, ship-to, board and job options/ })
      .click();
    await orderBoardNow(page);
    return enterOrder(page, request);
  };

  const { orderNo } = await enter();
  const noPrice = page.getByRole("alert").filter({ hasText: "Price to be confirmed" });
  await expect(noPrice).toContainText("350 sheets with no price");
  await page.goto(`/orders/${orderNo}`);
  await expect(noPrice).toBeVisible({ timeout: 30_000 });

  const [po] = await rpc<ReadonlyArray<{ poNo: number }>>(request, "listPurchaseOrders", {
    salesOrderNo: orderNo,
  });
  const { lines } = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo: po!.poNo },
  );
  await rpc(request, "updatePurchaseOrderLine", { id: lines[0]!.id, price: 92 });
  await expect(noPrice).toHaveCount(0, { timeout: 30_000 });

  await enter();
  await expect(page.getByRole("status").filter({ hasText: "Board for job" })).toContainText(
    "350 sheets at $92.00 per MSF",
  );
});

test("dates new lines from the order date and makes a new item without leaving the order", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  await approvedSpec(request, code, "ZZ dated carton");
  // The sales lead time on, and never a day the plant is shut.
  const proposed = async (from: string) =>
    (await rpc<{ dueOn: string }>(request, "proposedDueDate", { from })).dueOn;
  const orderDate = businessDaysFromToday(3);
  const laterOrderDate = businessDaysFromToday(5);

  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toContainText("Clear");
  const future = page.getByRole("alert").filter({ hasText: "is in the future" });
  await expect(future).toHaveCount(0);
  await page.getByLabel("Order date").fill(orderDate);
  await expect(future).toContainText("Required by");
  await addLine(page, "ZZ dated carton");
  const due = line(page, 1).getByLabel("Due date", { exact: true });
  await expect(due).toHaveValue(shownDate(await proposed(orderDate)));
  // The proposed due date follows the order date until someone types one.
  await page.getByLabel("Order date").fill(laterOrderDate);
  await expect(due).toHaveValue(shownDate(await proposed(laterOrderDate)));
  // Required by, at the top, is every line's due date and leaves the order date alone.
  const requiredBy = businessDaysFromToday(12);
  await page.getByLabel("Required by").fill(requiredBy);
  await expect(due).toHaveValue(shownDate(requiredBy));
  await expect(page.getByLabel("Order date")).toHaveValue(shownDate(laterOrderDate));
  // A weekend is said to be one, and still saves: it is only a hint.
  const shut = page.getByRole("note", { name: "Closed day" });
  await expect(shut).toHaveCount(0);
  const saturday = businessDaysFromToday(
    Array.from({ length: 7 }, (_, i) => 30 + i).find(
      (n) => new Date(`${businessDaysFromToday(n)}T00:00:00Z`).getUTCDay() === 6,
    )!,
  );
  await page.getByLabel("Required by").fill(saturday);
  await expect(shut).toHaveCount(1);
  await expect(shut).toContainText("plant is closed that day");
  await page.getByLabel("Required by").fill(addDays(saturday, 4));
  await expect(shut).toHaveCount(0);
  await page.getByLabel("Required by").fill(requiredBy);
  const typed = businessDaysFromToday(20);
  await due.fill(typed);
  // A line with a due date of its own keeps it.
  await page.getByLabel("Required by").fill(businessDaysFromToday(14));
  await expect(due).toHaveValue(shownDate(typed));
  await page.getByLabel("Order date").fill(orderDate);
  await expect(due).toHaveValue(shownDate(typed));
  // Whether the job goes to Board decisions shows without opening the line's options.
  await expect(
    line(page, 1).getByRole("checkbox", { name: /^Send for a board decision/ }),
  ).toBeVisible();

  // A new item is made pending from the lines, and the order stays as it was.
  await page.getByRole("button", { name: "New item" }).click();
  const dialog = page.getByRole("dialog", { name: "New item" });
  await dialog.getByLabel("Description").fill("ZZ brand new shipper");
  await dialog.getByLabel("Length (in)").fill("12");
  await dialog.getByLabel("Width (in)").fill("10");
  await dialog.getByLabel("Depth (in)").fill("8");
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/orders\/new/);
  // It is set up beside the order, which stays as it was.
  const panel = page
    .getByRole("dialog")
    .filter({ hasText: "Approving the item puts it on the order" });
  await expect(panel).toContainText("ZZ brand new shipper");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("new-items")).toContainText("is pending");
  await page
    .getByTestId("new-items")
    .getByRole("button", { name: /^Set up / })
    .click();
  await panel.getByRole("button", { name: "Edit price breaks" }).click();
  const breaks = page.getByRole("dialog", { name: "Price breaks" });
  await breaks.getByRole("button", { name: "Add break" }).click();
  await breaks.getByLabel("Break 1 quantity").fill("250");
  await breaks.getByLabel("Break 1 price").fill("2.5");
  await breaks.getByRole("button", { name: "Save breaks" }).click();
  await expect(breaks).toHaveCount(0);
  await panel.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("button", { name: "Approve anyway" }).click();
  // Approved, it is the order's second line, ready for its quantity.
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("new-items")).toHaveCount(0);
  await expect(line(page, 2)).toContainText("ZZ brand new shipper");
  await expect(line(page, 2).getByLabel("Quantity", { exact: true })).toBeFocused();
  await line(page, 2).getByLabel("Quantity", { exact: true }).fill("250");
  await expect(line(page, 2).getByLabel("Price each")).toHaveValue("2.5");
  await expect(due).toHaveValue(shownDate(typed));
  await expect(page.getByRole("heading", { level: 1, name: "New order" })).toBeVisible();
});

test("sets up a match that isn't approved yet, which then goes on the order", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const description = `ZZ waiting carton ${code}`;
  const styleNo = testCode();
  await rpc(request, "upsertFlute", { code: "C" });
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo,
    fluteCode: "C",
    description: "ZZ regular slotted",
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    styleId: style.id,
    description,
    priceUnitCode: "EAC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });

  await page.goto(`/orders/new?customer=${code}`);
  await page.getByRole("button", { name: "Add line" }).click();
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill("ZZ waiting");
  const waiting = page.getByRole("option").filter({ hasText: description });
  await expect(waiting).toContainText("Set up and approve");
  await waiting.click();
  await expect(page.getByRole("dialog")).toContainText(description);
  // The panel names the item's style, as its own page does.
  await expect(page.getByRole("dialog").getByText(styleNo, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Approved by someone else while the order is open: it joins the order just the same.
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 100, totalCostPer1000: 1000, priceEach: 3 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  await expect(line(page, 1)).toContainText(description, { timeout: 30_000 });
});

test("takes an item with Enter, and sells it from stock instead of making it", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  const specNo = await approvedSpec(request, code, "ZZ stocked carton");
  await approvedSpec(request, code, "ZZ other carton");
  // Ordered before, with 1,000 made for stock since.
  const { line: before } = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(5),
  });
  await rpc(request, "adjustStock", {
    partId: before.partId,
    quantityDelta: 1000,
    reasonText: "ZZ e2e opening stock",
  });

  await page.goto(`/orders/new?customer=${code}`);
  const box = page.getByPlaceholder("Item, part number, their reference or description…");
  await box.click();
  // The rows for one search, then for another: Enter still takes the match, however soon.
  await box.fill("ZZ other");
  await expect(page.getByRole("option")).toHaveCount(1);
  await box.fill(specNo);
  await box.press("Enter");
  await expect(line(page, 1)).toContainText("ZZ stocked carton");
  await fillLine(page, 1, 500, businessDaysFromToday(10));
  await expect(line(page, 1)).toContainText("1,000 in stock, held for no job");
  await line(page, 1).getByRole("button", { name: "Sell from stock" }).click();
  await expect(line(page, 1)).toContainText("no job is raised");
  const { order } = await enterOrder(page, request);
  expect(order.lines[0]?.worksOrderNo).toBeNull();
});

test("warns of an item whose style is one flute and its board another, to the job sheet", async ({
  page,
  request,
}) => {
  const { code } = await newAccount(request);
  for (const flute of ["B", "C"]) await rpc(request, "upsertFlute", { code: flute });
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: testCode(),
    fluteCode: "C",
    description: "ZZ shipper",
  });
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} B`,
    description: "ZZ e2e board",
    fluteCode: "B",
  });
  const board = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ two flute carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    styleId: style.id,
    supplierMaterialId: board.id,
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 500, priceEach: 2 }] });
  const says = "The style is for C flute and the board is B flute.";

  // Before it is approved, on the order, and on the job sheet the floor gets.
  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("list", { name: "Before approval" })).toContainText(says);
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  await page.goto(`/orders/new?customer=${code}`);
  await addLine(page, "ZZ two flute carton");
  await fillLine(page, 1, 1000, businessDaysFromToday(10));
  await expect(line(page, 1).getByRole("note").filter({ hasText: says })).toBeVisible();
  const { order } = await enterOrder(page, request);
  await page.goto(`/production/${order.lines[0]?.worksOrderNo}/print`);
  expect(squashed((await downloadPdf(page)).text)).toContain(squashed(`Check the flute: ${says}`));
});
