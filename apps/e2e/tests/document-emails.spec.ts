import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Emailing invoices and purchase orders from their pages and, several at once, from their lists,
 * and a supplier quote request (docs/email.md, "Documents staff email"). The browser tests run without the mail keys, so the whole path runs, nothing goes
 * out, and nothing is recorded as sent. The acknowledgement, the pickup notice, the signed BOL
 * and the price letter are in order-acknowledgement, delivery-problems, invoice-print and
 * price-increases. ZZ data only.
 */

test("emails an invoice to the contact marked for it, after a look at the PDF", async ({
  page,
  request,
}) => {
  const code = testCode();
  const taxCode = `ZZE${code.slice(-5)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code: taxCode,
    description: "ZZ no tax",
    attributes: { ratePct: 0 },
  });
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Email ${code}`,
    email: "zz.office@example.com",
    taxCode,
  });
  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: `PO-${code}`,
    lines: [{ description: "ZZ cartons", quantity: 10, price: 4 }],
  });

  await page.goto(`/customers/${code}`);
  await page.getByRole("button", { name: "Add contact" }).first().click();
  const contact = page.getByRole("dialog", { name: "Add contact" });
  await contact.getByLabel("First name").fill("Zed");
  await contact.getByLabel("Last name").fill("Zzpayable");
  await contact.getByLabel("Email", { exact: true }).fill("zz.payable@example.com");
  await contact.getByRole("checkbox", { name: "Invoices and credit notes" }).check();
  await contact.getByRole("button", { name: "Add contact" }).click();
  await expect(contact).toBeHidden();
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await expect(page.getByRole("row").filter({ hasText: "Zzpayable" })).toContainText("Invoices");

  // A draft is not for the customer yet.
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("link", { name: "Print manual invoice" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Email invoice" })).toHaveCount(0);
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await page.reload();
  await page.getByRole("button", { name: "Email invoice" }).click();
  const email = page.getByRole("dialog", { name: `Email invoice ${invoiceNo}` });
  await expect(email.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    "zz.payable@example.com",
  );
  await expect(email).toContainText("Zed Zzpayable: marked for this on the contact");
  await expect(email).toContainText("It goes from orders@rlpackaging.ca. You get a copy at");
  await expect(email.getByRole("textbox", { name: "Subject" })).toHaveValue(
    `Invoice ${invoiceNo}, PO PO-${code}`,
  );
  await expect(email.getByRole("textbox", { name: "Message" })).toHaveValue(
    new RegExp(`Attached is invoice ${invoiceNo}, dated`),
  );
  await expect(email.getByTitle(`Preview of invoice ${invoiceNo}`)).toBeVisible({
    timeout: 30_000,
  });

  // Named as it downloads: their PO, the number and the date.
  await expect(email.getByText(/^PO-.+\.pdf$/)).toHaveText(
    new RegExp(`^PO-${code} - Invoice ${invoiceNo} - \\d{4}-\\d{2}-\\d{2}\\.pdf$`),
  );

  await email.getByRole("button", { name: "Send email" }).click();
  const notSent = email.getByRole("alert");
  await expect(notSent).toContainText("Not sent: email isn't set up here");
  await expect(notSent).toContainText("Nothing was recorded as sent");
  await email.getByRole("button", { name: "Cancel" }).click();
  await expect(email).toBeHidden();
  await expect(page.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.payable@example.com",
  );
});

test("emails a PO to its supplier with the files ticked", async ({ page, request }) => {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: `ZZ Supplier ${supplierCode}`,
    poEmail: "zz.pos@example.com",
  });
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [{ description: "ZZ tape", quantity: 2, price: 3 }],
  });
  const upload = await request.post(
    `/files/attachments?kind=purchaseOrder&key=${poNo}&fileName=zz-label.pdf`,
    {
      data: Buffer.from("%PDF-1.4\n% ZZ label\n"),
      headers: { "content-type": "application/pdf" },
    },
  );
  expect(upload.status(), await upload.text()).toBeLessThan(300);

  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Email supplier" }).click({ timeout: 30_000 });
  const email = page.getByRole("dialog", { name: `Email PO ${poNo}` });
  await expect(email.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    "zz.pos@example.com",
  );
  // A sundry PO's files may be RL's own, so none goes until it is ticked.
  const file = email.getByRole("checkbox", { name: "zz-label.pdf" });
  await expect(file).not.toBeChecked();
  await file.check();
  await expect(email.getByRole("textbox", { name: "Message" })).toHaveValue(
    /With it: zz-label\.pdf\./,
  );
  await expect(email.getByTitle(`Preview of PO ${poNo}`)).toBeVisible({ timeout: 30_000 });
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await email.getByRole("button", { name: "Cancel" }).click();

  // It didn't go: still to send, not locked, and the attempt is kept.
  await expect(page.getByText("Not sent yet.")).toBeVisible();
  await expect(page.getByRole("status", { name: "Locked" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.pos@example.com",
  );
});

