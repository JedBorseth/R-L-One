import { expect, test } from "./fixtures.ts";
import { testCode } from "./print-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's invoice lookup (SERdeinvc, from Invoice/Credit Notes SOPe002) lists invoices
 * by part. Every record is a made-up ZZ one.
 */
test("a part's Invoices button lists the invoices with a line for it", async ({ page, rpc }) => {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Part Buyer ${code}` });
  const partNo = `ZZ-${testCode()}`;
  const part = await rpc.createPart({
    kind: "other",
    partNo,
    description: "ZZ invoiced shipper",
  });
  const withPart = await rpc.createManualInvoice({
    customerCode: code,
    // A part with no cost of its own needs one on the line.
    lines: [
      { partId: part.id, description: "ZZ invoiced shipper", quantity: 10, price: 3, costPrice: 1 },
    ],
  });
  const without = await rpc.createManualInvoice({
    customerCode: code,
    lines: [{ description: "ZZ something else", quantity: 1, price: 5 }],
  });

  await page.goto(`/stock/${part.id}`);
  // The page's own button, not the sidebar's Invoices.
  await page.getByRole("main").getByRole("link", { name: "Invoices", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?part=${part.id}$`));
  await expect(page.getByRole("heading", { name: "By part" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(partNo) })).toBeVisible();

  // Only the invoice with a line for the part, though both are the customer's.
  await expect(page.getByRole("row").filter({ hasText: String(withPart.invoiceNo) })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: String(without.invoiceNo) })).toHaveCount(0);

  // Back to the whole register.
  await page.getByRole("link", { name: "Show all invoices" }).click();
  await expect(page).not.toHaveURL(/part=/);
  await expect(page.getByRole("heading", { name: "Register" })).toBeVisible();
});
