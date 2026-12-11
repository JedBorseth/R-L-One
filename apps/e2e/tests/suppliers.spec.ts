import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up supplier code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZS${Date.now().toString(36).slice(-3)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

/** Open the supplier list and wait for it to load (it renders only in the browser). */
async function openSuppliers(page: Page) {
  await page.goto("/suppliers");
  await expect(page.getByRole("heading", { name: "Suppliers", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search suppliers…")).toBeVisible({ timeout: 30_000 });
}

async function fillNewSupplier(page: Page, code: string, name: string) {
  await page.getByRole("button", { name: "New supplier" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New supplier" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Phone", { exact: true }).fill("555-0100");
  await dialog.getByLabel("Email", { exact: true }).fill("orders@zz-test.example");
  return dialog;
}

test("shows the supplier overview", async ({ page }) => {
  await openSuppliers(page);
  for (const label of ["Active suppliers", "Open purchase orders", "Value on order"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  // Faceted filters sit in the toolbar (popover triggers), not the column headers.
  const filters = page.locator('[data-slot="popover-trigger"]');
  await expect(filters.filter({ hasText: "Type" })).toBeVisible();
  await expect(filters.filter({ hasText: "Status" })).toContainText("Active");
});

test("creates a supplier, opens it and edits it", async ({ page }) => {
  const code = testCode();
  await openSuppliers(page);

  const dialog = await fillNewSupplier(page, code, "ZZ Playwright Board Mill");
  await dialog.getByRole("button", { name: "Create supplier" }).click();

  // Creating a supplier opens its page.
  await expect(page).toHaveURL(new RegExp(`/suppliers/${code}$`));
  await expect(page.getByRole("heading", { name: "ZZ Playwright Board Mill" })).toBeVisible();
  await expect(page.getByText("orders@zz-test.example").first()).toBeVisible();
  await expect(page.getByRole("tab", { name: /Purchase orders/ })).toBeVisible();
  await expect(page.getByText("No purchase orders")).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Edit supplier" });
  await sheet.getByLabel("Name", { exact: true }).fill("ZZ Playwright Board Mill Ltd");
  await sheet.getByLabel("Notes", { exact: true }).fill("Delivers Tuesdays");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { name: "ZZ Playwright Board Mill Ltd" })).toBeVisible();
  await expect(page.getByText("Delivers Tuesdays")).toBeVisible();

  // Back on the list, search finds it.
  await openSuppliers(page);
  await page.getByPlaceholder("Search suppliers…").fill(code);
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText(
    "ZZ Playwright Board Mill Ltd",
  );
});

test("rejects a supplier code that is taken", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: "ZZ First Supplier" });
  await openSuppliers(page);

  const dialog = await fillNewSupplier(page, code, "ZZ Second Supplier");
  await dialog.getByRole("button", { name: "Create supplier" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `A supplier with code ${code} already exists`,
  );
  await expect(dialog).toBeVisible();
});

test("shows a supplier's contacts and addresses", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: "ZZ Contact Test Co" });
  await rpc(request, "createSupplierContact", {
    supplierCode: code,
    surname: "Example",
    forename: "Robin",
    jobTitle: "Sales desk",
    email: "robin@zz-test.example",
  });
  await rpc(request, "createSupplierAddress", {
    supplierCode: code,
    name: "ZZ Collection yard",
    addressLines: ["1 Test Lane"],
  });

  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Contact Test Co" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await expect(page.getByText("Robin Example")).toBeVisible();
  await expect(page.getByText("Sales desk")).toBeVisible();
  await page.getByRole("tab", { name: /Addresses/ }).click();
  await expect(page.getByText("ZZ Collection yard")).toBeVisible();
});

test("explains an unknown supplier code", async ({ page }) => {
  await page.goto("/suppliers/ZZNOSUCH1");
  await expect(page.getByText("Supplier ZZNOSUCH1 not found")).toBeVisible({ timeout: 30_000 });
});
