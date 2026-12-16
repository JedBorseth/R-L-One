import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { printCount, rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface Created {
  readonly order: { readonly orderNo: number };
}

/** A ZZ customer with an address and terms, and an order for 2,000 at 0.75 with no PO. */
async function newOrder(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Ack ${code}`,
    addressLines: ["9 ZZ Box Lane"],
    city: "Testville",
    region: "BC",
    postcode: "V0V 0V0",
    paymentTerms: "Net 30",
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shipper",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 2000, priceEach: 0.75 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const dueOn = businessDaysFromToday(15);
  const created = await rpc<Created>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 2000,
    price: 0.75,
    dueOn,
  });
  const orderNo = created.order.orderNo;
  await rpc(request, "setOrderCharges", {
    orderNo,
    charges: [{ description: "ZZ print plates", value: 180 }],
  });
  return { code, orderNo, specNo: spec.specNo };
}

test("acknowledges an order: asks for the PO, then prints it and marks it sent", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await newOrder(request);
  await stubPrint(page);
  await page.goto(`/orders/${orderNo}`);
  await expect(
    page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
  ).toBeVisible();
  await expect(page.getByText("Not sent")).toBeVisible();

  // No PO yet: the acknowledgement asks for it.
  await page.getByRole("link", { name: "Order acknowledgement" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}/acknowledgement$`));
  const doc = page.getByRole("article", { name: `Order acknowledgement ${orderNo}` });
  await expect(doc).toContainText(`ZZ Ack ${code}`);
  await expect(doc).toContainText("9 ZZ Box Lane");
  await expect(doc).toContainText("Please send your PO number");
  await expect(doc).toContainText("Net 30 · F.O.B. our plant");
  await expect(doc).toContainText("ZZ shipper");
  await expect(doc).toContainText("2,000");
  await expect(doc).toContainText("1,500.00");
  await expect(doc).toContainText("ZZ print plates");
  await expect(doc).toContainText("One-time, billed on the first invoice");
  // 2,000 x 0.75 + 180 of plates; taxes extra; the over/under note.
  await expect(doc).toContainText("1,680.00");
  await expect(doc).toContainText("extra as applicable");
  await expect(doc).toContainText(/Quantities may run [\d.]+% over or under/);

  // Their PO arrives: edit it on the order.
  await page
    .getByRole("link", { name: `Order ${orderNo}` })
    .first()
    .click();
  await page.getByRole("button", { name: "Edit customer PO" }).click();
  const dialog = page.getByRole("dialog", { name: `Customer PO for order ${orderNo}` });
  await dialog.getByRole("textbox", { name: "Customer PO" }).fill(`PO-${code}`);
  await dialog.getByRole("button", { name: "Save PO" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`PO-${code}`).first()).toBeVisible();

  await page.getByRole("link", { name: "Order acknowledgement" }).click();
  await expect(doc).toContainText(`PO-${code}`);
  await expect(doc).not.toContainText("Please send your PO number");

  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
  await page.getByRole("button", { name: "Mark sent", exact: true }).click();
  await expect(page.getByText(`Acknowledgement for order ${orderNo} marked sent`)).toBeVisible();
  await expect(page.getByText(/^Sent .+ by /)).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark sent again" })).toBeVisible();

  await page
    .getByRole("link", { name: `Order ${orderNo}` })
    .first()
    .click();
  await expect(page.getByText(/^Sent /)).toBeVisible();
  await expect(page.getByRole("link", { name: "Acknowledgement" })).toBeVisible();
});

test("an order from a quote names our quote on the acknowledgement", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Ack Quote ${code}` });
  const quote = await rpc<{ quoteNo: number; reference: string }>(request, "createQuote", {
    quoteType: "partition",
    customerCode: code,
    title: "ZZ ack quote",
  });
  const converted = await rpc<{ salesOrderNo: number | null }>(request, "convertQuote", {
    quoteNo: quote.quoteNo,
    order: { breakSeq: 1, customerOrderRef: `PO-${code}` },
  });
  const orderNo = converted.salesOrderNo;
  expect(orderNo).not.toBeNull();
  await page.goto(`/orders/${orderNo}/acknowledgement`);
  const doc = page.getByRole("article", { name: `Order acknowledgement ${orderNo}` });
  await expect(doc).toContainText("Our quote");
  await expect(doc).toContainText(quote.reference);
  await expect(doc).toContainText(`PO-${code}`);
});

test("prints acknowledgements for a range of orders and marks them all sent", async ({
  page,
  request,
}) => {
  const first = await newOrder(request);
  const second = await newOrder(request);
  const [low, high] = [first.orderNo, second.orderNo].sort((a, b) => a - b) as [number, number];
  await stubPrint(page);

  await page.goto("/orders");
  await page.getByRole("link", { name: "Print acknowledgements" }).click();
  await expect(page).toHaveURL(/\/orders\/acknowledgements$/);
  await page.getByLabel("From order no.").fill(String(low));
  await page.getByLabel("To order no.").fill(String(high));
  await page.getByRole("button", { name: "Show acknowledgements" }).click();
  await expect(page).toHaveURL(new RegExp(`fromNo=${low}.*toNo=${high}`));

  // Other agents' orders may fall between the two; ours are both there.
  await expect(page.getByRole("article", { name: `Order acknowledgement ${low}` })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("article", { name: `Order acknowledgement ${high}` })).toBeVisible();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
  await page.getByRole("button", { name: "Mark all sent" }).click();
  await expect(page.getByText(/^\d+ acknowledgements marked sent$/)).toBeVisible();

  // Only those awaiting: none of ours is left.
  await page.getByLabel("Only those not sent yet, or changed since").check();
  await page.getByRole("button", { name: "Show acknowledgements" }).click();
  await expect(page).toHaveURL(/awaiting=true/);
  await expect(page.getByRole("article", { name: `Order acknowledgement ${low}` })).toHaveCount(0);
  await expect(page.getByRole("article", { name: `Order acknowledgement ${high}` })).toHaveCount(0);
});

test("lists the spec documents to send with the acknowledgement, and prints them enclosed", async ({
  page,
  request,
}) => {
  const { specNo, orderNo } = await newOrder(request);
  await rpc(request, "addSpecDocument", {
    specNo,
    reference: "ZZ artwork proof",
    url: "https://example.com/zz-proof.pdf",
    notes: "Sign and return",
    remindOnAcknowledgement: true,
  });
  await rpc(request, "addSpecDocument", { specNo, reference: "ZZ internal costing" });

  await page.goto(`/orders/${orderNo}/acknowledgement`);
  const reminder = page.getByRole("region", { name: "Send with this acknowledgement" });
  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(reminder.getByRole("link", { name: "ZZ artwork proof" })).toHaveAttribute(
    "href",
    "https://example.com/zz-proof.pdf",
  );
  await expect(reminder).toContainText("Sign and return");
  await expect(reminder).not.toContainText("ZZ internal costing");
  const doc = page.getByRole("article", { name: `Order acknowledgement ${orderNo}` });
  await expect(doc).toContainText("Enclosed");
  await expect(doc).toContainText("ZZ artwork proof (line 1)");
  await expect(doc).not.toContainText("ZZ internal costing");
});
