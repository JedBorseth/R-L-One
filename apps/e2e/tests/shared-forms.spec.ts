import { openCustomers } from "./customer-helpers.ts";
import { expect, test } from "./fixtures.ts";
import { manualInvoice, openManualInvoice } from "./invoice-helpers.ts";
import { taxedCustomer } from "./records.ts";
import { openDialog, press, rowWith } from "./screen.ts";

/** What every form and list shares, tried on one screen of each kind. */

test("a dialog asks before it throws away typing, and closes at once with none", async ({
  page,
}) => {
  await openCustomers(page);
  const dialog = await openDialog(page, "New customer", "New customer");
  const name = dialog.getByLabel("Name", { exact: true });
  await name.fill("ZZ Half typed");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog");
  await expect(discard).toContainText("Discard changes?");
  await press(discard, "Keep editing");
  await expect(name).toHaveValue("ZZ Half typed");

  // Put back as it was, there is nothing to lose.
  await name.fill("");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a date box takes a two-digit year, and list search ignores spaces around a paste", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms", { ratePct: 0 });
  const invoice = await manualInvoice(rpc, code);

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByLabel("Search").fill(`  ${code} `);
  await expect(rowWith(page, String(invoice.invoiceNo))).toBeVisible();

  await openManualInvoice(page);
  const date = page.getByRole("dialog", { name: "New manual invoice" }).getByLabel("Invoice date");
  await date.fill("11/30/2026");
  await date.blur();
  await expect(date).toHaveValue("11/30/26");
});
