import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { brokenWords } from "./one-line.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * What a table too wide for the screen does with its columns (`data-table/fit.ts`): Board to order
 * says whose job each line is at every width, a phone breaks no word, sorting draws no column that
 * isn't shown, and paper has them all. `kept-columns.json` has the columns each screen always shows,
 * checked by the sweep of every screen (`sideways.ts`).
 */

const LONG_NAME = "Corrugated Packaging and Point of Sale Display Solutions Incorporated";

/** A customer with a long name and a job whose board nobody has ordered. */
async function jobToBuyFor(request: APIRequestContext) {
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill} Containerboard` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    // The job's 4,207 ft² is under the mill's 5 MSF minimum.
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 99999, pricePerMsf: 80 },
    ],
  });
  const code = testCode();
  const name = `ZZ ${code} ${LONG_NAME}`;
  await rpc(request, "createCustomer", { code, name });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ regular slotted carton, one colour both sides",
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
  const customerPo = `PO-${code}`;
  const { order, line } = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number };
  }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 700,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    customerPo,
  });
  return { code, name, mill, customerPo, orderNo: order.orderNo, woNo: line.worksOrderNo };
}

/** The headings of the page's list that show now. */
const headings = (page: Page) =>
  page.locator("main [data-fit] > table > thead").first().locator("th:visible").allTextContents();

test("Board to order says which order and customer each line is for, and what to check, on a laptop", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const job = await jobToBuyFor(request);
  await page.goto("/board-to-order");
  const line = page.getByTestId(`proposal-${job.woNo}`);
  for (const width of [1280, 1366, 1440, 1920]) {
    await test.step(`${width} wide`, async () => {
      await page.setViewportSize({ width, height: 800 });
      await expect(line.getByRole("link", { name: String(job.orderNo) })).toBeVisible({
        timeout: 30_000,
      });
      await expect(line.getByRole("link", { name: job.name })).toBeVisible();
      await expect(line.getByText(`PO ${job.customerPo}`)).toBeVisible();
      await expect(line.getByText("37.625 × 46 in")).toBeVisible();
      // The whole of a badge, whichever there are, and nothing off to the side.
      const checks = page.getByTestId(`check-${job.woNo}`);
      await expect(checks.getByText("Under minimum")).toBeVisible();
      await expect
        .poll(() =>
          checks.evaluate((el) => {
            const cell = el.closest("td") as HTMLElement;
            const box = el.closest("[data-fit]") as HTMLElement;
            return {
              cut: [cell, ...cell.querySelectorAll<HTMLElement>("*")].some(
                (e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1,
              ),
              scrolls: box.scrollWidth > box.clientWidth + 1,
            };
          }),
        )
        .toEqual({ cut: false, scrolls: false });
    });
  }
});

test("Purchase orders by supplier keeps the price and what came in beside a long part number", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill} Containerboard` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 1250 }],
  });
  const partNo = `ZZ${testCode()} 200# WHITE C 48 X 96`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo,
    description: "ZZ white top sheet, 48 × 96, scored for the large carton",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  await rpc(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: mill,
    lines: [{ partId: part.id, quantity: 12_500, price: 1250 }],
  });

  await page.goto(`/reports/purchase-orders-by-supplier?supplier=${mill}`);
  await expect(page.getByRole("row").filter({ hasText: partNo })).toBeVisible({ timeout: 30_000 });
  const box = page.locator("main [data-fit]").first();
  for (const [width, columns] of [
    [1280, ["Received"]],
    [1366, ["Received", "Price"]],
    [1440, ["Received", "Price"]],
    [1920, ["Received", "Price"]],
  ] as const) {
    await test.step(`${width} wide`, async () => {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(async () => {
          const shown = await headings(page);
          return {
            missing: columns.filter((column) => !shown.includes(column)),
            scrolls: await box.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
          };
        })
        .toEqual({ missing: [], scrolls: false });
    });
  }
});

/** Whether any of `cell`'s words are cut short. */
const cutIn = (cell: Locator) =>
  cell.evaluate((el) =>
    [el, ...el.querySelectorAll<HTMLElement>("*:not(.sr-only)")].some(
      (e) =>
        e.clientWidth > 0 &&
        getComputedStyle(e).overflowX === "hidden" &&
        (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4),
    ),
  );

