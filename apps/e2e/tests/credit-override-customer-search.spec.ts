import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's Override Credit Check (PCKs017) finds the customer through its customer
 * search and shows the name beside the code. Every record is a made-up ZZ one.
 */
test("a credit override's customer is found by name, not typed as a code", async ({
  page,
  request,
}) => {
  const code = testCode();
  const name = `ZZ Stopped ${code}`;
  await rpc(request, "createCustomer", { code, name });
  await rpc(request, "updateCustomer", { code, creditStatus: "on_stop" });

  await page.goto("/finance/credit-overrides");
  await expect(page.getByRole("heading", { name: "Credit overrides" })).toBeVisible();
  // The list has loaded, so the page is live.
  await expect(
    page.getByRole("table").or(page.getByText("No credit overrides.")).first(),
  ).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Add override" }).click();
  const dialog = page.getByRole("dialog", { name: "Add credit override" });

  // Nothing is chosen yet, and the override can't be added without a customer.
  const customer = dialog.getByRole("combobox", { name: "Customer" });
  await expect(customer).toContainText("Choose a customer");
  await dialog.getByLabel("Reason").fill(`ZZ paid ${code}`);
  await dialog.getByRole("button", { name: "Add override" }).click();
  await expect(dialog.getByText("Choose the customer.")).toBeVisible();

  // Found by its name; the dialog then shows the name and the code.
  await customer.click();
  await page.getByPlaceholder("Search customer name or code…").fill(name);
  await page.getByRole("option", { name: new RegExp(code) }).click();
  await expect(customer).toContainText(name);
  await expect(customer).toContainText(code);

  await dialog.getByRole("button", { name: "Add override" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: `ZZ paid ${code}` });
  await expect(row).toContainText(name);
  await expect(row).toContainText("Open");
});
