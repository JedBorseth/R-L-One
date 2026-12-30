import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { chooseInvoiceCustomer, pickInvoiceLineItem } from "./invoice-helpers.ts";
import { rpc } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
// Loads the invoice register (a year of invoices) on a shared dev stack.
test.setTimeout(60_000);

test("bills a charge item on a manual invoice, charged to its income account", async ({ page }) => {
  const accountCode = testCode("IA");
  const chargeCode = testCode("CH");

  // Accounting adds an income account and a charge item that uses it.
  await page.goto("/setup/codes?kind=income_account");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Code tables");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(accountCode);
  await page.getByLabel("Description").fill("ZZ tariff income");
  await page.getByRole("button", { name: "Save" }).click();
  // The row whose Code is the account. On a database with no income account yet (CI's), this one
  // becomes the default, and every row of the table below then reads "The default (<code>)".
  const accountRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: accountCode, exact: true }) });
  await expect(accountRow).toContainText("ZZ tariff income");

  // Pallets charged go to it from now on, until another is picked. Its description shows only
  // when it is the one picked: "The default (<code>)" has the code too.
  const picked = `${accountCode} · ZZ tariff income`;
  const pallets = page.getByRole("combobox", { name: "Income account for Pallets charged" });
  await pallets.click();
  await page.getByRole("option", { name: picked }).click();
  await expect(pallets).toContainText(picked);
  await page.reload();
  await expect(pallets).toContainText(picked, { timeout: 20_000 });
  await pallets.click();
  await page.getByRole("option", { name: /^The default/ }).click();
  await expect(pallets).toContainText("The default");

  // What supplies in stock are held in: typed, and saved on leaving the box.
  const supplies = page.getByLabel("Stock account for Other supplies in stock");
  await supplies.fill(accountCode);
  await supplies.press("Enter");
  // Saved, the box starts again from what the server has.
  await expect
    .poll(async () => {
      const rules = await rpc<ReadonlyArray<{ appliesTo: string; assetAccount: string }>>(
        page.request,
        "listIncomeAccountRules",
        null,
      );
      return rules.find((r) => r.appliesTo === "supplies")?.assetAccount;
    })
    .toBe(accountCode);

  await page.goto("/setup/codes?kind=charge_type");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(chargeCode);
  await page.getByLabel("Description").fill("ZZ tariff charge");
  await page.getByRole("combobox", { name: "Income account" }).click();
  await page.getByRole("option", { name: `${accountCode} · ZZ tariff income` }).click();
  await page.getByLabel("Usual price").fill("12.50");
  await page.getByRole("checkbox", { name: "Earns no commission" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  const chargeRow = page.getByRole("row").filter({ hasText: chargeCode });
  await expect(chargeRow).toContainText("$12.50");
  await expect(chargeRow).toContainText(`Account ${accountCode}`);
  await expect(chargeRow).toContainText("No commission");

  // Picking it on a manual invoice line fills the line and its account.
  const customer = testCode();
  await rpc(page.request, "createCustomer", {
    code: customer,
    name: `ZZ Charge Item ${customer}`,
    addressLines: ["1 Test Lane"],
    postcode: "Z0Z 0Z0",
  });
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, customer);

  await pickInvoiceLineItem(page, dialog, chargeCode);
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ tariff charge");
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("12.5");
  await expect(dialog.getByRole("combobox", { name: "Income account, line 1" })).toContainText(
    accountCode,
  );
  await dialog.getByLabel("Quantity, line 1").fill("2");
  // The made-up customer has no tax code.
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("25.00");

  await dialog.getByRole("button", { name: /^(Raise|Create) invoice$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /^Manual invoice \d+/ })).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByText("ZZ tariff charge")).toBeVisible();
  // Staff see the account the line is charged to; the printed invoice never shows it.
  await expect(sheet.getByRole("columnheader", { name: "Account" })).toBeVisible();
  await expect(sheet.getByRole("row").filter({ hasText: "ZZ tariff charge" })).toContainText(
    accountCode,
  );
});
