import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { boardOnFile, newCustomer, newQuote, retirePriceBook, testCode } from "./quotes-helpers.ts";
import { closeWith, priceAndApprove } from "./records.ts";
import { fillIn, openDialog, openPage, panelNamed, press, rowWith, says } from "./screen.ts";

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
  const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
  await rpc.saveQuote({
    quoteNo: quote.quoteNo,
    inputs: { ...inputs, board: { ...inputs.board, grade, flute: "C", wall: "SW" } },
  });

  await page.goto(`/setup/board-prices?book=${book}`);
  const price = page.getByRole("textbox", { name: `ZZ ${grade} Any` });
  await expect(price).toHaveValue("150");
  await price.fill("300");
  await page.getByLabel("Effective date").fill(starts);
  const save = await openDialog(
    page.getByRole("status").filter({ hasText: "Unsaved changes" }),
    "Save prices",
    /^Save ZZ Convert/,
  );
  await expect(save).toContainText(`These prices wait until ${shownDate(starts)}`);
  await save.getByLabel("Reason").fill("ZZ mill letter");
  await closeWith(save, "Save prices");

  // Quotes still price from today's list; the new one is listed under it.
  await expect(price).toHaveValue("150");
  const waiting = page.getByRole("table", { name: "Prices waiting for their date" });
  const row = rowWith(waiting, "ZZ mill letter");
  await expect(row).toContainText(shownDate(starts));
  await press(row, "Open and edit");
  await expect(price).toHaveValue("300");

  // Twice the price of board: the quote's margin falls.
  await page.getByRole("tab", { name: "Margins" }).click();
  const affected = page.getByRole("table", { name: "Affected by this price change" });
  await page.getByRole("textbox", { name: "Margin under" }).fill("99");
  await says(rowWith(affected, customer.name), `Quote ${quote.reference}`);

  await press(page, "Show current prices");
  await press(row, "Remove");
  await press(page.getByRole("dialog", { name: /^Remove the prices for/ }), "Remove");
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
  await press(page, "Preview");
  await expect(page.getByText(`1 grade of ZZ Board Mill ${code} will change.`)).toBeVisible();
  await fillIn(page, { Reason: "ZZ supplier letter", "Starts on": businessDaysFromToday(20) });
  await press(page, "Set change");
  await expect(page.getByText(`The change for ZZ Board Mill ${code} waits for`)).toBeVisible();

  const [now] = await rpc.listSupplierMaterials({ supplierCode: code });
  expect(now?.bands.map((b) => b.pricePerMsf)).toEqual([100]);
  const change = rowWith(
    page.getByRole("table", { name: "Changes", exact: true }),
    `ZZ Board Mill ${code}`,
  );
  await expect(change).toContainText("(waiting)");
  await press(change, "Cancel");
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
    await priceAndApprove(rpc, specNo, [{ quantity: 500, priceEach: 2 }]);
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
  await openPage(page, `/price-increases/${id}`, name);
  const raised = rowWith(panelNamed(page, "Impact by customer"), customer.code)
    .getByRole("cell")
    .last();
  await expect(raised).toHaveText("2");

  await press(page, "Add to Items left out");
  await page.getByPlaceholder("Item number, reference or description…").fill(left);
  await page.getByRole("option", { name: new RegExp(left) }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Items left out" })).toContainText(left);
  await press(page, "Save draft");
  await expect(raised).toHaveText("1");
  await rpc.deletePriceIncrease({ id });
});
