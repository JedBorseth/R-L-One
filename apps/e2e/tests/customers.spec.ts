import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(Math.random() * 36)
    .toString(36)
    .toUpperCase()}`;

/**
 * Open the list and wait until it has loaded. The list renders only in the
 * browser, so once it shows, React has hydrated and the buttons work.
 */
async function openCustomers(page: Page) {
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible({
    timeout: 15_000,
  });
}

/** Calls a staff RPC with the signed-in cookies and fails the test if it fails. */
async function rpc(request: APIRequestContext, tag: string, payload: unknown) {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  if (!body.includes('"Success"')) throw new Error(`${tag} failed: ${body}`);
}

async function addCustomer(page: Page, code: string, name: string) {
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  // Typed lower-case: the field upper-cases account codes as you type.
  await dialog.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await expect(dialog.getByLabel("Code", { exact: true })).toHaveValue(code);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Add customer" }).click();
  return dialog;
}

test("creates a customer, opens its record and lists it", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);

  await addCustomer(page, code, "ZZ Playwright Test Co");

  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: "ZZ Playwright Test Co" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /Orders/ })).toBeVisible();
  await expect(page.getByRole("tabpanel").getByText("No orders yet")).toBeVisible();

  await openCustomers(page);
  await page.getByLabel("Search").fill(code);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("ZZ Playwright Test Co");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
});

test("rejects a duplicate account code", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ First Co");
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  await openCustomers(page);
  const dialog = await addCustomer(page, code, "ZZ Second Co");
  await expect(dialog.getByText("That account code is already taken")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByLabel("Search").fill(code);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("ZZ First Co");
});

test("edits a customer and adds a contact", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Edit Me Ltd");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Edit Me Ltd" })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Edit Me Ltd/ });
  await sheet.getByLabel("Name", { exact: true }).fill("ZZ Edited Ltd");
  await sheet.getByLabel("Payment terms").fill("Net 45");
  await sheet.getByLabel("City").fill("Zedton");
  await sheet.getByLabel("Province").fill("on");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Edited Ltd" })).toBeVisible();
  await expect(page.getByRole("complementary")).toContainText("Net 45");
  await expect(page.getByRole("complementary")).toContainText("Zedton ON");

  await page.getByRole("tab", { name: /Contacts/ }).click();
  await expect(page.getByRole("tabpanel").getByText("No contacts yet")).toBeVisible();
  await page.getByRole("button", { name: "Add contact" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add contact" });
  await dialog.getByLabel("First name").fill("Zed");
  await dialog.getByLabel("Last name").fill("Zztester");
  await dialog.getByLabel("Job title").fill("Buyer");
  await dialog.getByRole("button", { name: "Add contact" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "Zed Zztester" })).toContainText("Buyer");
});

test("lists the account's contact log", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Contact Log Ltd");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Contact Log Ltd" })).toBeVisible();

  await page.getByRole("tab", { name: /Contact log/ }).click();
  await expect(page.getByRole("tabpanel").getByText("No contacts logged")).toBeVisible();

  await rpc(page.request, "logCustomerActivity", {
    customerCode: code,
    occurredOn: new Date().toLocaleDateString("en-CA", { timeZone: "America/Vancouver" }),
    notes: "ZZ called about spring volumes",
  });
  await page.reload();
  await page.getByRole("tab", { name: /Contact log/ }).click();
  const row = page.getByRole("tabpanel").getByRole("row").filter({ hasText: "spring volumes" });
  await expect(row).toContainText("zz-e2e");
});

test("shows a friendly message for an unknown account", async ({ page }) => {
  await page.goto("/customers/ZZNOSUCH99");
  await expect(page.getByText("No customer “ZZNOSUCH99”")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "All customers" }).click();
  await expect(page).toHaveURL(/\/customers$/);
});
