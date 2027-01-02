import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import {
  acquireQuotingSettingsLock,
  boardOnFile,
  newCustomer,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  priceOf,
  rpc,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Partition quotes (Trello cards 54, 56 and 58): the Partition line, whole partitions on one
 * sheet, and assembled partitions bundled on a pallet. The test pins the pallet rows of the boxes
 * rates and the partition rates it reads, holding the shared quoting settings lock (like
 * quote-pallets.spec.ts), and puts both back.
 */
test.describe.configure({ mode: "serial" });

const ratesOf = async (request: APIRequestContext, key: string) =>
  (await rpc<{ readonly rates: Record<string, unknown> }>(request, "getQuotingSetup", null)).rates[
    key
  ] as Record<string, unknown> | undefined;

let releaseLock: (() => void) | undefined;
const restore: Array<{ readonly key: string; readonly value: unknown }> = [];

test.afterEach(async ({ request }) => {
  try {
    for (const r of restore.splice(0)) {
      await rpc(request, "setQuotingRates", { ratesKey: r.key, value: r.value ?? {} });
    }
  } finally {
    releaseLock?.();
    releaseLock = undefined;
  }
});

test("lays whole partitions on one sheet and bundles them on a pallet", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const boxes = await ratesOf(request, "boxes");
  const partition = await ratesOf(request, "partition");
  restore.push({ key: "boxes", value: boxes }, { key: "partition", value: partition });
  const allow = (boxes?.allow ?? {}) as Record<string, unknown>;
  await rpc(request, "setQuotingRates", {
    ratesKey: "boxes",
    value: {
      ...boxes,
      allow: { ...allow, C: { l: 0.1875, w: 0.1875, d: 0.375, cal: 0.15625 } },
      palletWidthIn: 40,
      palletLengthIn: 48,
      palletOverhangIn: 2,
      palletLoadHeightIn: 48,
    },
  });
  await rpc(request, "setQuotingRates", {
    ratesKey: "partition",
    value: { ...partition, bundleQty: 15, collapsedBoardsPerPiece: 1 },
  });

  // The cards' example: 12 × 10 × 10, 12 cell (2 long and 3 short pieces, 10 high), on a custom
  // corrugated sheet no bigger than 48 × 80.
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ partition sheet and pallet",
  });
  const stored = (await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  })) as { inputs: { sheet: Record<string, unknown> } };
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...stored.inputs,
      cellType: "12 cell - 3 x 4",
      L: 12,
      W: 10,
      H: 10,
      material: "board",
      board: { wall: "SW", flute: "C", grade: "ECT32", liner: "kraft", upgrades: {} },
      slotter: true,
      sheeter: false,
      sheet: { ...stored.inputs.sheet, mode: "custom", stockW: 48, stockL: 80, layout: "sets" },
      // Card 121: slotted together, so no trim.
      cutting: { method: "slotted", together: true, dieTrim: 0.5, dies: {}, die2Cost: 0 },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await openQuote(page, quote);

  // Card 58: cells, the three sizes and metric on one line at 1280 wide with the sidebar open
  // (short labels Length, Width, Height; the full names are for screen readers).
  const top = async (name: string) =>
    (await page.getByRole("textbox", { name }).boundingBox())?.y ?? -1;
  const cells = (await page.getByRole("combobox", { name: "Cells" }).boundingBox())?.y ?? -2;
  for (const name of ["Box inside length", "Box inside width", "Partition height"]) {
    expect(Math.abs((await top(name)) - cells), name).toBeLessThan(4);
  }
  const metric = await page.getByRole("checkbox", { name: "Metric (mm)" }).boundingBox();
  expect(metric).not.toBeNull();
  expect(Math.abs((metric?.y ?? 0) - cells)).toBeLessThan(24);

  // Ticking Metric converts the sizes, and unticking brings the same inches back.
  const sizes = async (length: string, width: string, height: string) => {
    await expect(page.getByRole("textbox", { name: "Box inside length" })).toHaveValue(length);
    await expect(page.getByRole("textbox", { name: "Box inside width" })).toHaveValue(width);
    await expect(page.getByRole("textbox", { name: "Partition height" })).toHaveValue(height);
  };
  await page.getByRole("checkbox", { name: "Metric (mm)" }).check();
  await sizes("304.8", "254", "254");
  await page.getByRole("checkbox", { name: "Metric (mm)" }).uncheck();
  await sizes("12", "10", "10");

  // Card 54: four rows of 2 long + 3 short pieces, 40 × 54, 4 up.
  const pieces = page.getByRole("group", { name: "Pieces", exact: true });
  await expect(pieces.getByRole("button", { name: "Pieces together" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("Whole partitions:")).toContainText(
    "4 up on 40 × 54 · 4 rows of 2 long + 3 short, rows along the Length · no trim",
  );
  await expect(page.getByText("1,000 partitions ÷ 4 a sheet = 250 sheets")).toBeVisible();
  await expect(page.getByRole("img", { name: "Sheet 40 × 54, 4 partitions" })).toBeVisible();

  // Partitions a sheet by hand: two rows, 20 × 54.
  const perSheet = page.getByRole("textbox", { name: "Partitions a sheet" }).first();
  await expect(perSheet).toHaveAttribute("placeholder", "auto 4");
  await perSheet.fill("2");
  await expect(page.getByText("Whole partitions:")).toContainText("2 up on 20 × 54");
  await page.getByRole("button", { name: "Use the worked-out number" }).click();
  await expect(page.getByText("Whole partitions:")).toContainText("4 up on 40 × 54");

  // Pieces cut separately: a sheet for each piece (card 121).
  await pieces.getByRole("button", { name: "Pieces separately" }).click();
  await expect(page.getByText(/^Long pieces 10 × 12:/)).toBeVisible();
  await pieces.getByRole("button", { name: "Pieces together" }).click();

  // Card 56: collapsed 10 × 16, five C-flute boards thick (0.78125 in). Bundles start at 15
  // (11.72 in, 4 layers in 48 in; 13 bundles a layer on the pallet with 2 in overhang), picked
  // from a list.
  await openMore(page, "Pallets and freight");
  const card = page.getByRole("region", { name: "Partition pallet" });
  const bundle = page.getByRole("combobox", { name: "Bundle qty" });
  await expect(bundle).toHaveValue("15");
  await expect(card).toContainText("780 per pallet (52 bundles of 15)");
  // Bundles of 25 are 19.53 in, 2 layers.
  await bundle.selectOption("25");
  // The conclusion only, as on a box quote (Trello card 59); the working waits behind "How".
  await expect(card).toContainText("650 per pallet (26 bundles of 25)");
  const sums = card.getByText(/^Worked out:/);
  await expect(sums).toBeHidden();
  await card.getByText("How", { exact: true }).click();
  await expect(sums).toHaveText(
    "Worked out: 13 bundles of 25 a layer × 2 layers on a 40 × 48 pallet = 650 per pallet",
  );
  await expect(card.getByText(/^Collapsed 10 × 16 in/)).toBeVisible();
  const perColumn = card.getByRole("list", { name: "Pallets per quantity" }).getByRole("listitem");
  await expect(perColumn).toHaveText(["1,000 partitions: 2 pallets"]);

  // Bundles of 10 are 7.8125 in: 6 layers, 780 a pallet.
  await bundle.selectOption("10");
  await expect(card).toContainText("780 per pallet (78 bundles of 10)");
  await expect(sums).toHaveText(
    "Worked out: 13 bundles of 10 a layer × 6 layers on a 40 × 48 pallet = 780 per pallet",
  );
  await expect(page.getByRole("textbox", { name: "Qty per pallet" })).toHaveAttribute(
    "placeholder",
    "auto 780",
  );

  // The cost breakdown's sheet and pallet rows.
  await openQuoteTab(page, "Board and costing");
  await expect(
    page
      .getByRole("row", { name: /^Sheets to order — Whole partitions 40 × 54 · 4 up/ })
      .getByRole("cell"),
  ).toHaveText(["250"]);
  await expect(
    page.getByRole("row", { name: /^Pallets \(780 per pallet\)/ }).getByRole("cell"),
  ).toHaveText(["2"]);
});

