import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's invoice lookup (SERdeinvc, from Invoice/Credit Notes SOPe002) lists invoices
 * by part. Every record is a made-up ZZ one.
 */
test("a part's Invoices button lists the invoices with a line for it", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Part Buyer ${code}` });
  const partNo = `ZZ-${testCode()}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ invoiced shipper",
  });
  const withPart = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    // A part with no cost of its own needs one on the line.
    lines: [
      { partId: part.id, description: "ZZ invoiced shipper", quantity: 10, price: 3, costPrice: 1 },
    ],
  });
  const without = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ something else", quantity: 1, price: 5 }],
  });

  await page.goto(`/stock/${part.id}`);
  // The page's own button, not the sidebar's Invoices.
  await page.getByRole("main").getByRole("link", { name: "Invoices", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?part=${part.id}$`));
  await expect(page.getByRole("heading", { name: "By part" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: new RegExp(partNo) })).toBeVisible();

  // Only the invoice with a line for the part, though both are the customer's.
  await expect(page.getByRole("row").filter({ hasText: String(withPart.invoiceNo) })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: String(without.invoiceNo) })).toHaveCount(0);

  // Back to the whole register.
  await page.getByRole("link", { name: "Show all invoices" }).click();
  await expect(page).not.toHaveURL(/part=/);
  await expect(page.getByRole("heading", { name: "Register" })).toBeVisible();
});
