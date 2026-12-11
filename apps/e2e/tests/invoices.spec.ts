import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });
// Each test loads a year of invoices on a shared dev stack; allow for a busy server.
test.setTimeout(60_000);

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(Math.random() * 36)
    .toString(36)
    .toUpperCase()}`;

/** Calls one staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: String(Date.now()), tag, payload, headers: [] },
  });
  const body = await response.text();
  const [message] = JSON.parse(body) as Array<{
    exit?: { _tag: string; value?: unknown };
  }>;
  expect(message?.exit?._tag, `${tag}: ${body}`).toBe("Success");
  return message?.exit?.value as A;
}

/** A fresh ZZ customer with two manual invoices to issue. */
async function makeInvoices(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Invoice Test ${code}`,
    addressLines: ["1 Test Lane", "Testville"],
    postcode: "Z0Z 0Z0",
  });
  const invoiceNos: Array<number> = [];
  for (const [i, price] of [0.55, 0.62].entries()) {
    const invoice = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
      customerCode: code,
      customerPo: `ZZPO-${code}-${i}`,
      lines: [
        { description: "ZZ test carton", quantity: 1000, price },
        { description: "ZZ test tooling", quantity: 1, price: 50 },
      ],
    });
    invoiceNos.push(invoice.invoiceNo);
  }
  return { code, invoiceNos };
}

/** Opens the register and narrows it to one customer through the search box. */
async function openRegister(page: Page, search: string, path = "/invoices") {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
  // The list renders in the browser only: once the table shows, React has hydrated.
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Search").fill(search);
}

const rowOf = (page: Page, invoiceNo: number) =>
  page.getByRole("row").filter({ hasText: String(invoiceNo) });

test("shows headline figures, the monthly chart and the register", async ({ page }) => {
  await page.goto("/invoices");
  await expect(page.getByText("To issue").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Awaiting Sage posting")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invoiced by month" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /All/ })).toHaveAttribute("data-state", "active");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
});

test("opens an invoice in a side sheet, with no way to send it to the customer", async ({
  page,
}) => {
  const { code, invoiceNos } = await makeInvoices(page.request);
  const [first] = invoiceNos as [number, number];
  await openRegister(page, code);
  await expect(page.getByRole("row").filter({ hasText: code })).toHaveCount(2);

  await rowOf(page, first).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: `Manual invoice ${first}` })).toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByText("Bill to")).toBeVisible();
  await expect(sheet.getByText("1 Test Lane")).toBeVisible();
  await expect(sheet.getByText("ZZ test carton")).toBeVisible();
  await expect(sheet.getByText("Waiting on accounting")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /email|send/i })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`invoice=${first}`));

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).not.toHaveURL(/invoice=/);
});

test("issues a batch, then marks it posted to Sage", async ({ page }) => {
  const { code, invoiceNos } = await makeInvoices(page.request);
  await openRegister(page, code);

  for (const no of invoiceNos) await page.getByLabel(`Select invoice ${no}`).check();
  const bar = page.getByRole("toolbar", { name: "Selected invoices" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: /Issue/ }).click();

  const confirm = page.getByRole("dialog");
  await expect(confirm.getByRole("heading", { name: "Issue 2 documents?" })).toBeVisible();
  await confirm.getByRole("button", { name: "Issue" }).click();
  await expect(confirm).toBeHidden({ timeout: 15_000 });
  for (const no of invoiceNos) await expect(rowOf(page, no)).toContainText("Issued");
  await expect(bar).toBeHidden();

  for (const no of invoiceNos) await page.getByLabel(`Select invoice ${no}`).check();
  await bar.getByRole("button", { name: /Mark posted/ }).click();
  await confirm.getByLabel("Sage batch reference").fill(`ZZ-${code}`);
  await confirm.getByRole("button", { name: "Mark posted" }).click();
  await expect(confirm).toBeHidden({ timeout: 15_000 });
  for (const no of invoiceNos) await expect(rowOf(page, no)).toContainText("Posted");

  // Posted documents have no next step, so they cannot be picked again.
  await expect(page.getByLabel(`Select invoice ${invoiceNos[0]}`)).toBeDisabled();
});

test("the status tabs filter the register", async ({ page }) => {
  const { code, invoiceNos } = await makeInvoices(page.request);
  await openRegister(page, code, "/invoices?view=post");
  await expect(page.getByRole("tab", { name: /Awaiting posting/ })).toHaveAttribute(
    "data-state",
    "active",
  );
  await expect(page.getByText("No invoices match")).toBeVisible();

  await page.getByRole("tab", { name: /To issue/ }).click();
  await expect(page).toHaveURL(/view=issue/);
  for (const no of invoiceNos) await expect(rowOf(page, no)).toBeVisible();
});