test("asks before it keeps more partitions a sheet than the layout fits, and again at convert", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ too many a sheet",
  });
  const { inputs } = await rpc<{ inputs: { sheet: Record<string, unknown> } }>(
    request,
    "getQuote",
    { quoteNo: quote.quoteNo },
  );
  // 12 × 10 × 10 chipboard, 12 cells: three whole ones off 41 in of a 48 in roll.
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      L: 12,
      W: 10,
      H: 10,
      cutting: { method: "slotted", together: true, dieTrim: 0, dies: {}, die2Cost: 0 },
      sheet: { ...inputs.sheet, rollW: 48, maxL: 41, layout: "sets", sets: 0 },
      columns: { mode: "qty", values: [1000] },
    },
  });
  await openQuote(page, quote);

  const perSheet = page.getByRole("textbox", { name: "Partitions a sheet" }).first();
  const fits = page.getByText("The layout fits 3 a sheet");
  await expect(perSheet).toHaveAttribute("placeholder", /^auto \d$/);
  await expect(fits).toBeHidden();
  await perSheet.fill("40");
  await expect(fits).toBeVisible();

  // Going back keeps what was typed and saves nothing; a yes saves it.
  const save = page.getByRole("button", { name: /^Save\b/ });
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await save.click();
  await expect(question).toContainText(
    "40 whole partitions a sheet is more than the layout fits, 3",
  );
  await question.getByRole("button", { name: "Go back and change it" }).click();
  await expect(perSheet).toHaveValue("40");
  await expect(question).toBeHidden();
  await expect(page.getByText("Couldn't save the quote")).toHaveCount(0);
  await save.click();
  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(question).toContainText("40 whole partitions a sheet");
  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+ with order \d+\.$/)).toBeVisible();
});

