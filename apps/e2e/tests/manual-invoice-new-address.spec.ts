import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { chooseInvoiceCustomer } from "./invoice-helpers.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's manual invoice (PCKt007) has New beside the delivery address, which adds one
 * to the customer without leaving the invoice. Every record is a made-up ZZ one.
 */
test("adds a delivery address from the manual invoice, and invoices to it", async ({ page }) => {
  const code = testCode();
  await rpc(page.request, "createCustomer", {
    code,
    name: `ZZ Invoice Site ${code}`,
    addressLines: ["1 Test Lane"],
    postcode: "Z0Z 0Z0",
  });
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);

  // The customer has no delivery address yet, so there is none to pick.
  const deliveredTo = dialog.getByRole("combobox", { name: "Delivered to" });
  await expect(deliveredTo).toHaveCount(0);
  await dialog.getByRole("button", { name: "New address" }).click();
  const address = page.getByRole("dialog", { name: "New delivery address" });
  await address.getByLabel("Name", { exact: true }).fill("ZZ North Site");
  await address.getByLabel("City").fill("Northzed");
  await address.getByRole("button", { name: "Add address" }).click();
  await expect(address).toBeHidden();

  // Back on the invoice, with the new address picked.
  await expect(deliveredTo).toContainText("ZZ North Site");
  await dialog.getByLabel("Description, line 1").fill("ZZ delivered pallets");
  await dialog.getByLabel("Quantity, line 1").fill("1");
  await dialog.getByLabel("Price, line 1").fill("50");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page).toHaveURL(/invoice=7\d{5}/, { timeout: 15_000 });

  // The invoice went to the new address.
  const invoiceNo = Number(new URL(page.url()).searchParams.get("invoice"));
  const invoice = await rpc<{ deliveryAddress: { name: string; city: string } | null }>(
    page.request,
    "getInvoice",
    { invoiceNo },
  );
  expect(invoice.deliveryAddress).toMatchObject({ name: "ZZ North Site", city: "Northzed" });
});
