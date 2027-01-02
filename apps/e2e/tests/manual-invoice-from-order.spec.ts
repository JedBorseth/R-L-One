import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { testCode } from "./print-helpers.ts";

test.setTimeout(90_000);

interface Created {
  readonly order: { readonly orderNo: number };
}

/** A ZZ customer with an open order for 2,000 at 0.75 (PO ZZPO-…) and a 180.00 plate charge. */
async function newOrder(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({
    code,
    name: `ZZ Bill Ahead ${code}`,
    addressLines: ["9 ZZ Box Lane"],
    postcode: "V0V 0V0",
  });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ shipper",
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 2000, priceEach: 0.75 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 2000,
    price: 0.75,
    dueOn: businessDaysFromToday(15),
    customerPo: `ZZPO-${code}`,
  });
  const orderNo = created.order.orderNo;
  await rpc.setOrderCharges({
    orderNo,
    charges: [{ description: "ZZ print plates", value: 180 }],
  });
  return { code, orderNo };
}

test("fills a manual invoice from an open order and bills its lines ahead of shipping", async ({
  page,
  rpc,
}) => {
  const { code, orderNo } = await newOrder(rpc);
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();

  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);

  // The order picker lists the customer's open order with its PO and value left to invoice.
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  const option = page.getByRole("option", { name: new RegExp(`^${orderNo}`) });
  await expect(option).toContainText(`ZZPO-${code}`);
  await expect(option).toContainText("1,680.00");
  await option.click();

  // It fills the PO and a line per order line and charge, saying where each came from.
  await expect(dialog.getByLabel("Customer PO")).toHaveValue(`ZZPO-${code}`);
  await expect(dialog.getByTestId("from-order-0")).toContainText(
    `Order line ${orderNo}/1 · 2,000 left to invoice`,
  );
  await expect(dialog.getByTestId("from-order-1")).toContainText(`Charge on order ${orderNo}`);
  await expect(dialog.getByLabel("Quantity, line 1")).toHaveValue("2000");

  // More than is left is refused before it is sent.
  await dialog.getByLabel("Quantity, line 1").fill("2500");
  await dialog.getByRole("button", { name: /invoice$/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("2,000 left to invoice");

  // Bill 800 of the boxes and the plates: 800 x 0.75 + 180.
  await dialog.getByLabel("Quantity, line 1").fill("800");
  await dialog.getByLabel("Slip no., line 1").fill(`ZZ-SLIP-${code}`);
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("780.00");
  await dialog.getByRole("button", { name: /invoice$/ }).click();
  await expect(dialog).toBeHidden();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /^Manual invoice \d+/ })).toBeVisible();
  await expect(sheet.getByText("ZZ print plates")).toBeVisible();
  await expect(sheet.getByText(`ZZ-SLIP-${code}`)).toBeVisible();

  // The order now counts them invoiced: the line shows what was billed ahead.
  await page.goto(`/orders/${orderNo}`);
  await expect(page.locator('td[data-col="billedAheadQty"]')).toHaveText("800");
});

test("a refused manual invoice shows why on a laptop, and again after scrolling away", async ({
  page,
  rpc,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { code, orderNo } = await newOrder(rpc);
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  await page.getByRole("option", { name: new RegExp(`^${orderNo}`) }).click();

  // The form is longer than the window, and its buttons stay in sight under it.
  const create = dialog.getByRole("button", { name: /invoice$/ });
  const refusal = dialog.getByRole("alert").filter({ hasText: "2,000 left to invoice" });
  await dialog.getByLabel("Quantity, line 1").fill("2500");
  await create.click();
  await expect(refusal).toBeInViewport({ ratio: 1 });

  // Pressed again from the top of the form, with nothing changed.
  const top = dialog.getByLabel("Invoice date");
  await top.scrollIntoViewIfNeeded();
  await expect(refusal).not.toBeInViewport();
  await create.click();
  await expect(refusal).toBeInViewport({ ratio: 1 });

  // Changed, it goes; refused again, it is back in sight.
  await dialog.getByLabel("Quantity, line 1").fill("2600");
  await expect(refusal).toHaveCount(0);
  await top.scrollIntoViewIfNeeded();
  await create.click();
  await expect(refusal).toBeInViewport({ ratio: 1 });
});
