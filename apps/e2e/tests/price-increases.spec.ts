import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { retirePriceBook, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

const booksToRetire: Array<string> = [];
const increasesToUndo: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (increasesToUndo.length > 0) {
    const id = increasesToUndo.pop();
    if (id !== undefined) {
      await rpc(request, "undoPriceIncrease", { id }).catch(() => {});
    }
  }
  while (booksToRetire.length > 0) {
    const code = booksToRetire.pop();
    if (code) await retirePriceBook(request, code);
  }
});

/** A made-up price book: one tier, one grade at $100/MSF, a $10/MSF adder, a $50 set-up. */
async function newBook(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Board ${code}`;
  await rpc(request, "upsertPriceBook", {
    code,
    name,
    currency: "CAD",
    effectiveDate: "2026-01-01",
    body: {
      tiers: [{ key: "t1", label: "All orders", minMsf: 0 }],
      grades: [
        {
          id: "g1",
          key: "ECT32",
          label: "ZZ 32 ECT",
          wall: "SW",
          flutes: null,
          liner: "kraft",
          prices: [100],
        },
      ],
      adders: [{ id: "a1", label: "ZZ coating", on: "extra", perMSF: 10 }],
      surcharges: [],
      sizeAdders: [],
      setup: [{ label: "ZZ set-up", amount: 50 }],
    },
  });
  booksToRetire.push(code);
  return { code, name };
}

/** A customer with one approved spec: 500+ at $2.00, 2,000+ at $1.50. */
async function newCustomerWithSpec(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Increase ${code}`;
  await rpc(request, "createCustomer", { code, name });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ spec ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 2 },
      { quantity: 2000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  return { code, name, specNo: spec.specNo };
}