test("records what a partition is printed in", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ printed partition",
  });
  await openQuote(page, quote);
  const print = page.getByRole("region", { name: "Ink colours" });
  await print.getByRole("combobox", { name: "Printed" }).selectOption({ label: "2 colours" });
  await print.getByRole("textbox", { name: "Colour 1" }).fill("Black");
  await print.getByRole("textbox", { name: "Colour 2" }).fill("ZZ red");
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();
  await page.reload();
  await expect(print.getByRole("textbox", { name: "Colour 2" })).toHaveValue("ZZ red");
});

test("prices a partition both ways, with air cells and a die on file", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ air cells",
  });
  await openQuote(page, quote);
  await page.getByRole("checkbox", { name: "Air cells at the ends" }).check();
  await expect(page.getByRole("textbox", { name: "Air cell width" }).first()).toBeVisible();
  await page.getByRole("checkbox", { name: /^Also price it / }).check();
  await page
    .getByRole("combobox", { name: /die status$/i })
    .first()
    .selectOption("On file");
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toMatch(/air cells .* at the ends/);
  expect(text).toContain("Assembled");
  expect(text).toContain("Shipped unassembled");
  expect(text).toContain("(on file)");
  expect(text).toContain("No charge");
});

test("sells a partition at its second price, on the copy and when converted", async ({
  page,
  request,
}) => {
  const { grade, book } = await boardOnFile(request);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ either way",
  });
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      material: "board",
      board: { wall: "SW", flute: "C", grade, liner: "kraft", upgrades: {}, supplier: book },
      assembly: true,
      bothWays: true,
      columns: { mode: "qty", values: [1000] },
    },
  });
  await openQuote(page, quote);
  // The second price follows one typed over the first, and is the one on the customer's copy.
  const unassembled = page.getByText(/^1,000: \$[\d.]+ each$/);
  const calculated = (await unassembled.textContent()) ?? "";
  await priceOf(page, "1,000").fill("9");
  await priceOf(page, "1,000").blur();
  await expect(unassembled).not.toHaveText(calculated);
  const second = /\$[\d.]+/.exec((await unassembled.textContent()) ?? "")?.[0] ?? "no price";
  const copy = await openMore(page, "Customer's copy");
  await copy.getByRole("combobox", { name: "Prices on the copy" }).click();
  await page.getByRole("option", { name: "Shipped unassembled only" }).click();
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("knocked down");
  expect(text).toContain(second);
  expect(text).not.toContain("Shipped unassembled");

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await expect(
    dialog.getByRole("combobox", { name: "Which price the customer took" }),
  ).toContainText("Shipped unassembled");
});

test("a metric partition's millimetres, hand holes and outside work reach the copy and the job sheet", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ metric partition",
  });
  const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
    quoteNo: quote.quoteNo,
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      ...inputs,
      material: "chip",
      metric: true,
      mmL: 400,
      mmW: 300.5,
      mmH: 250,
      priceExtras: [
        { kind: "outside", label: "ZZ wax coating", cost: 0.1, per: "piece", markup: true },
      ],
      columns: { mode: "qty", values: [1000] },
    },
  });
  await openQuote(page, quote);
  await page.getByRole("checkbox", { name: /^Handholes/ }).check();
  await page.getByRole("button", { name: /^Save\b/ }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeDisabled();

  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const copy = await downloadPdf(page);
  expect(copy.text).toContain("400 × 300.5 × 250 mm");
  expect(copy.text).toContain("15.75 × 11.83 × 9.84 in");

  const converted = await rpc<{ salesOrderNo: number }>(request, "convertQuote", {
    quoteNo: quote.quoteNo,
    order: { breakSeq: 1 },
  });
  const order = await rpc<{ lines: ReadonlyArray<{ worksOrderNo: number | null }> }>(
    request,
    "getSalesOrder",
    { orderNo: converted.salesOrderNo },
  );
  await page.goto(`/production/${order.lines[0]?.worksOrderNo}/print`);
  const sheet = await downloadPdf(page);
  expect(sheet.text).toContain("Hand holes");
  expect(sheet.text).toContain("Full cut");
  expect(sheet.text).toContain("400 × 300.5 × 250 mm");
  expect(sheet.text).toContain("Outwork: ZZ wax coating");
});
