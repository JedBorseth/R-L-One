import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openManualInvoice } from "./invoice-helpers.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** What every form and list shares, tried on one screen of each kind. */

test("a dialog asks before it throws away typing, and closes at once with none", async ({
  page,
}) => {
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  const name = dialog.getByLabel("Name", { exact: true });
  await name.fill("ZZ Half typed");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("Discard changes?");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(name).toHaveValue("ZZ Half typed");

  // Put back as it was, there is nothing to lose.
  await name.fill("");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a date box takes a two-digit year, and list search ignores spaces around a paste", async ({
  page,
  request,
}) => {
  const code = testCode();
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Forms ${code}`, taxCode: tax.code });
  const invoice = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 1, costPrice: 1 }],
  });

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByLabel("Search").fill(`  ${code} `);
  await expect(page.getByRole("row").filter({ hasText: String(invoice.invoiceNo) })).toBeVisible();

  await openManualInvoice(page);
  const date = page.getByRole("dialog", { name: "New manual invoice" }).getByLabel("Invoice date");
  // As the browser leaves it when 26 is typed for the year.
  await date.fill("0026-11-30");
  await date.blur();
  await expect(date).toHaveValue("2026-11-30");
});
