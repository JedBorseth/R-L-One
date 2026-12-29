import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { printCount, rpc, stubPrint, testCode } from "./print-helpers.ts";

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
  await stubPrint(page);
  await page.goto(`/invoices/${no}`);
  // The invoice page splits the tax as the printed invoice does, then gives the total.
  await expect(page.getByText(`GST 5% (${taxCode})`)).toBeVisible();
  await expect(page.getByText("$65.00 on $1,300.00")).toBeVisible();
  await expect(page.getByText(`PST 7% (${taxCode})`)).toBeVisible();
  await expect(page.getByText("$91.00 on $1,300.00")).toBeVisible();
  await expect(page.getByText("Total tax", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Print manual invoice" }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${no}/print$`));

  const doc = page.getByRole("article", { name: `Invoice ${no}` });
  // The letterhead carries R&L Packaging's logo.
  await expect(doc.getByRole("img", { name: "R&L Packaging" })).toBeVisible();
  await expect(doc).toContainText(`ZZ Invoice ${code}`);
  await expect(doc).toContainText("1 ZZ Mill Road");
  await expect(doc).toContainText("Testville BC");
  await expect(doc).toContainText(`PO-${code}`);
  await expect(doc).toContainText("Net 30");
  await expect(doc).toContainText("per 1,000");
  // Goods 1,300.00; GST 5% 65.00 and PST 7% 91.00 on their own lines; 1,456.00 due.
  await expect(doc).toContainText("1,300.00");
  await expect(doc.locator("dt").filter({ hasText: "GST 5%" })).toBeVisible();
  await expect(doc.locator("dt").filter({ hasText: "PST 7%" })).toBeVisible();
  // Each line spells out the taxes its code charges.
  const cartons = doc.getByRole("row").filter({ hasText: "ZZ cartons" });
  await expect(cartons.getByRole("cell").nth(3)).toHaveText("GST 5% + PST 7%");
  await expect(doc).toContainText("65.00");
  await expect(doc).toContainText("91.00");
  await expect(doc).toContainText("1,456.00 CAD");
  await expect(doc).toContainText("GST registration no. ZZ0000 RT0001");
  await expect(doc).toContainText("has not been issued yet");

  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
  // Printing is not issuing.
  const after = await rpc<Invoice>(request, "getInvoice", { invoiceNo: no });
  expect(after.status).toBe("pending");

  // Once issued, it prints without the draft notice.
  await rpc(request, "issueInvoices", { invoiceNos: [no] });
  await page.reload();
  await expect(doc).toContainText("1,456.00 CAD");
  await expect(doc).not.toContainText("has not been issued yet");
});

test("prints a credit note and several documents in one run", async ({ page, request }) => {
  const { invoice } = await bcInvoice(request);
  await rpc(request, "issueInvoices", { invoiceNos: [invoice.invoiceNo] });
  const credit = await rpc<Invoice>(request, "createCreditNote", {
    invoiceNo: invoice.invoiceNo,
    narrative: "ZZ damaged in transit",
    lines: [{ invoiceLineId: invoice.lines[1]!.id, quantity: 1 }],
  });

  await page.goto(`/invoices/print?nos=${invoice.invoiceNo},${credit.invoiceNo}`);
  await expect(page.getByRole("heading", { name: "2 invoices and credit notes" })).toBeVisible();
  await expect(page.getByRole("article", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible();
  const note = page.getByRole("article", { name: `Credit note ${credit.invoiceNo}` });
  await expect(note).toContainText(`Against invoice ${invoice.invoiceNo}`);
  await expect(note).toContainText("ZZ damaged in transit");
  // 150.00 credited, with 7.50 GST and 10.50 PST: 168.00.
  await expect(note).toContainText("7.50");
  await expect(note).toContainText("10.50");
  await expect(note).toContainText("168.00 CAD");
  await expect(note).toContainText("Total credit");
});

test("prints without the browser's own date, title, address and page count", async ({
  page,
  request,
}) => {
  const { invoice } = await bcInvoice(request);
  await page.goto(`/invoices/${invoice.invoiceNo}/print`);
  await expect(page.getByRole("article", { name: `Invoice ${invoice.invoiceNo}` })).toBeVisible();
  // Chrome adds them where the page's margins are empty, so asking for them must add nothing.
  const pdf = (displayHeaderFooter: boolean) =>
    page.pdf({ preferCSSPageSize: true, displayHeaderFooter });
  const [asked, without] = [await pdf(true), await pdf(false)];
  expect(asked.length).toBe(without.length);
});
