import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newQuote, openQuote, rpc } from "./quotes-helpers.ts";

/**
 * Item numbers are the customer's letters + that customer's own count from 1000, with a
 * decimal for each later version: CPP1000, CPP1000.1. A quote takes the number its item will
 * have. The letters are set in the customer editor.
 */

test.use({ storageState: STAFF_STATE });

/**
 * Letters no other customer uses, for `customer`. Other tests' customers take codes
 * suggested from "ZZ Quotes ...", which start with Z, so random letters that don't are
 * claimed through the API (proving it is free) and given back for the test to type.
 */
const freeLetters = async (request: Parameters<typeof newCustomer>[0], customer: string) => {
  for (let i = 0; i < 50; i++) {
    const code = Array.from(
      { length: 3 },
      () => "ABCDEFGHIJKLMNOPQRSTUVWY"[Math.floor(Math.random() * 24)],
    ).join("");
    try {
      await rpc(request, "updateCustomer", { code: customer, itemPrefix: code });
    } catch {
      continue;
    }
    await rpc(request, "updateCustomer", { code: customer, itemPrefix: null });
    return code;
  }
  throw new Error("No free item letters found");
};

test("a customer's letters start its quote and item numbers", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const spare = await newCustomer(request);
  const code = await freeLetters(request, customer.code);

  await page.goto(`/customers/${customer.code}`);
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: new RegExp(`Edit ${customer.name}`) });
  const field = sheet.getByLabel("Item letters (2 to 5)");

  // Checked as typed: two to five letters, never XXX.
  await field.fill("xxx");
  await expect(field).toHaveValue("XXX");
  await field.blur();
  await expect(sheet.getByText("XXX is kept for quotes with no customer")).toBeVisible();
  await field.fill(code.toLowerCase());
  await expect(field).toHaveValue(code);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("Customer saved")).toBeVisible();

  // Its first quote is the letters + 1000, whatever other customers are up to.
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ numbered",
  });
  expect(quote.reference).toBe(`${code}1000`);
  await openQuote(page, quote);

  await page.goto("/quotes");
  await page.getByRole("textbox", { name: "Search" }).fill(quote.reference);
  await expect(page.getByRole("row").filter({ hasText: quote.reference })).toContainText(
    customer.name,
  );

  // Another customer can't take letters that are on this customer's quotes.
  await page.goto(`/customers/${spare.code}`);
  await page.getByRole("button", { name: "Edit" }).click();
  const other = page.getByRole("dialog", { name: new RegExp(`Edit ${spare.name}`) });
  await other.getByLabel("Item letters (2 to 5)").fill(code);
  await other.getByRole("button", { name: "Save" }).click();
  await expect(
    other.getByText(`${code} is already on ${customer.code}'s item numbers: pick other letters`),
  ).toBeVisible();
});

test("an item keeps its quote's number and gains a decimal for each version", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ numbered item",
  });
  // A divider pad is one piece, so it converts to one item (a partition of long and short
  // pieces becomes a kit with an item per piece).
  await rpc(request, "saveQuote", { quoteNo: quote.quoteNo, inputs: { cellType: "PAD" } });
  await openQuote(page, quote);
  await page.getByRole("button", { name: "Convert to order" }).click();
  const dialog = page.getByRole("dialog", { name: `Convert quote ${quote.reference} to an item` });
  await dialog.getByRole("button", { name: "Create item and order" }).click();
  await expect(dialog).toHaveCount(0);

  // The item is the quote's number, at its own address.
  const item = page
    .getByText(`Converted to item ${quote.reference}`)
    .getByRole("link", { name: quote.reference });
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/specs/${quote.reference}$`));
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText(quote.reference);

  await page.getByRole("button", { name: "New version" }).click();
  const raise = page.getByRole("dialog");
  await raise.getByLabel("Reason").fill("ZZ customer wants it deeper");
  await raise.getByRole("button", { name: "Raise version" }).click();
  await expect(raise).toBeHidden();
  await expect(heading).toContainText(`${quote.reference}.1`);

  // The next thing made for the customer is the next number, quoted or not.
  const next = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer.code,
    description: "ZZ unquoted item",
  });
  expect(next.specNo).toBe(quote.reference.replace(/1000$/, "1001"));

  // A version's number, as printed on paperwork, opens it.
  await page.goto(`/specs/${quote.reference}.1`);
  await expect(heading).toContainText(`${quote.reference}.1`);
});

test("a quote with no customer is XXX until one is picked", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const quote = await newQuote(request, { quoteType: "partition" });
  expect(quote.reference).toMatch(/^XXX\d{4,}$/);
  await openQuote(page, quote);

  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer.code);
  await page.getByRole("option", { name: new RegExp(customer.code) }).click();
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeDisabled();

  const code = await rpc<string>(request, "suggestItemPrefix", { code: customer.code });
  await expect(page.getByRole("heading", { level: 1, name: `Quote ${code}1000` })).toBeVisible();
});