/** The cell of `row` under the heading `name` of its list. */
const cellUnder = async (page: Page, row: Locator, name: string) => {
  const id = await page
    .locator("main [data-fit] > table > thead")
    .first()
    .getByRole("columnheader", { name, exact: true })
    .getAttribute("data-col");
  return row.locator(`td[data-col="${id}"]`);
};

/** An order from a customer billed in US dollars, for a box whose description is mostly its size. */
async function orderFor(
  request: APIRequestContext,
  {
    name,
    description,
    dueOn,
    site,
  }: {
    readonly name: string;
    readonly description: string;
    readonly dueOn: string;
    readonly site?: { readonly name: string; readonly city: string };
  },
) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ ${code} ${name}`, currencyCode: "USD" });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description,
    customerRef: "ZZ Carton 4411",
    length16ths: 746,
    width16ths: 626,
    depth16ths: 234,
    palletQty: 250,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 12_500,
    price: 1.5,
    dueOn,
    customerPo: `PO-${code}`,
  });
  if (site) {
    const { id } = await rpc<{ id: number }>(request, "createDeliveryAddress", {
      customerCode: code,
      name: site.name,
      addressLines: ["9 ZZ Yard"],
      city: site.city,
    });
    await rpc(request, "updateSalesOrder", { orderNo: order.orderNo, deliveryAddressId: id });
  }
  return { code, orderNo: order.orderNo };
}

test("Order schedule reads a box's size in full on a wide screen, beside a US dollar value", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code, orderNo } = await orderFor(request, {
    name: "Corrugated",
    description: "200C 46.625 × 39.125 × 14.625 in, ID",
    dueOn: businessDaysFromToday(10),
  });
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/order-lines?customer=${code}`);
  const row = page.getByRole("row").filter({ hasText: String(orderNo) });
  await expect(row).toContainText("USD", { timeout: 30_000 });
  const description = await cellUnder(page, row, "Description");
  await expect(description).toContainText("14.625 in, ID");
  await expect.poll(() => cutIn(description)).toBe(false);
  // Both currencies are on screen, one under the other.
  await expect(row.getByText(/^\$18,750\.00 USD$/)).toBeVisible();
  await expect(row.getByText(/^\(\$[\d,.]+ CAD\)$/)).toBeVisible();
});

