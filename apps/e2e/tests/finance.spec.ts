import * as NodeFs from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * Finance routines: amending an issued invoice (PCKs025), the invoice export file (PCKs013),
 * credit-check overrides (PCKs017) and the accounting calendar with period end (UTLm009,
 * UTLm009a, SOPs010). Every record is a made-up ZZ one.
 */

interface Invoice {
  readonly invoiceNo: number;
  readonly total: number;
}

/** An issued manual invoice for a new ZZ customer: 100 at 2.00, zero-rated. */
async function issuedInvoice(request: APIRequestContext) {
  const code = testCode();
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Finance ${code}`, taxCode: tax.code });
  const invoice = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: "ZZ-PO-OLD",
    lines: [{ description: "ZZ finance boxes", quantity: 100, price: 2, costPrice: 1 }],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoice.invoiceNo] });
  return { code, invoiceNo: invoice.invoiceNo };
}

test("amends an issued invoice with a reason and shows who changed what", async ({
  page,
  request,
}) => {
  const { invoiceNo } = await issuedInvoice(request);

  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Amend", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Amend invoice ${invoiceNo}` });
  await dialog.getByLabel("Quantity, line 1").fill("80");
  await dialog.getByLabel("Price, line 1").fill("2.5");
  await dialog.getByLabel("Customer PO").fill("ZZ-PO-NEW");
  // No reason, no amendment.
  await dialog.getByRole("button", { name: "Save amendment" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why");
  await dialog.getByLabel("Reason for the amendment").fill("ZZ price agreed after issue");
  await dialog.getByRole("button", { name: "Save amendment" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await expect(page.getByText("Amendments", { exact: true })).toBeVisible();
  const priceRow = page.getByRole("row").filter({ hasText: "Price, line 1" });
  await expect(priceRow).toContainText("2.5");
  await expect(priceRow).toContainText("ZZ price agreed after issue");
  const quantityRow = page.getByRole("row").filter({ hasText: "Quantity, line 1" });
  await expect(quantityRow).toContainText("100");
  await expect(quantityRow).toContainText("80");
  await expect(page.getByRole("row").filter({ hasText: "ZZ-PO-NEW" }).first()).toBeVisible();

  // Posted, it is corrected by a credit note: Amend goes.
  await rpc(request, "markInvoicesPosted", { invoiceNos: [invoiceNo], postingRef: "ZZ-E2E" });
  await page.reload();
  await expect(page.getByRole("button", { name: "Raise credit note" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("downloads the invoice lines as a CSV file", async ({ page, request }) => {
  const { code, invoiceNo } = await issuedInvoice(request);

  await page.goto("/finance/export");
  await expect(page.getByRole("heading", { name: "Invoice export" })).toBeVisible();
  // Enabled once the page has hydrated: the file is made in the browser.
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeEnabled();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^invoice-lines-.*\.csv$/);
  const csv = await NodeFs.readFile(await download.path(), "utf8");
  expect(csv).toContain("Invoice No,Type,Status,Invoice Date");
  const row = csv.split("\r\n").find((line) => line.startsWith(`${invoiceNo},`));
  expect(row).toContain(code);
  expect(row).toContain("ZZ finance boxes");
  expect(row).toContain("ZZ-PO-OLD");
});

test("an invoice posted by mistake is put back, with a reason that is kept", async ({
  page,
  request,
}) => {
  const { invoiceNo } = await issuedInvoice(request);
  await rpc(request, "markInvoicesPosted", { invoiceNos: [invoiceNo], postingRef: "ZZ-OOPS" });

  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Undo posting" }).click();
  const dialog = page.getByRole("dialog", { name: /^Undo posting/ });
  await dialog.getByRole("button", { name: "Undo posting" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why");
  await dialog.getByLabel("Reason").fill("ZZ wrong batch");
  await dialog.getByRole("button", { name: "Undo posting" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // Issued again: it can be amended, and says what happened.
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ wrong batch" })).toContainText("Status");
});

test("an invoice amended after its export is listed until QuickBooks is corrected", async ({
  page,
  request,
}) => {
  const { code, invoiceNo } = await issuedInvoice(request);
  const amend = (customerPo: string) =>
    rpc(request, "amendIssuedInvoice", { invoiceNo, reason: "ZZ PO came late", customerPo });

  await page.goto("/finance/export");
  const download = page.getByRole("button", { name: "Download CSV" });
  await expect(download).toBeEnabled();
  await expect(page.getByLabel("Note these as given to accounting")).toBeChecked();
  const downloading = page.waitForEvent("download");
  await download.click();
  await downloading;
  await amend("ZZ-PO-LATE");

  await page.goto("/invoices?view=corrected");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Search").fill(code);
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText(String(invoiceNo));

  await page.goto(`/invoices/${invoiceNo}`);
  const corrected = page.getByRole("button", { name: "Corrected in QuickBooks" });
  await expect(
    page.getByRole("note").filter({ hasText: "after accounting was given" }),
  ).toBeVisible({ timeout: 20_000 });
  await corrected.click();
  await expect(corrected).toHaveCount(0);
});

test("lists void numbers with why, for the auditor", async ({ page, request }) => {
  const { code } = await issuedInvoice(request);
  const { invoiceNo } = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ typed twice", quantity: 1, price: 5, costPrice: 1 }],
  });
  await rpc(request, "voidInvoice", { invoiceNo, reason: "ZZ typed twice by mistake" });

  await page.goto("/finance/export");
  const row = page
    .getByRole("table", { name: "Void numbers" })
    .getByRole("row")
    .filter({ hasText: String(invoiceNo) });
  await expect(row).toContainText("ZZ typed twice by mistake", { timeout: 20_000 });
});

test("a credit override lets one order through for an account on stop", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ On stop ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ override carton",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    blankWidth16ths: 293,
    blankLength16ths: 736,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  await rpc(request, "updateCustomer", { code, creditStatus: "on_stop" });
  const order = { specNo: spec.specNo, quantity: 500, price: 2, dueOn: businessDaysFromToday(10) };

  await page.goto(`/finance/credit-overrides?customer=${code}`);
  await expect(page.getByRole("heading", { name: "Credit overrides" })).toBeVisible();
  await expect(page.getByText("No credit overrides.")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Add override" }).click();
  const dialog = page.getByRole("dialog", { name: "Add credit override" });
  await dialog.getByLabel("Reason").fill("ZZ cheque received");
  await dialog.getByRole("button", { name: "Add override" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: "ZZ cheque received" });
  await expect(row).toContainText("Open");
  await expect(row).toContainText("One order");

  // The order goes through once and uses the override up.
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", order);
  await page.reload();
  await expect(row).toContainText("Used");
  await expect(row.getByRole("link", { name: String(created.order.orderNo) })).toBeVisible();
});

interface Period {
  readonly yearNo: number;
  readonly periodNo: number;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** "April 2010": a calendar month's name, as the screen says it. */
const monthName = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * A closed period takes no document dated in it, and other specs run on the same stack: so the
 * years made here are long past, and nothing is made or closed on a stack (staging) whose open
 * period has caught up with today. A run leaves the open period in the past.
 */
test("makes the calendar, closes a period and opens it again", async ({ page, request }) => {
  const readCalendar = () =>
    rpc<{
      years: ReadonlyArray<{ yearNo: number; periods: ReadonlyArray<Period> }>;
      current: Period | null;
      nextYearNo: number | null;
    }>(request, "getAccountingCalendar", null);
  /** The open period and those after it. */
  const openPeriods = ({ years, current }: Awaited<ReturnType<typeof readCalendar>>) =>
    years
      .flatMap((y) => y.periods)
      .filter((p) => current !== null && p.startsOn >= current.startsOn);
  const calendar = await readCalendar();
  test.skip(
    calendar.current !== null && calendar.current.endsOn >= businessDaysFromToday(0),
    "Closing a period here would close the one today is in",
  );

  await page.goto("/finance/calendar");
  await expect(page.getByRole("heading", { name: "Accounting periods" })).toBeVisible();
  if (calendar.years.length === 0) {
    await page.getByRole("button", { name: "Create the first year" }).click();
    const dialog = page.getByRole("dialog", { name: "New account year" });
    await dialog.getByLabel("Account year number").fill("1011");
    await dialog.getByLabel("Begins").fill("2010-04-01");
    // Nothing closes unless it is chosen, and then the months are named and agreed to.
    await expect(dialog.getByTestId("closes-nothing")).toContainText("No period is closed");
    await expect(dialog.getByRole("button", { name: "Save year" })).toBeVisible();
    await dialog.getByRole("combobox", { name: "First open period" }).click();
    await page.getByRole("option", { name: "June 2010" }).click();
    const closes = dialog.getByRole("alert", { name: "Periods this closes" });
    await expect(closes).toContainText("Saving this closes 2 periods: April 2010, May 2010.");
    await dialog.getByRole("button", { name: "Save and close 2 periods" }).click();
    await expect(dialog.getByText("Type CLOSE to agree to closing")).toBeVisible();
    await dialog.getByLabel("Type CLOSE to agree").fill("close");
    await dialog.getByRole("button", { name: "Save and close 2 periods" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "Account year 1011" })).toBeVisible();
    await expect(page.getByTestId("current-period")).toContainText("June 2010");
  }
  // Update Accounting Calendar: the next year, so the current period can always close.
  if (openPeriods(await readCalendar()).length < 3) {
    const next = calendar.years.length === 0 ? 1112 : calendar.nextYearNo!;
    // A year can't be deleted, so it is named with its first and last day before it is made.
    const create = page.getByRole("button", { name: `Create next year (${next})` });
    const ask = page.getByRole("alertdialog", { name: `Create account year ${next}?` });
    await create.click();
    await expect(ask).toContainText(/It runs from \d\d\/\d\d\/\d\d to \d\d\/\d\d\/\d\d/);
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toBeHidden();
    await expect(page.getByRole("heading", { name: `Account year ${next}` })).toHaveCount(0);
    await create.click();
    // A double click makes one year, not two.
    await ask.getByRole("button", { name: `Create year ${next}` }).dblclick();
    await expect(ask).toBeHidden();
    await expect(page.getByRole("heading", { name: `Account year ${next}` })).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Create next year (${next + 101})` }),
    ).toBeEnabled();
    await expect(page.getByRole("heading", { name: `Account year ${next + 101}` })).toHaveCount(0);
  }
  const [open, , afterwards] = openPeriods(await readCalendar());
  test.skip(
    !open || !afterwards || afterwards.endsOn >= businessDaysFromToday(0),
    "Closing two periods here would close the one today is in",
  );

  // Period end, with an invoice still to issue: the list of what to finish says so.
  const customerCode = testCode();
  // An invoice needs a tax code to be issued.
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", {
    code: customerCode,
    name: `ZZ Period ${customerCode}`,
    taxCode: tax.code,
  });
  const pending = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode,
    invoiceDate: open!.endsOn,
    lines: [{ description: "ZZ late boxes", quantity: 1, price: 5 }],
  });
  await page.reload();
  const current = page.getByTestId("current-period");
  await expect(current).toBeVisible();
  await expect(page.getByTestId("month-end-list")).toContainText(
    /[1-9][\d,]* pending sales invoice/,
  );
  const before = (await current.locator(".font-mono").first().textContent()) ?? "";
  await page.getByRole("button", { name: `Close ${monthName(open!.startsOn)}` }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(`Close ${monthName(open!.startsOn)}?`);
  // The pending invoice raised above would go into the next period: said before closing.
  await expect(confirm.getByTestId("pending-warning")).toContainText("still pending");
  await confirm.getByRole("button", { name: "Close period" }).click();
  await expect(confirm).toBeHidden();
  await expect(current.locator(".font-mono").first()).not.toHaveText(before);
  await expect(page.getByRole("row").filter({ hasText: before }).first()).toContainText("Closed");

  // Its date is in the closed month: the invoice is issued dated today, said before it is saved.
  await page.goto(`/invoices/${pending.invoiceNo}`);
  await page.getByRole("button", { name: "Issue", exact: true }).click({ timeout: 30_000 });
  const issue = page.getByRole("dialog", { name: "Issue 1 document?" });
  const moved = issue.getByRole("status", { name: "Dated in a closed month" });
  await expect(moved).toContainText(`Invoice ${pending.invoiceNo} is dated`);
  await expect(moved).toContainText("in a closed month, so it is issued dated");
  // A date typed in the closed month is refused, with the first one allowed.
  await issue.getByLabel("Invoice date").fill(open!.endsOn);
  await expect(issue.getByText("whose figures can't change: use")).toBeVisible();
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue.getByText("is in a closed accounting period")).toBeVisible();
  // One after the last account year has no period to go in, and the dialog says what to do.
  const noPeriod = issue.getByRole("status", { name: "No accounting period" });
  const lastDay = (await readCalendar()).years.at(-1)!.periods.at(-1)!.endsOn;
  await issue.getByLabel("Invoice date").fill(lastDay);
  await expect(noPeriod).toHaveCount(0);
  await issue.getByLabel("Invoice date").fill(addDays(lastDay, 1));
  await expect(noPeriod).toContainText(
    `There is no accounting period for ${monthName(addDays(lastDay, 1))}: create next year in`,
  );
  // Tab goes past its link, as from any other date.
  const toPeriods = noPeriod.getByRole("link", { name: "Accounting periods" });
  await expect(toPeriods).toBeVisible();
  await expect(toPeriods).toHaveAttribute("tabindex", "-1");
  // Years further on, next year alone is not enough.
  const farYear = Number(lastDay.slice(0, 4)) + 4;
  await issue.getByLabel("Invoice date").fill(`${farYear}-01-15`);
  await expect(noPeriod).toContainText(
    `Account years up to ${farYear} are needed: create them in Accounting periods`,
  );
  await issue.getByLabel("Invoice date").fill("");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden({ timeout: 15_000 });
  const issued = await rpc<{ status: string; invoiceDate: string }>(request, "getInvoice", {
    invoiceNo: pending.invoiceNo,
  });
  expect(issued.status).toBe("issued");
  expect(issued.invoiceDate > open!.endsOn).toBe(true);

  await page.goto("/finance/calendar");
  await expect(current).toBeVisible({ timeout: 30_000 });
  // A colleague closes the period while this confirmation is open: it closes nothing more.
  const label = (await current.locator(".font-mono").first().textContent()) ?? "";
  const second = (await readCalendar()).current!;
  const { yearNo, periodNo } = second;
  await page.getByRole("button", { name: `Close ${monthName(second.startsOn)}` }).click();
  await expect(confirm).toContainText(`Close ${monthName(second.startsOn)}?`);
  await rpc(request, "closeAccountingPeriod", { yearNo, periodNo });
  await expect(page.locator('[data-testid="current-period"] .font-mono').first()).not.toHaveText(
    label,
    { timeout: 25_000 },
  );
  const after = await page
    .locator('[data-testid="current-period"] .font-mono')
    .first()
    .textContent();
  await expect(confirm).toContainText(`Close ${monthName(second.startsOn)}?`);
  await confirm.getByRole("button", { name: "Close period" }).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(current.locator(".font-mono").first()).toHaveText(after ?? "");

  // An Admin opens the last one closed again, with a reason, which the page keeps.
  await page.getByRole("button", { name: `Reopen ${monthName(second.startsOn)}` }).click();
  const reopen = page.getByRole("dialog", { name: `Reopen ${monthName(second.startsOn)}?` });
  await reopen.getByRole("button", { name: "Reopen period" }).click();
  await expect(reopen.getByRole("alert")).toContainText("Say why");
  const why = `ZZ late freight bill ${customerCode}`;
  await reopen.getByLabel("Why it is opened again").fill(why);
  await reopen.getByRole("button", { name: "Reopen period" }).click();
  await expect(reopen).toBeHidden({ timeout: 15_000 });
  await expect(current.locator(".font-mono").first()).toHaveText(label);
  await expect(page.getByRole("row").filter({ hasText: why })).toContainText("Reopened");
});

test("adds up a period's sales tax, an invoice of two lines once", async ({ page, request }) => {
  const code = testCode();
  const tax = await newTaxCode(request, 5);
  await rpc(request, "createCustomer", { code, name: `ZZ Tax ${code}`, taxCode: tax.code });
  const invoice = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    lines: [
      { description: "ZZ boxes", quantity: 100, price: 2, costPrice: 1 },
      { description: "ZZ plates", quantity: 1, price: 100 },
    ],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoice.invoiceNo] });

  const today = businessDaysFromToday(0);
  await page.goto(`/finance/sales-tax?from=${today}&to=${today}`);
  await expect(page.getByRole("heading", { name: "Sales tax", level: 1 })).toBeVisible();
  // The tax code is this test's own, so its row is this invoice alone: 5% of $300, not of $600.
  const row = page.getByRole("row").filter({ hasText: tax.code });
  await expect(row).toContainText("$300.00", { timeout: 20_000 });
  await expect(row).toContainText("$15.00");
});

test("shows what each rep sold and their commission, plates left out", async ({
  page,
  request,
}) => {
  const code = testCode();
  const rep = `R${code.slice(-7)}`;
  const tax = await newTaxCode(request, 0);
  await rpc(request, "upsertReferenceCode", {
    kind: "rep",
    code: rep,
    description: `ZZ Rep ${rep}`,
  });
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Rep sales ${code}`,
    taxCode: tax.code,
    repCode: rep,
  });
  const { invoiceNo } = await rpc<Invoice>(request, "createManualInvoice", {
    customerCode: code,
    lines: [
      { description: "ZZ rep boxes", quantity: 100, price: 12 },
      { description: "ZZ print plates", quantity: 1, price: 300 },
    ],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.locator("main")).toContainText(`ZZ Rep ${rep}`);

  await page.goto("/setup/codes?kind=rep");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page
    .getByRole("row")
    .filter({ hasText: `ZZ Rep ${rep}` })
    .getByRole("button", { name: "Edit" })
    .click();
  await page.getByLabel("Commission %").fill("5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: `ZZ Rep ${rep}` })).toContainText(
    "Commission 5%",
  );

  await page.goto("/reports/sales-by-rep");
  const totals = page
    .getByRole("table", { name: "Sales by rep", exact: true })
    .getByRole("row")
    .filter({ hasText: `ZZ Rep ${rep}` });
  await expect(totals).toContainText("$1,500.00", { timeout: 20_000 });
  await expect(totals).toContainText("$1,200.00");
  await expect(totals).toContainText("5%");
  await expect(totals).toContainText("$60.00");
  await totals.getByRole("link", { name: `ZZ Rep ${rep}` }).click();
  const invoices = page.getByRole("table", { name: "Invoices", exact: true });
  await expect(invoices.getByRole("row").filter({ hasText: String(invoiceNo) })).toContainText(
    'ZZ print plates (word "plate")',
  );
});