async function openIncreases(page: Page) {
  await page.goto("/price-increases");
  await expect(page.getByRole("heading", { name: "Price increases", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search increases…")).toBeVisible({ timeout: 30_000 });
}

/** Opens the book on Setup › Board prices and checks the grid and adder prices. */
async function expectBookPrices(page: Page, code: string, grade: string, adder: string) {
  await page.goto(`/setup/board-prices?book=${code}`);
  await expect(page.getByRole("textbox", { name: "ZZ 32 ECT All orders" })).toHaveValue(grade, {
    timeout: 30_000,
  });
  await page.getByRole("tab", { name: /Adders/ }).click();
  await expect(page.getByRole("textbox", { name: "ZZ coating per MSF" })).toHaveValue(adder);
}

test("a supplier increase raises a price book and undo puts it back", async ({ page, request }) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const book = await newBook(request);
  await openIncreases(page);

  await page.getByRole("button", { name: "Supplier increase" }).click();
  const dialog = page.getByRole("dialog", { name: "New supplier increase" });
  await dialog.getByLabel("Price book").selectOption(book.code);
  await dialog.getByRole("textbox", { name: "Increase", exact: true }).fill("8");
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveAttribute(
    "placeholder",
    `${book.name} 8%`,
  );
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  const url = page.url();
  increasesToUndo.push(Number(url.split("/").pop()));
  await expect(page.getByRole("heading", { name: `${book.name} 8%`, level: 1 })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Apply increase" }).click();
  const apply = page.getByRole("dialog", { name: `Apply "${book.name} 8%"?` });
  await expect(apply).toContainText("Set-up charges stay as they are.");
  await apply.getByRole("button", { name: "Apply increase" }).click();
  await expect(apply).toBeHidden();
  await expect(page.getByText("Price increase applied")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();

  // The book's prices went up 8%, and its history kept the old version.
  await expectBookPrices(page, book.code, "108", "10.8");
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByRole("tabpanel", { name: "History" })).toContainText(
    `Price increase: ${book.name} 8%`,
  );

  await page.goto(url);
  await page.getByRole("button", { name: "Undo" }).click();
  const undo = page.getByRole("dialog", { name: `Undo "${book.name} 8%"?` });
  await undo.getByRole("button", { name: "Undo increase" }).click();
  await expect(undo).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply increase" })).toBeVisible();

  await expectBookPrices(page, book.code, "100", "10");
});

test("board prices shows a supplier increase applied after navigating in the app", async ({
  page,
  request,
}) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const book = await newBook(request);
  const increase = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "supplier",
    name: `ZZ ${book.code} 5%`,
    effectiveDate: "2026-12-01",
    defaultPct: 5,
    bookCode: book.code,
  });
  increasesToUndo.push(increase.id);
  // Open the book's history, then go to the increase inside the app (no reload).
  await page.goto(`/setup/board-prices?book=${book.code}`);
  await page.getByRole("tab", { name: "History" }).click({ timeout: 30_000 });
  const history = page.getByRole("tabpanel", { name: "History" });
  await expect(history.getByText("No earlier versions")).toBeVisible();
  await page.getByRole("link", { name: "Price increases" }).first().click();
  await page.getByPlaceholder("Search increases…").fill(`ZZ ${book.code} 5%`);
  await page
    .getByRole("row")
    .filter({ hasText: `ZZ ${book.code} 5%` })
    .click();
  await expect(page).toHaveURL(new RegExp(`/price-increases/${increase.id}$`));
  await page.getByRole("button", { name: "Apply increase" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apply increase" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`book=${book.code}`));
  await expect(page.getByRole("textbox", { name: "ZZ 32 ECT All orders" })).toHaveValue("105");
  await page.getByRole("tab", { name: "History" }).click();
  await expect(history).toContainText(`Price increase: ZZ ${book.code} 5%`);
});

test("a customer increase raises a customer's spec prices, prints notices, and undoes", async ({
  page,
  request,
}) => {
  // A long flow over several screens: give a cold dev server time.
  test.slow();
  const customer = await newCustomerWithSpec(request);
  const name = `ZZ increase ${customer.code}`;
  await openIncreases(page);

  await page.getByRole("button", { name: "Customer increase" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New customer increase" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("textbox", { name: "Default increase" }).fill("10");
  await dialog.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/price-increases\/\d+$/);
  const url = page.url();
  increasesToUndo.push(Number(url.split("/").pop()));
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  // Add the customer, then give them a different % — a reason is required.
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await page.keyboard.press("Escape");
  const row = page.getByRole("row").filter({ hasText: customer.code });
  await expect(row).toBeVisible();
  await row.getByRole("textbox", { name: `Increase for ${customer.name}` }).fill("12");
  await expect(page.getByText("1 customer needs a reason")).toBeVisible();
  const saveDraft = page.getByRole("button", { name: "Save draft" });
  await expect(saveDraft).toBeDisabled();
  await row.getByRole("textbox", { name: `Reason for ${customer.name}` }).fill("ZZ volume deal");
  await expect(page.getByText("1 customer needs a reason")).toBeHidden();
  await saveDraft.click();
  await expect(page.getByText("Draft saved")).toBeVisible();

  // The impact check covers the customer and their approved spec.
  const impact = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Impact by customer" }) });
  const impactRow = impact.getByRole("row").filter({ hasText: customer.code });
  await expect(impactRow).toContainText("12%");
  await expect(impactRow.getByRole("cell").last()).toHaveText("1");
  await expect(page.getByText("Board cost increase", { exact: true })).toBeVisible();

  // The customer's notice states their % and the effective date, and prints.
  await page.getByRole("button", { name: "Notices" }).click();
  const notices = page.getByRole("dialog", { name: "Customer notices" });
  await expect(notices).toContainText("prices on your items will increase by 12%");
  await expect(notices).toContainText(customer.name);
  const popup = page.waitForEvent("popup");
  await notices.getByRole("button", { name: "Print", exact: true }).click();
  const letter = await popup;
  await expect(letter.locator("body")).toContainText("will increase by 12%");
  await letter.close();
  await page.keyboard.press("Escape");
  await expect(notices).toBeHidden();

  await page.getByRole("button", { name: "Apply increase" }).click();
  const apply = page.getByRole("dialog", { name: `Apply "${name}"?` });
  await expect(apply).toContainText("(1 specs)");
  await apply.getByRole("button", { name: "Apply increase" }).click();
  await expect(apply).toBeHidden();
  await expect(page.getByText("Price increase applied")).toBeVisible();

  // The spec's break prices went up 12%.
  await page.goto(`/specs/${customer.specNo}`);
  const breaks = page.getByRole("table").filter({ hasText: "Price each" });
  await expect(breaks.getByRole("row").filter({ hasText: "500+" })).toContainText("$2.24");
  await expect(breaks.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$1.68");

  // Undo puts them back.
  await page.goto(url);
  await page.getByRole("button", { name: "Undo" }).click();
  const undo = page.getByRole("dialog", { name: `Undo "${name}"?` });
  await undo.getByRole("button", { name: "Undo increase" }).click();
  await expect(undo).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply increase" })).toBeVisible();
  await page.goto(`/specs/${customer.specNo}`);
  await expect(breaks.getByRole("row").filter({ hasText: "500+" })).toContainText("$2.00");
  await expect(breaks.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$1.50");
});
