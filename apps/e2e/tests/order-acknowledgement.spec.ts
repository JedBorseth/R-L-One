import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";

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
    email: "zz.office@example.com",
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

/** The acknowledgement's own line at its foot, naming its order (and no longer number). */
const names = (orderNo: number) =>
  new RegExp(`RL Packaging · Order acknowledgement ${orderNo}(?!\\d)`);

test("acknowledges an order: asks for the PO, then prints it and marks it sent", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  await expect(
    page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
  ).toBeVisible();
  await expect(page.getByText("Not sent")).toBeVisible();

  // No PO yet: the acknowledgement asks for it.
  await page.getByRole("link", { name: "Order acknowledgement" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}/acknowledgement$`));
  const first = await downloadPdf(page);
  expect(first.fileName).toBe(`Order acknowledgement ${orderNo}.pdf`);
  const doc = first.text;
  expect(doc).toContain(`ZZ Ack ${code}`);
  expect(doc).toContain("9 ZZ Box Lane");
  expect(doc).toContain("Please send your PO number");
  expect(doc).toContain("Net 30 · F.O.B. our plant");
  expect(doc).toContain("ZZ shipper");
  expect(doc).toContain("2,000");
  expect(doc).toContain("1,500.00");
  expect(doc).toContain("ZZ print plates");
  expect(doc).toContain("One-time, billed on the first invoice");
  // 2,000 x 0.75 + 180 of plates; taxes extra; the over/under note.
  expect(doc).toContain("1,680.00");
  expect(doc).toContain("extra as applicable");
  expect(doc).toMatch(/Quantities may run [\d.]+% over or under/);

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
  const withPo = (await downloadPdf(page)).text;
  expect(withPo).toContain(`PO-${code}`);
  expect(withPo).not.toContain("Please send your PO number");
  // Print prints the PDF once the viewer has it.
  await expect(page.getByTitle("Order acknowledgement PDF")).toBeVisible();

  // An email that doesn't go out (the browser tests have no mail keys) leaves it to be sent.
  await page.getByRole("button", { name: "Email it" }).click();
  const email = page.getByRole("dialog", { name: `Email acknowledgement ${orderNo}` });
  await expect(email.getByRole("textbox", { name: "Subject" })).toHaveValue(
    `Order acknowledgement ${orderNo}, PO PO-${code}`,
  );
  await expect(email.getByTitle(`Preview of acknowledgement ${orderNo}`)).toBeVisible();
  await email.getByRole("textbox", { name: "To", exact: true }).fill("zz.buyer@example.com");
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await email.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.buyer@example.com",
  );
  await expect(page.getByText(/^Not sent yet\./)).toBeVisible();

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

  // A price changed since is plain on the order, and the next one says it is revised.
  const { lines } = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getSalesOrder", {
    orderNo,
  });
  await rpc(request, "updateOrderLine", { lineId: lines[0]?.id, price: 0.8 });
  await page.reload();
  const changed = page.getByRole("region", { name: "Changed since the acknowledgement" });
  await expect(changed).toContainText("Line 1 price: 0.800, was 0.750");
  await changed.getByRole("link", { name: "Send revised acknowledgement" }).click();
  const revised = squashed((await downloadPdf(page)).text);
  expect(revised.toLowerCase()).toContain("revisedorderacknowledgement");
  expect(revised).toContain(squashed("Line 1 price: 0.800, was 0.750"));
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
  const { text } = await downloadPdf(page);
  expect(text).toContain("Our quote");
  expect(text).toContain(quote.reference);
  expect(text).toContain(`PO-${code}`);
});

test("prints acknowledgements for a range of orders and marks them all sent", async ({
  page,
  request,
}) => {
  const first = await newOrder(request);
  const second = await newOrder(request);
  const [low, high] = [first.orderNo, second.orderNo].sort((a, b) => a - b) as [number, number];

  await page.goto("/orders");
  await page.getByRole("link", { name: "Print acknowledgements" }).click();
  await expect(page).toHaveURL(/\/orders\/acknowledgements$/);
  await page.getByLabel("From order no.").fill(String(low));
  await page.getByLabel("To order no.").fill(String(high));
  await page.getByRole("button", { name: "Show acknowledgements" }).click();
  await expect(page).toHaveURL(new RegExp(`fromNo=${low}.*toNo=${high}`));

  // Other agents' orders may fall between the two; ours are both there, each from a new page.
  const batch = await downloadPdf(page);
  const pageOf = (orderNo: number) => batch.pages.findIndex((p) => names(orderNo).test(p));
  expect(pageOf(low)).toBeGreaterThanOrEqual(0);
  expect(pageOf(high)).toBeGreaterThan(pageOf(low));
  await page.getByRole("button", { name: "Mark all sent" }).click();
  await expect(page.getByText(/^\d+ acknowledgements marked sent$/)).toBeVisible();

  // Only those awaiting: none of ours is left.
  await page.getByLabel("Only those not sent yet, or changed since").check();
  await page.getByRole("button", { name: "Show acknowledgements" }).click();
  await expect(page).toHaveURL(/awaiting=true/);
  // Others' orders may still be waiting, and print; ours don't.
  const nothing = page.getByText("No orders are in this range.");
  const download = page.getByRole("link", { name: "Download PDF" });
  await expect(nothing.or(download)).toBeVisible({ timeout: 30_000 });
  if (await download.isVisible()) {
    const awaiting = (await downloadPdf(page)).text;
    expect(awaiting).not.toMatch(names(low));
    expect(awaiting).not.toMatch(names(high));
  }
});

test("emails the orders ticked in the order book, a cancelled one among them", async ({
  page,
  request,
}) => {
  const { code, orderNo, specNo } = await newOrder(request);
  const created = await rpc<Created>(request, "createOrderFromSpec", {
    specNo,
    quantity: 2000,
    price: 0.75,
    dueOn: businessDaysFromToday(15),
  });
  const cancelledNo = created.order.orderNo;
  await rpc(request, "cancelSalesOrder", { orderNo: cancelledNo });

  await page.goto("/orders?view=all&rep=all");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  for (const no of [orderNo, cancelledNo]) {
    await page.getByLabel(`Select order ${no}`).check({ timeout: 30_000 });
  }
  // Ticking opens nothing.
  await expect(page).toHaveURL(/\/orders\?/);
  await page
    .getByRole("toolbar", { name: "Selected orders" })
    .getByRole("button", { name: "Email acknowledgements" })
    .click();
  const email = page.getByRole("dialog", { name: `Email ZZ Ack ${code}` });
  await expect(email.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    "zz.office@example.com",
  );
  await expect(email.getByRole("textbox", { name: "Subject" })).toHaveValue(
    `Order acknowledgements ${orderNo}, ${cancelledNo}`,
  );
  await expect(email.getByRole("textbox", { name: "Message" })).toHaveValue(
    new RegExp(`- Order ${cancelledNo}, please send your PO number, cancelled`),
  );
  await expect(email.locator("iframe")).toBeVisible({ timeout: 30_000 });
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await email.getByRole("button", { name: "Cancel" }).click();

  // The attempt is on each order, and a cancelled one's can be emailed or marked sent there too.
  await page.goto(`/orders/${cancelledNo}/acknowledgement`);
  await expect(page.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.office@example.com",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("button", { name: "Email it" })).toBeVisible();
  await page.getByRole("button", { name: "Mark sent", exact: true }).click();
  await expect(page.getByText(/^Sent .+ by /)).toBeVisible();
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

  await page.goto(`/orders/${orderNo}/acknowledgement`);
  const reminder = page.getByRole("region", { name: "Send with this acknowledgement" });
  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(reminder.getByRole("link", { name: "ZZ artwork proof" })).toHaveAttribute(
    "href",
    "https://example.com/zz-proof.pdf",
  );
  await expect(reminder).toContainText("Sign and return");
  const { text } = await downloadPdf(page);
  expect(text).toContain("ENCLOSED");
  expect(text).toContain("ZZ artwork proof (line 1)");
});
