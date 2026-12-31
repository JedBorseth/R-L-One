import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode as zzCode } from "./test-codes.ts";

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
  // The whole supplier is in view on an office screen, first field to last, without scrolling.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(sheet.getByLabel("Name", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByLabel("Notes", { exact: true })).toBeInViewport({ ratio: 1 });
  if (size) await page.setViewportSize(size);
  await sheet.getByLabel("Name", { exact: true }).fill("ZZ Playwright Board Mill Ltd");
  await sheet.getByLabel("Notes", { exact: true }).fill("Delivers Tuesdays");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { name: "ZZ Playwright Board Mill Ltd" })).toBeVisible();
  await page.getByRole("tab", { name: "Notes, 1" }).click();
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

test("maintains a supplier's contacts, addresses, buyer and terms on screen", async ({
  page,
  request,
}) => {
  const code = testCode();
  const buyer = zzCode("", 6);
  await rpc(request, "upsertReferenceCode", {
    kind: "buyer",
    code: buyer,
    description: "ZZ Test buyer",
  });
  await rpc(request, "createSupplier", { code, name: "ZZ Details Test Co" });
  const other = testCode();
  await rpc(request, "createSupplier", { code: other, name: "ZZ Other Buyer Co" });
  for (const supplierCode of [code, other]) {
    await rpc(request, "createPurchaseOrder", {
      type: "sundry",
      supplierCode,
      lines: [{ description: `ZZ tape for ${supplierCode}`, quantity: 2, price: 3 }],
    });
  }

  // Room for every column: a narrower screen leaves out the contact's code or fax.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Details Test Co" })).toBeVisible({
    timeout: 30_000,
  });

  // Contacts: the first one added starts as the main contact.
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await page.getByRole("button", { name: "Add contact" }).click();
  let dialog = page.getByRole("dialog", { name: "Add contact" });
  await dialog.getByLabel("First name").fill("Robin");
  await dialog.getByLabel("Last name").fill("Example");
  await dialog.getByLabel("Fax").fill("555-0142");
  await dialog.getByLabel("Contact code").fill("ZZRE1");
  await expect(dialog.getByLabel("Main contact")).toBeChecked();
  await dialog.getByRole("button", { name: "Add contact" }).click();
  await expect(dialog).toBeHidden();
  const contactRow = (name: string) =>
    page.getByRole("table", { name: "Contacts" }).getByRole("row").filter({ hasText: name });
  const robin = contactRow("Robin Example");
  await expect(robin).toContainText("Main");
  await expect(robin).toContainText("555-0142");
  await expect(robin).toContainText("ZZRE1");

  // A second contact marked main takes the mark.
  await page.getByRole("button", { name: "Add contact" }).click();
  dialog = page.getByRole("dialog", { name: "Add contact" });
  await dialog.getByLabel("First name").fill("Sam");
  await dialog.getByLabel("Last name").fill("Sample");
  await dialog.getByLabel("Main contact").check();
  await dialog.getByRole("button", { name: "Add contact" }).click();
  await expect(dialog).toBeHidden();
  const sam = contactRow("Sam Sample");
  await expect(sam).toContainText("Main");
  await expect(robin).not.toContainText("Main");

  // Edit, then delete.
  await page.getByRole("button", { name: "Actions for Robin Example" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  dialog = page.getByRole("dialog", { name: "Edit contact" });
  await dialog.getByLabel("Job title").fill("Order desk");
  await dialog.getByLabel("Remittances").check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(robin).toContainText("Order desk");
  await expect(robin).toContainText("Remittances");
  await page.getByRole("button", { name: "Actions for Robin Example" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(robin).toHaveCount(0);

  // Addresses: add, edit, delete.
  await page.getByRole("tab", { name: /Addresses/ }).click();
  await page.getByRole("button", { name: "Add address" }).click();
  dialog = page.getByRole("dialog", { name: "Add address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Collection yard");
  await dialog.getByLabel("Address", { exact: true }).fill("1 Test Lane");
  // A US state sets the country, which then shows under the address.
  await dialog.getByLabel("City", { exact: true }).fill("ZZ Harbour");
  await dialog.getByLabel("Province", { exact: true }).fill("wa");
  await expect(dialog.getByLabel("Country", { exact: true })).toHaveValue("US");
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("ZZ Collection yard")).toBeVisible();
  await expect(page.locator("address").filter({ hasText: "ZZ Harbour WA" })).toContainText("US");
  await page.getByRole("button", { name: "Actions for address 1 · ZZ Collection yard" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  dialog = page.getByRole("dialog", { name: "Edit address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Back gate");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("ZZ Back gate")).toBeVisible();
  await page.getByRole("button", { name: "Actions for address 1 · ZZ Back gate" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No order or collection addresses")).toBeVisible();

  // Buyer, home/import and default nominal on the edit sheet.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Edit supplier" });
  await sheet.getByLabel("Buyer").click();
  await page.getByRole("option", { name: new RegExp(`^${buyer}`) }).click();
  await sheet.getByLabel("Home or import").click();
  await page.getByRole("option", { name: "Import" }).click();
  await sheet.getByLabel("Default nominal code").fill("5000-ZZ");
  // Fax and country: in Canada and the US the country follows the state and must agree.
  await sheet.getByLabel("Fax", { exact: true }).fill("555-0143");
  await sheet.getByLabel("City", { exact: true }).fill("ZZ Mill Town");
  await sheet.getByLabel("Province", { exact: true }).fill("OR");
  await expect(sheet.getByLabel("Country", { exact: true })).toHaveValue("US");
  await sheet.getByLabel("Country", { exact: true }).fill("CA");
  const mismatch = sheet.getByText("OR is a US state: the country is US");
  await expect(mismatch).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save changes" })).toBeDisabled();
  // Abroad, a region is kept as typed: MI is Milan's province as well as Michigan.
  await sheet.getByLabel("Country", { exact: true }).fill("IT");
  await expect(mismatch).toBeHidden();
  await sheet.getByLabel("Province", { exact: true }).fill("MI");
  await expect(sheet.getByLabel("Country", { exact: true })).toHaveValue("IT");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  const details = page.locator("dl").first();
  await expect(details).toContainText("555-0143");
  await expect(page.locator("address").filter({ hasText: "ZZ Mill Town MI" })).toContainText("IT");
  await expect(details).toContainText(buyer);
  await expect(details).toContainText("Import");
  await expect(details).toContainText("5000-ZZ");
  await expect(details).toContainText("Sam Sample");

  // The PO order book filters by the supplier's buyer.
  // Wide enough for the description, which a narrower screen may leave out to fit.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`/po-lines?buyer=${buyer}`);
  await expect(page.getByText(`ZZ tape for ${code}`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`ZZ tape for ${other}`)).toBeHidden();
});

test("says a phone number is incomplete instead of offering to call it", async ({
  page,
  request,
}) => {
  const code = testCode();
  // As the old system kept it: 12 characters of "(604) 555-0142".
  await rpc(request, "createSupplier", { code, name: `ZZ Mill ${code}`, phone: "(604) 555-01" });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByText("(604) 555-01… incomplete")).toBeVisible();
  await expect(page.getByRole("link", { name: "(604) 555-01" })).toHaveCount(0);
});

test("explains an unknown supplier code", async ({ page }) => {
  await page.goto("/suppliers/ZZNOSUCH1");
  await expect(page.getByText("Supplier ZZNOSUCH1 doesn't exist")).toBeVisible({ timeout: 30_000 });
});
