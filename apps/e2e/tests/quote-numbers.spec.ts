import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newQuote, openQuote, rpc } from "./quotes-helpers.ts";

/**
 * Quote numbers are the customer's three letters + one shared sequence (CPP0001, AWP0002,
 * CPP0003). The letters are the customer's quote code, set in the customer editor.
 */

test.use({ storageState: STAFF_STATE });

/**
 * Letters no other customer uses, for `customer`. Other tests' customers take codes
 * suggested from "ZZ Quotes ...", which start with Z, so a random code that doesn't is
 * claimed through the API (proving it is free) and given back for the test to type.
 */
const freeCode = async (request: Parameters<typeof newCustomer>[0], customer: string) => {
  for (let i = 0; i < 50; i++) {
    const code = Array.from(
      { length: 3 },
      () => "ABCDEFGHIJKLMNOPQRSTUVWY"[Math.floor(Math.random() * 24)],
    ).join("");
    try {
      await rpc(request, "updateCustomer", { code: customer, quoteCode: code });
    } catch {
      continue;
    }
    await rpc(request, "updateCustomer", { code: customer, quoteCode: null });
    return code;
  }
  throw new Error("No free quote code found");
};

test("a customer's quote code starts its quote numbers", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const spare = await newCustomer(request);
  const code = await freeCode(request, customer.code);

  await page.goto(`/customers/${customer.code}`);
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: new RegExp(`Edit ${customer.name}`) });
  const field = sheet.getByLabel("Quote code (3 letters)");

  // Checked as typed: three letters, never XXX.
  await field.fill("xxx");
  await expect(field).toHaveValue("XXX");
  await field.blur();
  await expect(sheet.getByText("XXX is kept for quotes with no customer")).toBeVisible();
  await field.fill(code.toLowerCase());
  await expect(field).toHaveValue(code);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("Customer saved")).toBeVisible();

  // The quote shows the letters + the shared number, padded to four digits.
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ numbered",
  });
  expect(quote.reference).toBe(`${code}${String(quote.quoteNo).padStart(4, "0")}`);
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
  await other.getByLabel("Quote code (3 letters)").fill(code);
  await other.getByRole("button", { name: "Save" }).click();
  await expect(
    other.getByText(`${code} is already on ${customer.code}'s quotes: pick other letters`),
  ).toBeVisible();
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

  const code = await rpc<string>(request, "suggestQuoteCode", { code: customer.code });
  const number = quote.reference.slice(3);
  await expect(
    page.getByRole("heading", { level: 1, name: `Quote ${code}${number}` }),
  ).toBeVisible();
});
