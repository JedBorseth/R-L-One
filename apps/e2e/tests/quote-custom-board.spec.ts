import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import {
  newCustomer,
  newQuote,
  openQuote,
  retirePriceBook,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * A board that isn't in the price books, added while quoting (docs/quoting.md, "A board that
 * isn't listed"): typed with its price without leaving the quote, kept with it, put on the
 * board list for everyone by staff who may, and turned into a grade the job can buy when the
 * quote is converted. Made-up ZZ data only; each test takes its added board off again.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

interface Added {
  readonly mill: string;
  readonly books: ReadonlyArray<string>;
}
const cleanUp: Array<Added> = [];

test.afterEach(async ({ request }) => {
  while (cleanUp.length > 0) {
    const { mill, books } = cleanUp.pop()!;
    for (const code of books) await retirePriceBook(request, code);
    const prices = await rpc<ReadonlyArray<{ materialId: number }>>(
      request,
      "listSupplierMaterials",
      { supplierCode: mill },
    );
    for (const p of prices)
      await rpc(request, "upsertSupplierMaterial", {
        materialId: p.materialId,
        supplierCode: mill,
        active: false,
      });
  }
});

/** A made-up mill; what is added for it is taken off after the test. */
async function newMill(request: APIRequestContext) {
  const code = testCode(10);
  const name = `ZZ Mill ${code}`;
  await rpc(request, "createSupplier", { code, name });
  // The price book "for everyone" makes takes the supplier's code.
  cleanUp.push({ mill: code, books: [code] });
  return { code, name };
}

/** An edge crush test no real board has, so only this test's board is it. */
const oddEct = () => 120 + Math.floor(Math.random() * 80);

const addLink = (page: Page) =>
  page.getByRole("button", { name: "+ Add a board that isn't listed" });
const addDialog = (page: Page) => page.getByRole("dialog", { name: "Add a board", exact: true });
const custom = (page: Page) => page.getByRole("region", { name: "Custom board" });
/** The price each of the quote's first quantity. */
const selling = (page: Page) => page.getByRole("textbox", { name: /^Price each, / }).first();

async function fillBoard(
  page: Page,
  board: { ect: number; mill: string; price: string; goodUntil?: string },
) {
  const dialog = addDialog(page);
  await dialog.getByRole("textbox", { name: "ECT" }).fill(String(board.ect));
  await dialog.getByRole("combobox", { name: "Wall" }).selectOption({ label: "Double" });
  await dialog.getByRole("combobox", { name: "Flute" }).selectOption("BC");
  // Only who has a price list is offered at first, and a made-up mill has none yet.
  const everyone = dialog.getByRole("button", { name: "Not there? Show every supplier on file" });
  const offered = dialog.locator(`option[value="${board.mill}"]`);
  await expect(everyone.or(offered).first()).toBeAttached();
  if (await everyone.isVisible()) await everyone.click();
  await dialog.getByRole("combobox", { name: "Supplier" }).selectOption(board.mill);
  await dialog.getByRole("textbox", { name: "Price per MSF" }).fill(board.price);
  if (board.goodUntil) await dialog.getByLabel("Good until (optional)").fill(board.goodUntil);
  return dialog;
}

const daysFromToday = (days: number) =>
  new Date(Date.parse(`${businessToday()}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

test("a board that isn't listed is typed in the quote and keeps its price", async ({
  page,
  request,
}) => {
  const mill = await newMill(request);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: "ZZ heavy box",
  });
  await openQuote(page, quote);

  // An edit nobody has saved yet stays where it is.
  await page.getByRole("textbox", { name: "Length" }).fill("20");
  await addLink(page).click();
  const dialog = addDialog(page);
  await dialog.getByRole("button", { name: "Use this board" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/ECT/);
  const ect = oddEct();
  await fillBoard(page, { ect, mill: mill.code, price: "238", goodUntil: daysFromToday(30) });
  await expect(dialog.getByRole("radio", { name: "Use it on this quote only" })).toBeChecked();
  await dialog.getByRole("button", { name: "Use this board" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole("textbox", { name: "Length" })).toHaveValue("20");
  await expect(custom(page)).toContainText(`BC flute ${ect} ECT DW`);
  await expect(custom(page)).toContainText(`${mill.name}: $238.00/MSF · custom board, price typed`);
  await expect(page.getByText("No board price")).toHaveCount(0);
  // Its price is the board's price: "Your $/MSF" would be a second one.
  await expect(page.getByRole("textbox", { name: "Your $/MSF" })).toHaveCount(0);
  const price = await selling(page).inputValue();
  expect(price).toMatch(/\d/);

  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
  await page.reload();
  await expect(custom(page)).toContainText("$238.00/MSF");
  await expect(selling(page)).toHaveValue(price);
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);

  // The customer's copy names the board, never its supplier or what it costs.
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  const copy = (await downloadPdf(page)).text;
  expect(copy).toContain(`${ect} ECT`);
  expect(copy).not.toContain(mill.name);
  expect(copy).not.toContain("238.00");
  expect(copy).not.toContain("price typed");

  // A price past its date warns and still prices.
  await openQuote(page, quote);
  await custom(page).getByRole("button", { name: "Change board" }).click();
  const change = page.getByRole("dialog", { name: "Change the board" });
  await expect(change.getByRole("textbox", { name: "ECT" })).toHaveValue(String(ect));
  await change.getByLabel("Good until (optional)").fill(daysFromToday(-1));
  await change.getByRole("textbox", { name: "Price per MSF" }).fill("300");
  await change.getByRole("button", { name: "Use this board" }).click();
  await expect(custom(page)).toContainText("has run out: check it with");
  await expect(custom(page)).toContainText("$300.00/MSF");
  await expect(selling(page)).not.toHaveValue(price);

  await custom(page).getByRole("button", { name: "Remove, pick a listed board" }).click();
  await expect(custom(page)).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Grade", exact: true })).toBeVisible();
});

test("only staff who may change the board list are offered to add it for everyone", async ({
  browser,
  request,
}) => {
  // The order desk quotes, but the board list is Quoting's to keep.
  const quote = await newQuote(request, { quoteType: "slotted", title: "ZZ order desk's board" });
  const page = await pageAs(browser, ["orderdesk"]);
  await openQuote(page, quote);
  await addLink(page).click();
  await expect(addDialog(page).getByRole("button", { name: "Use this board" })).toBeVisible();
  await expect(addDialog(page).getByRole("radio")).toHaveCount(0);
  await page.context().close();

  const quoting = await pageAs(browser, ["estimating"]);
  await openQuote(quoting, quote);
  await addLink(quoting).click();
  await expect(
    addDialog(quoting).getByRole("radio", { name: "Also add it to the board list for everyone" }),
  ).toBeVisible();
  await quoting.context().close();
});

test("a board added for everyone is listed on the next quote", async ({ page, request }) => {
  const mill = await newMill(request);
  const first = await newQuote(request, { quoteType: "slotted", title: "ZZ for everyone" });
  await openQuote(page, first);
  await addLink(page).click();
  const ect = oddEct();
  const dialog = await fillBoard(page, { ect, mill: mill.code, price: "240" });
  await dialog.getByRole("radio", { name: "Also add it to the board list for everyone" }).click();
  await dialog.getByRole("button", { name: "Use this board" }).click();
  await expect(page.getByText(`ECT ${ect} BC is on the board list`)).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // It is a listed board now: the ordinary picker, on that supplier's list.
  await expect(custom(page)).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Grade", exact: true })).toHaveValue(`ECT${ect}`);
  await expect(page.getByRole("combobox", { name: "Supplier" })).toHaveValue(mill.code);
  await expect(page.getByRole("status").filter({ hasText: "$240.00/MSF" })).toBeVisible();

  // Typing it again says so, and picks the listed one.
  const second = await newQuote(request, { quoteType: "partition", title: "ZZ second quote" });
  await openQuote(page, second);
  await page
    .getByRole("button", { name: /^Corrugated/ })
    .first()
    .click();
  await addLink(page).click();
  await fillBoard(page, { ect, mill: mill.code, price: "99" });
  await expect(dialog.getByRole("status")).toContainText(
    `${ect} ECT BC is already listed: ${mill.name} at $240.00/MSF`,
  );
  await dialog.getByRole("radio", { name: "Also add it to the board list for everyone" }).click();
  await dialog.getByRole("button", { name: "Use this board" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already lists this board");
  await dialog.getByRole("button", { name: "Pick the listed board" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Grade", exact: true })).toHaveValue(`ECT${ect}`);
  await expect(page.getByRole("status").filter({ hasText: "$240.00/MSF" })).toBeVisible();
});

test("converting a quote on a typed board puts it on the board list to buy", async ({
  page,
  request,
}) => {
  const mill = await newMill(request);
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: "ZZ convert a typed board",
  });
  const ect = oddEct();
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      L: 16,
      W: 12,
      D: 10,
      flaps: "RSC",
      board: {
        wall: "DW",
        flute: "BC",
        grade: `ECT${ect}`,
        liner: "white",
        upgrades: {},
        supplier: "auto",
        custom: { perMSF: 238, supplierCode: mill.code, supplierName: mill.name },
      },
      machines: { gluing: true },
      freight: { truck: 0, perPallet: 250, orderQty: null },
      columns: { mode: "qty", values: [1000] },
    },
  });

  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an order` });
  await expect(dialog.getByText(/No RL One board matches it/)).toBeVisible();
  await expect(dialog).toContainText(`It was typed on the quote: ${mill.name} at $238.00/MSF.`);
  await dialog.getByRole("button", { name: "Add it to the board list" }).click();

  // Filled in from the quote.
  const add = page.getByRole("dialog", { name: "Add it to the board list" });
  await expect(add.getByRole("textbox", { name: "ECT" })).toHaveValue(String(ect));
  await expect(add.getByRole("combobox", { name: "Wall" })).toHaveValue("DW");
  await expect(add.getByRole("combobox", { name: "Flute" })).toHaveValue("BC");
  await expect(add.getByRole("combobox", { name: "Liner" })).toHaveValue("white");
  await expect(add.getByRole("combobox", { name: "Supplier" })).toHaveValue(mill.code);
  await expect(add.getByRole("textbox", { name: "Price per MSF" })).toHaveValue("238");
  await add.getByRole("button", { name: "Add to the board list" }).click();
  await expect(add).toHaveCount(0);

  await expect(dialog.getByRole("combobox", { name: "Board" })).toContainText(
    `ECT ${ect} BC White · ${mill.name}`,
  );
  await expect(dialog.getByText(/Bought for the job on Board to order/)).toBeVisible();
  await dialog.getByRole("button", { name: "Change", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Also raise a sales order" }).uncheck();
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/^Converted to item [A-Z]{2,5}\d+\.?/)).toBeVisible();

  const [made] = await rpc<ReadonlyArray<{ specNo: string }>>(request, "listSpecs", {
    customerCode: customer.code,
  });
  const spec = await rpc<{ supplierMaterialId: number | null }>(request, "getSpec", {
    specNo: made?.specNo,
  });
  const prices = await rpc<ReadonlyArray<{ id: number; grade: string }>>(
    request,
    "listSupplierMaterials",
    { supplierCode: mill.code },
  );
  expect(prices).toMatchObject([{ id: spec.supplierMaterialId, grade: `ECT ${ect} BC White` }]);
});
