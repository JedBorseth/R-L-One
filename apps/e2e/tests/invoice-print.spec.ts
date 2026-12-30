import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface Invoice {
  readonly invoiceNo: number;
  readonly status: string;
  readonly lines: ReadonlyArray<{ readonly id: number }>;
}

/** A ZZ customer in BC on a made-up GST + PST code, with a manual invoice of two lines. */
async function bcInvoice(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  const taxCode = `ZZGP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code: taxCode,
    description: "ZZ GST + PST",
    attributes: {
      ratePct: 12,
      components: [
        { name: "GST", ratePct: 5, registrationNo: "ZZ0000 RT0001" },
        { name: "PST", ratePct: 7, registrationNo: "ZZ-PST-0001" },
      ],
    },
  });
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Invoice ${code}`,
    addressLines: ["1 ZZ Mill Road"],
    city: "Testville",
    region: "BC",
    postcode: "V0V 0V0",
    paymentTerms: "Net 30",
    taxCode,
  });
  const invoice = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: `PO-${code}`,
    lines: [
      { description: "ZZ cartons", quantity: 2500, price: 400, priceUnitCode: "THO" },
      { description: "ZZ print plates", quantity: 2, price: 150 },
    ],
  });
  return { code, taxCode, invoice };
}

test("prints an invoice with GST and PST apart, and leaves it pending", async ({
  page,
  request,
}) => {
  const { code, taxCode, invoice } = await bcInvoice(request);
  const no = invoice.invoiceNo;
  await page.goto(`/invoices/${no}`);
  // The invoice page splits the tax as the printed invoice does, then gives the total.
  await expect(page.getByText(`GST 5% (${taxCode})`)).toBeVisible();
  await expect(page.getByText("$65.00 on $1,300.00")).toBeVisible();
  await expect(page.getByText(`PST 7% (${taxCode})`)).toBeVisible();
  await expect(page.getByText("$91.00 on $1,300.00")).toBeVisible();
  await expect(page.getByText("Total tax", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Print manual invoice" }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${no}/print$`));

  const pdf = await downloadPdf(page);
  // Named as the office files it: the customer's PO, the invoice and its date.
  expect(pdf.fileName).toMatch(
    new RegExp(`^PO-${code} - Invoice ${no} - \\d{4}-\\d{2}-\\d{2}\\.pdf$`),
  );
  const doc = pdf.text;
  expect(doc).toContain(`ZZ Invoice ${code}`);
  expect(doc).toContain("1 ZZ Mill Road");
  expect(doc).toContain("Testville BC");
  expect(doc).toContain(`PO-${code}`);
  expect(doc).toContain("Net 30");
  expect(doc).toContain("per 1,000");
  // Each line spells out the taxes its code charges.
  expect(between(doc, "ZZ cartons", "ZZ print plates")).toContain("GST 5% + PST 7%");
  // Goods 1,300.00; GST 5% 65.00 and PST 7% 91.00 on their own lines; 1,456.00 due.
  const totals = between(doc, "Goods", "Total due");
  expect(totals).toContain("1,300.00");
  expect(totals).toMatch(/GST 5% on 1,300.00 65.00/);
  expect(totals).toMatch(/PST 7% on 1,300.00 91.00/);
  expect(doc).toContain("1,456.00 CAD");
  expect(doc).toContain("GST registration no. ZZ0000 RT0001");
  expect(doc).toContain("HAS NOT BEEN ISSUED YET");
  // Print prints the PDF once the viewer has it.
  await expect(page.getByTitle(`Invoice ${no} PDF`)).toBeVisible();
  // Printing is not issuing.
  const after = await rpc<Invoice>(request, "getInvoice", { invoiceNo: no });
  expect(after.status).toBe("pending");

  // Once issued, it prints without the draft notice.
  await rpc(request, "issueInvoices", { invoiceNos: [no] });
  await page.reload();
  const issued = (await downloadPdf(page)).text;
  expect(issued).toContain("1,456.00 CAD");
  expect(issued).not.toContain("HAS NOT BEEN ISSUED YET");
});

test("prints a credit note and several documents in one run", async ({ page, request }) => {
  const { invoice } = await bcInvoice(request);
  await rpc(request, "issueInvoices", { invoiceNos: [invoice.invoiceNo] });
  const credit = await rpc<Invoice>(request, "createCreditNote", {
    invoiceNo: invoice.invoiceNo,
    narrative: "ZZ damaged in transit",
    goodsBack: "not_returned",
    lines: [{ invoiceLineId: invoice.lines[1]!.id, quantity: 1 }],
  });

  await page.goto(`/invoices/print?nos=${invoice.invoiceNo},${credit.invoiceNo}`);
  await expect(page.getByRole("heading", { name: "2 invoices and credit notes" })).toBeVisible();
  const pdf = await downloadPdf(page);
  expect(pdf.fileName).toBe(`Invoices and credits ${invoice.invoiceNo}, ${credit.invoiceNo}.pdf`);
  // Each starts a page of its own.
  expect(pdf.pages).toHaveLength(2);
  expect(pdf.pages[0]).toContain(`Invoice ${invoice.invoiceNo}`);
  const note = pdf.pages[1] ?? "";
  expect(note).toContain("CREDIT NOTE");
  expect(note).toContain(`Against invoice ${invoice.invoiceNo}`);
  expect(note).toContain("ZZ damaged in transit");
  // 150.00 credited, with 7.50 GST and 10.50 PST: 168.00.
  expect(note).toContain("7.50");
  expect(note).toContain("10.50");
  expect(note).toContain("168.00 CAD");
  expect(note).toContain("Total credit");
});

test("holds an invoice for the signed BOL, then prints the two as one PDF", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { code, despatchNo } = await delivery(request, testDate(), { lat: 49.1, lng: -122.3 });
  const taxCode = `ZZX${code.slice(-5)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code: taxCode,
    description: "ZZ no tax",
    attributes: { ratePct: 0 },
  });
  await rpc(request, "updateCustomer", { code, taxCode });
  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "getDespatch", { despatchNo });

  await page.goto(`/customers/${code}?tab=details`);
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /^Edit ZZ Print/ });
  await sheet.getByLabel("Signed BOL required to invoice").check();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByText(/wants the signed BOL with the invoice/)).toBeVisible();
  await page.goto(`/invoices/${invoiceNo}/print`);
  const alone = await downloadPdf(page);
  await expect(page.getByRole("checkbox", { name: "With signed BOL" })).toBeHidden();

  // Any PDF will do for the scan: the invoice's own.
  await rpc(request, "uploadProofOfDelivery", {
    despatchNo,
    fileName: "zz-signed-bol.pdf",
    contentType: "application/pdf",
    data: Buffer.from(alone.bytes).toString("base64"),
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await page.reload();
  await page.getByRole("checkbox", { name: "With signed BOL" }).check();
  await expect(page).toHaveURL(/signedBol=/);
  await expect
    .poll(async () => (await downloadPdf(page)).pages.length, { timeout: 60_000 })
    .toBe(alone.pages.length * 2);

  // In a batch each signed BOL comes after its own invoice, and one without is named.
  const second = await delivery(request, testDate(), { lat: 49.1, lng: -122.3 });
  const other = await rpc<{ invoiceNo: number }>(request, "getDespatch", {
    despatchNo: second.despatchNo,
  });
  await page.goto(`/invoices/print?nos=${invoiceNo},${other.invoiceNo}`);
  await page.getByRole("checkbox", { name: "With signed BOLs" }).check();
  await expect(
    page.getByText(`No signed BOL to send with invoice ${other.invoiceNo}:`),
  ).toBeVisible();
  await expect
    .poll(async () => (await downloadPdf(page)).pages.length, { timeout: 60_000 })
    .toBe(alone.pages.length * 2 + 1);
  const batch = await downloadPdf(page);
  expect(batch.pages.at(-2)).toContain(`Invoice ${invoiceNo}`);
  expect(batch.pages.at(-1)).toContain(`Invoice ${other.invoiceNo}`);

  // Emailed, the two always go together to this customer.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Email invoice" }).click();
  const email = page.getByRole("dialog", { name: `Email invoice ${invoiceNo}` });
  const withBol = email.getByRole("checkbox", { name: /^With signed BOL/ });
  await expect(withBol).toBeChecked();
  await expect(withBol).toBeDisabled();
  // It goes under the name it downloads as.
  await expect(email).toContainText(alone.fileName);
});
