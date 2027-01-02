import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { boardOnFile, newCustomer, newQuote, retirePriceBook, testCode } from "./quotes-helpers.ts";

test.describe.configure({ timeout: 90_000 });

/** Prices with a date to come (docs/quoting.md) and what they do to margins. Made-up ZZ data. */

const booksToRetire: Array<string> = [];

test.afterEach(async ({ rpc }) => {
  while (booksToRetire.length > 0) await retirePriceBook(rpc, booksToRetire.pop()!);
});

test("new board prices wait for their date, and show whose margin they take down", async ({
  page,
  rpc,
}) => {
  const { grade, book } = await boardOnFile(rpc);
  booksToRetire.push(book);
  const starts = businessDaysFromToday(30);
  const customer = await newCustomer(rpc);
  const quote = await newQuote(rpc, { quoteType: "slotted", customerCode: customer.code });
  const { inputs } = await rpc.getQuote({
    quoteNo: quote.quoteNo,
  });
  await rpc.saveQuote({
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, board: { ...inputs.board, grade, flute: "C", wall: "SW" } },
  });

  await page.goto(`/setup/board-prices?book=${book}`);
  const price = page.getByRole("textbox", { name: `ZZ ${grade} Any` });
  await expect(price).toHaveValue("150");
  await price.fill("300");
  await page.getByLabel("Effective date").fill(starts);
  await page
    .getByRole("status")
    .filter({ hasText: "Unsaved changes" })
    .getByRole("button", { name: "Save prices" })
    .click();
  const save = page.getByRole("dialog", { name: /^Save ZZ Convert/ });
  await expect(save).toContainText(`These prices wait until ${shownDate(starts)}`);
  await save.getByLabel("Reason").fill("ZZ mill letter");
  await save.getByRole("button", { name: "Save prices" }).click();
  await expect(save).toBeHidden();

  // Quotes still price from today's list; the new one is listed under it.
  await expect(price).toHaveValue("150");
  const waiting = page.getByRole("table", { name: "Prices waiting for their date" });
  const row = waiting.getByRole("row").filter({ hasText: "ZZ mill letter" });
  await expect(row).toContainText(shownDate(starts));
  await row.getByRole("button", { name: "Open and edit" }).click();
  await expect(price).toHaveValue("300");

  // Twice the price of board: the quote's margin falls.
  await page.getByRole("tab", { name: "Margins" }).click();
  const affected = page.getByRole("table", { name: "Affected by this price change" });
  await page.getByRole("textbox", { name: "Margin under" }).fill("99");
  await expect(affected.getByRole("row").filter({ hasText: customer.name })).toContainText(
    `Quote ${quote.reference}`,
  );

  await page.getByRole("button", { name: "Show current prices" }).click();
  await row.getByRole("button", { name: "Remove" }).click();
  await page
    .getByRole("dialog", { name: /^Remove the prices for/ })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(waiting).toBeHidden();
});

test("a supplier price change dated ahead waits, and can be cancelled", async ({ page, rpc }) => {
  const code = testCode();
  await rpc.createSupplier({ code, name: `ZZ Board Mill ${code}` });
  const material = await rpc.createMaterial({ grade: `ZZ ${code} B` });
  await rpc.upsertSupplierMaterial({
    materialId: material.id,
    supplierCode: code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  await page.goto(`/setup/supplier-prices?supplier=${code}`);
  await page.getByLabel("%", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText(`1 grade of ZZ Board Mill ${code} will change.`)).toBeVisible();
  await page.getByLabel("Reason").fill("ZZ supplier letter");
  await page.getByLabel("Starts on").fill(businessDaysFromToday(20));
  await page.getByRole("button", { name: "Set change" }).click();
  await expect(page.getByText(`The change for ZZ Board Mill ${code} waits for`)).toBeVisible();

  const [now] = await rpc.listSupplierMaterials({ supplierCode: code });
  expect(now?.bands.map((b) => b.pricePerMsf)).toEqual([100]);
  const change = page
    .getByRole("table", { name: "Changes", exact: true })
    .getByRole("row")
    .filter({ hasText: `ZZ Board Mill ${code}` });
  await expect(change).toContainText("(waiting)");
  await change.getByRole("button", { name: "Cancel" }).click();
  await expect(change).toHaveCount(0);
});

test("a customer increase leaves out the items picked", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const item = async () => {
    const { specNo } = await rpc.createSpec({
      customerCode: customer.code,
      description: "ZZ increase item",
      length16ths: 160,
      width16ths: 160,
      depth16ths: 160,
    });
    await rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500, priceEach: 2 }] });
    await rpc.setSpecStatus({ specNo, status: "approved" });
    return specNo;
  };
  const left = await item();
  await item();
  const name = `ZZ left out ${customer.code}`;
  const { id } = await rpc.savePriceIncrease({
    kind: "customer",
    name,
    effectiveDate: "2099-01-01",
    defaultPct: 10,
    customers: [{ customerCode: customer.code, pct: 10, reason: "" }],
  });
  await page.goto(`/price-increases/${id}`);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  const raised = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Impact by customer" }) })
    .getByRole("row")
    .filter({ hasText: customer.code })
    .getByRole("cell")
    .last();
  await expect(raised).toHaveText("2");

  await page.getByRole("button", { name: "Add to Items left out" }).click();
  await page.getByPlaceholder("Item number, reference or description…").fill(left);
  await page.getByRole("option", { name: new RegExp(left) }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Items left out" })).toContainText(left);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(raised).toHaveText("1");
  await rpc.deletePriceIncrease({ id });
});