test("Delivery schedule has the pallets on a laptop, beside a long town and name", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  // A day no other test's order is due on, so the list is this one.
  const dueOn = businessDaysFromToday(47);
  const { orderNo } = await orderFor(request, {
    name: LONG_NAME,
    description: "200C 46.625 × 39 × 14.625",
    dueOn,
    site: { name: "ZZ Distribution Centre and Warehouse", city: "Fort St. John Heights" },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/trips/schedule?from=${dueOn}&to=${dueOn}`);
  const row = page.getByRole("row").filter({ hasText: `${orderNo}/1` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: "Pallets", exact: true })).toBeVisible();
  await expect(row.getByText("Fort St. John Heights")).toBeVisible();
  for (const name of ["Pallets", "Description", "Where", "Trip"]) {
    const cell = await cellUnder(page, row, name);
    await expect.poll(() => cutIn(cell), name).toBe(false);
  }
  // The truck alone, and still the same button.
  await expect(row.getByRole("button", { name: `Ship order ${orderNo}/1` })).toBeVisible();
});

test("Board decisions reads why a job was sent back in full, and whose job it is", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const job = await jobToBuyFor(request);
  const { id } = await rpc<{ id: number }>(request, "sendForBoardDecision", { woNo: job.woNo });
  const note = "ZZ I do not see a docket for this one yet, is it coming today?";
  await rpc(request, "returnBoardDecision", { id, note });
  for (const role of ["manager", "production"] as const) {
    const page = await pageAs(browser, [role]);
    for (const view of ["returned", "recent"]) {
      await page.goto(`/board-decisions?view=${view}`);
      const row = page.getByRole("row", { name: `Board decision for job ${job.woNo}` });
      await expect(row).toBeVisible({ timeout: 30_000 });
      for (const width of [1280, 1366, 1920]) {
        await test.step(`${role}, ${view}, ${width} wide`, async () => {
          await page.setViewportSize({ width, height: 800 });
          const notes = await cellUnder(page, row, "Notes and questions");
          await expect(notes.getByText(`“${note}”`)).toBeVisible();
          await expect.poll(() => cutIn(notes)).toBe(false);
          await expect(row.getByRole("link", { name: job.name })).toBeVisible();
        });
      }
    }
    await page.context().close();
  }
});

test("a phone's lists never break a word in two", async ({ page, request }) => {
  test.setTimeout(90_000);
  const job = await jobToBuyFor(request);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, text] of [
    [`/orders?q=${job.code}&rep=all`, job.code],
    [`/customers?q=${job.code}`, job.code],
    [`/suppliers?q=${job.mill}`, job.mill],
    [`/specs?q=${job.code}`, job.code],
    [`/order-lines?customer=${job.code}`, job.code],
  ] as const) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(page.getByRole("row").filter({ hasText: text }).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect.poll(() => brokenWords(page)).toEqual([]);
    });
  }
});

test("sorting never draws the columns a list leaves out, and paper has them all", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const job = await jobToBuyFor(request);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/orders?q=${job.code}&rep=all`);
  await expect(page.getByRole("row").filter({ hasText: String(job.orderNo) })).toBeVisible({
    timeout: 30_000,
  });
  const box = page.locator("main [data-fit]").first();
  // Narrow enough that the list has to leave columns out, whatever it holds.
  await page.setViewportSize({ width: 800, height: 720 });
  await expect(box).toHaveAttribute("data-left-out", /./);
  const shown = await headings(page);

  // Every frame for a second after the press: which headings are drawn.
  const frames = page.evaluate(
    () =>
      new Promise<ReadonlyArray<string>>((done) => {
        const seen = new Set<string>();
        const head = document.querySelector("main [data-fit] > table > thead") as HTMLElement;
        const until = performance.now() + 1000;
        const look = () => {
          const live = document.querySelector("main [data-fit] > table > thead") ?? head;
          seen.add(
            [...live.querySelectorAll("th")]
              .filter((th) => th.getBoundingClientRect().width > 0)
              .map((th) => th.textContent)
              .join("|"),
          );
          if (performance.now() < until) requestAnimationFrame(look);
          else done([...seen]);
        };
        look();
      }),
  );
  await page.getByRole("button", { name: "Customer", exact: true }).first().click();
  expect(await frames).toEqual([shown.join("|")]);

  // On paper nothing is left out.
  const every = await box.locator("> table > thead th").count();
  await page.emulateMedia({ media: "print" });
  await expect(box.locator("> table > thead th:visible")).toHaveCount(every);
  // And none is off the edge of it.
  const over = () =>
    box.evaluate((el) => (el.firstElementChild?.getBoundingClientRect().right ?? 0) - innerWidth);
  await expect.poll(over).toBeLessThanOrEqual(1);
});

test("the stock list's file has each board's size, and the bookings' has their notes", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  const part = await rpc<{ partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 968,
    sheetCost: 1.25,
  });
  const csvFrom = async () => {
    const saved = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).first().click();
    return readFile((await (await saved).path()) ?? "", "utf8");
  };
  await page.goto(`/stock?q=${encodeURIComponent(part.partNo)}`);
  await expect(page.getByRole("main").getByText("30 × 60.5").first()).toBeVisible({
    timeout: 30_000,
  });
  const stock = (await csvFrom()).split("\r\n");
  expect(stock[0]).toContain("Part,Size,");
  expect(stock.find((row) => row.includes(part.partNo))).toContain("30 × 60.5");

  const { woNo } = await newJob(request);
  const { operations } = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  const operatorCode = `ZZOP${testCode().slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: "ZZ Operator",
  });
  await rpc(request, "bookProduction", {
    operationId: operations[0]?.id,
    goodQty: 500,
    operatorCode,
    notes: "ZZ glue ran low",
    completeOperation: false,
  });
  await page.goto(`/bookings?job=${woNo}`);
  await expect(page.getByRole("row").filter({ hasText: operatorCode })).toBeVisible({
    timeout: 30_000,
  });
  const bookings = (await csvFrom()).split("\r\n");
  expect(bookings[0]).toContain("Notes");
  expect(bookings[1]).toContain("ZZ glue ran low");
});