test("emails the invoices picked in the register, one email for each customer", async ({
  page,
  request,
}) => {
  const code = testCode();
  const taxCode = `ZZE${code.slice(-5)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code: taxCode,
    description: "ZZ no tax",
    attributes: { ratePct: 0 },
  });
  const customers = [`${code}A`, `${code}B`] as const;
  const invoiceNos: Array<number> = [];
  for (const customerCode of customers) {
    await rpc(request, "createCustomer", {
      code: customerCode,
      name: `ZZ Batch ${customerCode}`,
      email: `${customerCode.toLowerCase()}@example.com`,
      taxCode,
    });
    for (const price of customerCode === customers[0] ? [1, 2] : [3]) {
      const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
        customerCode,
        customerPo: `PO-${code}`,
        lines: [{ description: "ZZ cartons", quantity: 10, price }],
      });
      invoiceNos.push(invoiceNo);
    }
  }
  await rpc(request, "issueInvoices", { invoiceNos });
  const [first, second] = invoiceNos as [number, number, number];

  await page.goto("/invoices?view=post");
  await page.getByRole("textbox", { name: "Search" }).fill(`PO-${code}`);
  for (const no of invoiceNos) {
    await page.getByLabel(`Select invoice ${no}`).check({ timeout: 30_000 });
  }
  const bar = page.getByRole("toolbar", { name: "Selected invoices" });
  await bar.getByRole("button", { name: "Email" }).click();

  // The list's order says whose comes first; each customer's has only their own.
  const two = page.getByRole("dialog", { name: `Email ZZ Batch ${customers[0]}` });
  const one = page.getByRole("dialog", { name: /^Email (manual )?invoice \d+$/ });
  await expect(two.or(one)).toContainText("Email 1 of 2");
  if (await one.isVisible()) await one.getByRole("button", { name: "Skip" }).click();
  await expect(two.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    `${customers[0].toLowerCase()}@example.com`,
  );
  await expect(two.getByRole("textbox", { name: "Message" })).toHaveValue(
    new RegExp(`invoice ${first}, dated`),
  );
  await two.getByRole("checkbox", { name: `Invoice ${second}` }).uncheck();
  await expect(two.getByRole("textbox", { name: "Subject" })).toHaveValue(
    `Invoice ${first}, PO PO-${code}`,
  );
  await two.getByRole("checkbox", { name: `Invoice ${second}` }).check();
  await expect(two.locator("iframe")).toBeVisible({ timeout: 30_000 });
  await two.getByRole("button", { name: "Send email" }).click();
  await expect(two.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await two.getByRole("button", { name: "Stop here" }).click();
  await expect(two).toBeHidden();
  await expect(page.getByText("0 of 2 emails sent, 2 not sent")).toBeVisible();

  // The attempt is on each of the customer's invoices.
  await page.goto(`/invoices/${second}`);
  await expect(page.getByRole("list", { name: "Emails" })).toContainText("Email not sent", {
    timeout: 30_000,
  });
});

test("emails the POs picked in the list to their supplier in one email", async ({
  page,
  request,
}) => {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: `ZZ Supplier ${supplierCode}`,
    poEmail: "zz.pos@example.com",
  });
  const poNos: Array<number> = [];
  for (const quantity of [1, 2]) {
    const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
      type: "sundry",
      supplierCode,
      lines: [{ description: "ZZ tape", quantity, price: 3 }],
    });
    poNos.push(poNo);
  }

  await page.goto("/purchasing");
  await page.getByRole("textbox", { name: "Search" }).fill(supplierCode);
  for (const no of poNos) {
    await page.getByLabel(`Select PO ${no}`).check({ timeout: 30_000 });
  }
  // Ticking opens nothing.
  await expect(page).toHaveURL(/\/purchasing(\?|$)/);
  await page
    .getByRole("toolbar", { name: "Selected purchase orders" })
    .getByRole("button", { name: "Email suppliers" })
    .click();
  const email = page.getByRole("dialog", { name: `Email ZZ Supplier ${supplierCode}` });
  await expect(email.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    "zz.pos@example.com",
  );
  await expect(email.getByRole("textbox", { name: "Message" })).toHaveValue(
    /Attached are our 2 purchase orders, in one PDF/,
  );
  await expect(email.locator("iframe")).toBeVisible({ timeout: 30_000 });
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Not sent: email isn't set up here");
  await email.getByRole("button", { name: "Cancel" }).click();

  await page.goto(`/purchasing/${poNos[0]}`);
  await expect(page.getByRole("list", { name: "Emails" })).toContainText("Email not sent", {
    timeout: 30_000,
  });
  await expect(page.getByText("Not sent yet.")).toBeVisible();
});

test("emails a supplier a quote request, its text in the email", async ({ page, request }) => {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: `ZZ Mill ${supplierCode}`,
    email: "zz.mill@example.com",
  });
  const { requestNo } = await rpc<{ requestNo: number }>(request, "createSupplierRequest", {
    supplierCode,
    description: "ZZ odd board",
    breaks: [{ quantity: 20, unitCode: "MSF" }],
  });
  await page.goto(`/purchasing/supplier-requests/${requestNo}`);
  await page.getByRole("button", { name: "Email supplier" }).click({ timeout: 30_000 });
  const email = page.getByRole("dialog", { name: `Email quote request ${requestNo}` });
  await expect(email.getByRole("textbox", { name: "To", exact: true })).toHaveValue(
    "zz.mill@example.com",
  );
  await expect(email.getByRole("textbox", { name: "Message" })).toHaveValue(
    /Please quote for: ZZ odd board/,
  );
  await email.getByRole("button", { name: "Send email" }).click();
  await expect(email.getByRole("alert")).toContainText("Nothing was recorded as sent");
  await email.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Not sent yet")).toBeVisible();
  await expect(page.getByRole("list", { name: "Emails" })).toContainText(
    "Email not sent: zz.mill@example.com",
  );
});
