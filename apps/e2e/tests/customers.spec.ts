import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newTaxCode } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Open the list and wait until it has loaded. The list renders only in the
 * browser, so once it shows, React has hydrated and the buttons work.
 */
async function openCustomers(page: Page) {
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet")).first()).toBeVisible({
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

/** Adds a customer through the dialog, on a made-up tax code (an account needs one). */
async function addCustomer(page: Page, code: string, name: string) {
  const tax = await newTaxCode(page.request);
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  // Typed lower-case: the field upper-cases account codes as you type.
  await dialog.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await expect(dialog.getByLabel("Code", { exact: true })).toHaveValue(code);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("combobox", { name: "Tax code" }).click();
  await page.getByRole("option", { name: tax.label, exact: true }).click();
  await dialog.getByRole("button", { name: "Add customer" }).click();
  return dialog;
}

test("creates a customer and opens its record", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);

  await addCustomer(page, code, "ZZ Playwright Test Co");

  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: "ZZ Playwright Test Co" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /Orders/ })).toBeVisible();
  await expect(page.getByRole("tabpanel").getByText("No orders yet")).toBeVisible();
});

test("Enter goes through a new customer's boxes to the save button, and nothing typed while it saves is lost", async ({
  page,
}) => {
  const code = testCode();
  const tax = await newTaxCode(page.request);
  let saves = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"createCustomer"')) {
      saves += 1;
      await held;
    }
    await route.continue();
  });
  await openCustomers(page);
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Half Filled Co");
  await dialog.getByRole("combobox", { name: "Tax code" }).click();
  await page.getByRole("option", { name: tax.label, exact: true }).click();

  // Everything it needs is there, so the browser would have saved it here.
  const province = dialog.getByLabel("Province / state", { exact: true });
  await province.fill("AB");
  await province.press("Enter");
  const postcode = dialog.getByLabel("Billing postcode");
  // It goes on to the next box instead.
  await expect(postcode).toBeFocused();
  await postcode.fill("T0Z 1A1");
  await expect(dialog).not.toHaveAttribute("data-saving");
  expect(saves).toBe(0);

  // From the last box it goes to the button that saves, and there it saves.
  const shipsToBilling = dialog.getByRole("checkbox", { name: "Ships to the billing address" });
  await shipsToBilling.focus();
  await shipsToBilling.press("Enter");
  const add = dialog.getByRole("button", { name: "Add customer" });
  await expect(add).toBeFocused();
  expect(saves).toBe(0);
  await add.press("Enter");
  await expect(dialog).toHaveAttribute("data-saving", "");
  await postcode.click({ force: true });
  await postcode.pressSequentially("X");
  await expect(postcode).toHaveValue("T0Z 1A1");
  release();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  expect(saves).toBe(1);
});

test("lists where a customer is, finds it by street or city, and says it is on stop", async ({
  page,
}) => {
  // Three different codes: made in the same millisecond, two differ only by one random character.
  const codes = new Set<string>();
  while (codes.size < 3) codes.add(testCode());
  const [tag, near, far] = [...codes] as [string, string, string];
  await rpc(page.request, "createCustomer", {
    code: near,
    name: `ZZ Near ${tag}`,
    addressLines: [`7 ${tag} Road`, "Unit 3"],
    city: "ZZ Alphaville",
    region: "AB",
    postcode: "T0Z 1A1",
    creditStatus: "on_stop",
  });
  await rpc(page.request, "createCustomer", {
    code: far,
    name: `ZZ Far ${tag}`,
    addressLines: ["9 ZZ Street"],
    city: `ZZ Zedton ${tag}`,
    region: "WA",
    postcode: "99999",
    country: "US",
  });

  await page.goto(`/customers?q=${tag}`);
  const rows = page.getByRole("row").filter({ hasText: tag });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: "Credit" })).toHaveCount(0);
  const address = `7 ${tag} Road, Unit 3, ZZ Alphaville, AB T0Z 1A1`;
  const nearRow = rows.filter({ hasText: near });
  // The dates to follow up by fit beside the address: Type makes room for them.
  await expect(page.getByRole("columnheader", { name: "Next follow-up" })).toBeVisible();
  // The whole address is there on hover when the column cuts it off.
  await expect(nearRow.getByTitle(address)).toHaveText(address);
  await expect(rows.filter({ hasText: far })).toContainText(
    `9 ZZ Street, ZZ Zedton ${tag}, WA 99999, US`,
  );
  await expect(nearRow).toContainText("On stop");
  await expect(rows.filter({ hasText: far })).not.toContainText("On stop");

  // The address sorts by city.
  const header = page.getByRole("columnheader", { name: "Address" });
  await header.getByRole("button", { name: "Address" }).click();
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText(near);
  await header.getByRole("button", { name: "Address" }).click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText(far);

  await page.getByLabel("Search").fill(`${tag.toLowerCase()} road`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(near);
  await page.getByLabel("Search").fill(`zedton ${tag}`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(far);

  // Links saved when the list had those columns still open it, and still filter by credit.
  for (const sort of ["postcode", "-creditStatus", "-createdAt"]) {
    await page.goto(`/customers?q=${tag}&sort=${sort}`);
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
  }
  await page.goto(`/customers?q=${tag}&f=creditStatus:on_stop`);
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await expect(rows).toContainText(near);
});

test("lists customers before prospects, and either on its own", async ({ page }) => {
  const [customer, prospect] = [testCode(), testCode()];
  const tag = `ZZTABS${customer.slice(2)}`;
  await rpc(page.request, "createCustomer", { code: customer, name: `${tag} buys` });
  // Added last, so newest first would put it on top.
  await rpc(page.request, "createCustomer", {
    code: prospect,
    name: `${tag} might`,
    accountType: "prospect",
  });
  await page.goto(`/customers?q=${tag}`);
  const rows = page.getByRole("row").filter({ hasText: tag });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.first()).toContainText(customer);
  await page.getByRole("tab", { name: "Prospects", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(prospect);
  await page.getByRole("tab", { name: "Customers", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(customer);
  await page.getByRole("tab", { name: "Everyone", exact: true }).click();
  await expect(rows).toHaveCount(2);
});

test("rejects a duplicate account code", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ First Co");
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  await openCustomers(page);
  const dialog = await addCustomer(page, code, "ZZ Second Co");
  await expect(dialog.getByText("That account code is already taken")).toBeVisible();
});

test("edits a customer and adds a contact", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Edit Me Ltd");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Edit Me Ltd" })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Edit Me Ltd/ });
  // The whole account is in view on an office screen, first field to last, without scrolling.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(sheet.getByLabel("Name", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByLabel("Account notes")).toBeInViewport({ ratio: 1 });
  if (size) await page.setViewportSize(size);
  await sheet.getByLabel("Name", { exact: true }).fill("ZZ Edited Ltd");
  await sheet.getByLabel("Payment terms").fill("Net 45");
  await sheet.getByLabel("City").fill("Zedton");
  await sheet.getByLabel("Province").fill("on");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Edited Ltd" })).toBeVisible();
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByRole("tabpanel", { name: "Details" })).toContainText("Net 45");
  await expect(page.getByRole("region", { name: "Bill to" })).toContainText("Zedton ON");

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

test("edits and deletes a contact with a position and fax", async ({ page }) => {
  const code = testCode();
  await rpc(page.request, "createCustomer", { code, name: "ZZ Contacts Ltd" });
  await rpc(page.request, "createContact", { customerCode: code, surname: "Zzkeep" });
  await rpc(page.request, "createContact", { customerCode: code, surname: "Zzgone" });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Contacts/ }).click();

  const keep = page.getByRole("row").filter({ hasText: "Zzkeep" });
  await keep.getByRole("button", { name: "Actions for Zzkeep" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit contact" });
  await dialog.getByLabel("Salutation").fill("Dr");
  await dialog.getByLabel("Position").fill("Goods in");
  await dialog.getByLabel("Fax").fill("555-0177");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(keep).toContainText("Dr Zzkeep");
  await expect(keep).toContainText("Goods in");
  await expect(keep).toContainText("Fax 555-0177");

  const gone = page.getByRole("row").filter({ hasText: "Zzgone" });
  await gone.getByRole("button", { name: "Actions for Zzgone" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete Zzgone?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(gone).toHaveCount(0);
  await expect(keep).toHaveCount(1);
});

test("flags an account as a cash account for export", async ({ page }) => {
  const code = testCode();
  await rpc(page.request, "createCustomer", { code, name: "ZZ Flags Ltd" });
  await page.goto(`/customers/${code}?tab=details`);
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Flags Ltd" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Cash account", { exact: true })).toHaveCount(1);

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Flags Ltd/ });
  await sheet.getByLabel("Home or export").click();
  await page.getByRole("option", { name: "Export" }).click();
  await sheet.getByLabel("Cash account").check();
  await sheet.getByLabel("Apply delivery charge").check();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header.getByText("Cash account")).toBeVisible();
  await expect(header.getByText("Export", { exact: true })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Details" }).getByText("Applies")).toBeVisible();
});

test("sets an account's codes, email invoices and delivery restrictions", async ({ page }) => {
  // Made in the same millisecond, two codes differ only by one random character.
  const codes = new Set<string>();
  while (codes.size < 3) codes.add(testCode());
  const [code, classification, lapsed] = [...codes] as [string, string, string];
  await rpc(page.request, "upsertReferenceCode", {
    kind: "lapsed_reason",
    code: lapsed,
    description: "ZZ Closed down",
  });
  await rpc(page.request, "upsertReferenceCode", {
    kind: "classification",
    code: classification,
    description: "ZZ Cartons",
    attributes: { marginFromPct: 20, marginToPct: 30 },
  });
  await rpc(page.request, "createCustomer", { code, name: "ZZ Coded Ltd" });
  await page.goto(`/customers/${code}?tab=details`);
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Coded Ltd" })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Coded Ltd/ });
  await sheet.getByLabel("Alternate code").fill("ZZ-ALT-9");
  await sheet.getByRole("combobox", { name: "Classification" }).click();
  await page.getByRole("option", { name: `${classification} · ZZ Cartons` }).click();
  await sheet.getByLabel("No further contact").check();
  await sheet.getByRole("combobox", { name: "Lapsed reason" }).click();
  await page.getByRole("option", { name: `${lapsed} · ZZ Closed down` }).click();
  await sheet.getByLabel("Email invoices").check();
  await sheet.getByLabel("Tail lift").check();
  await sheet.getByLabel("24h booking").check();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText("ZZ-ALT-9");
  await expect(details).toContainText(classification);
  await expect(details).toContainText("Tail lift, 24h booking");
  await expect(details).toContainText(`No further contact · ${lapsed}`);

  // The sheet opens on what was saved, and a code can be taken off again.
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(sheet.getByLabel("No further contact")).toBeChecked();
  await sheet.getByLabel("No further contact").uncheck();
  await expect(sheet.getByLabel("Email invoices")).toBeChecked();
  await expect(sheet.getByLabel("Tail lift")).toBeChecked();
  await expect(sheet.getByLabel("Short vehicle")).not.toBeChecked();
  await sheet.getByRole("combobox", { name: "Classification" }).click();
  await page.getByRole("option", { name: "No classification" }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(details).not.toContainText(classification);
  // Contact is allowed again; the account is still lapsed.
  await expect(details).not.toContainText("No further contact");
  await expect(details).toContainText(lapsed);
});

test("sets a prospect's area, sector and enquiry source", async ({ page }) => {
  // Made in the same millisecond, two codes differ only by one random character.
  const codes = new Set<string>();
  while (codes.size < 4) codes.add(testCode());
  const [code, area, sector, source] = [...codes] as [string, string, string, string];
  const tables = [
    { kind: "area", code: area, description: "ZZ North", label: "Area" },
    { kind: "sector", code: sector, description: "ZZ Food", label: "Sector" },
    { kind: "enquiry_source", code: source, description: "ZZ Trade show", label: "Enquiry source" },
  ];
  for (const { kind, code: refCode, description } of tables) {
    await rpc(page.request, "upsertReferenceCode", { kind, code: refCode, description });
  }
  await rpc(page.request, "createCustomer", {
    code,
    name: "ZZ Sourced Ltd",
    accountType: "prospect",
  });
  await page.goto(`/customers/${code}?tab=details`);
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Sourced Ltd" })).toBeVisible({
    timeout: 15_000,
  });

  // A prospect has the same Edit window as a customer.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Sourced Ltd/ });
  for (const { code: refCode, description, label } of tables) {
    await sheet.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: `${refCode} · ${description}`, exact: true }).click();
  }
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  // The record shows them, and the sheet opens on what was saved.
  const details = page.getByRole("tabpanel", { name: "Details" });
  for (const { code: refCode } of tables) await expect(details).toContainText(refCode);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(sheet.getByRole("combobox", { name: "Enquiry source", exact: true })).toContainText(
    source,
  );
});

test("changes an account's code and refuses one another account has", async ({ page }) => {
  // Made in the same millisecond, two codes differ only by one random character.
  const codes = new Set<string>();
  while (codes.size < 3) codes.add(testCode());
  const [code, newCode, taken] = [...codes] as [string, string, string];
  await rpc(page.request, "createCustomer", { code, name: "ZZ Miskeyed Ltd" });
  await rpc(page.request, "createCustomer", { code: taken, name: "ZZ Taken Ltd" });
  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Miskeyed Ltd" })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Change code" }).click();
  const dialog = page.getByRole("dialog", { name: "Change account code" });
  const field = dialog.getByLabel("New account code");
  // Typed lower-case: the field upper-cases account codes as you type.
  await field.fill(taken.toLowerCase());
  await expect(field).toHaveValue(taken);
  await dialog.getByRole("button", { name: "Change code" }).click();
  await expect(dialog.getByText("That account code is already taken")).toBeVisible();

  await field.fill(newCode);
  await dialog.getByRole("button", { name: "Change code" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${newCode}$`));
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Miskeyed Ltd" })).toBeVisible();
});

test("records the checks and converts a prospect under a new code", async ({ page }) => {
  const code = testCode();
  const newCode = testCode();
  const tax = await newTaxCode(page.request);
  await rpc(page.request, "createCustomer", {
    code,
    name: "ZZ Prospect Ltd",
    accountType: "prospect",
    cashAccount: true,
  });
  await page.goto(`/customers/${code}?tab=details`);
  const opening = page.getByRole("tabpanel", { name: "Details" });
  await expect(opening.getByText("Account opening")).toBeVisible({ timeout: 15_000 });

  // Record the new customer form; the credit application is still missing.
  await opening
    .getByRole("listitem", { name: "New customer form" })
    .getByRole("button", { name: "Mark received" })
    .click();
  const record = page.getByRole("dialog", { name: "New customer form received" });
  await record.getByLabel("Received on").fill(businessToday());
  await record.getByRole("button", { name: "Record" }).click();
  await expect(record).toBeHidden();
  await expect(opening.getByRole("listitem", { name: "New customer form" })).toContainText(
    "zz-e2e",
  );

  await page.getByRole("button", { name: "Convert to customer" }).click();
  const convert = page.getByRole("dialog", { name: "Convert to customer" });
  await expect(convert.getByRole("note")).toContainText("credit application isn't recorded");
  await expect(convert.getByRole("button", { name: "Convert" })).toBeDisabled();
  await convert.getByLabel("Convert without them").check();
  await convert.getByLabel("New account code (optional)").fill(newCode.toLowerCase());
  // The prospect has no tax code yet: the customer account must have one.
  await convert.getByRole("button", { name: "Convert" }).click();
  await expect(convert.getByText("Pick the customer's tax code")).toBeVisible();
  await convert.getByRole("combobox", { name: "Tax code" }).click();
  await page.getByRole("option", { name: tax.label, exact: true }).click();
  await convert.getByRole("combobox", { name: "Currency" }).click();
  await page.getByRole("option", { name: "USD · US dollar", exact: true }).click();
  await convert.getByRole("button", { name: "Convert" }).click();

  await expect(page).toHaveURL(new RegExp(`/customers/${newCode}$`));
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header.getByText("Customer", { exact: true })).toBeVisible();
  await expect(header.getByText("Cash account")).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert to customer" })).toHaveCount(0);
  // The new code's record opens on its first tab.
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(opening).toContainText("Converted without all checks");
  await expect(opening).toContainText(tax.code);
  await expect(opening).toContainText("USD");
});

test("puts a prospect at a pipeline stage and finds it by stage on the list", async ({ page }) => {
  const code = testCode();
  await rpc(page.request, "createCustomer", {
    code,
    name: `ZZ Pipeline ${code}`,
    accountType: "prospect",
  });
  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { level: 1, name: `ZZ Pipeline ${code}` })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Pipeline/ });
  await sheet.getByRole("combobox", { name: "Stage" }).click();
  await page.getByRole("option", { name: "Quoted", exact: true }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header.getByText("Quoted", { exact: true })).toBeVisible();

  // The list shows it, and its Stage filter keeps it while leaving out accounts with none.
  await page.goto(`/customers?q=${code}&f=stage:quoted`);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("Quoted", { timeout: 15_000 });
  await page.goto(`/customers?q=${code}&f=stage:lead`);
  await expect(page.getByText("No matching customers")).toBeVisible({ timeout: 15_000 });
});

test("lists the account's contact log", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);
  await addCustomer(page, code, "ZZ Contact Log Ltd");
  await expect(page.getByRole("heading", { level: 1, name: "ZZ Contact Log Ltd" })).toBeVisible();

  await rpc(page.request, "logCustomerActivity", {
    customerCode: code,
    occurredOn: businessToday(),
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

test("merges a customer entered twice, and the duplicate points at the one that stays", async ({
  page,
}) => {
  const codes = new Set<string>();
  while (codes.size < 3) codes.add(testCode());
  const [twice, kept, usd] = [...codes] as [string, string, string];
  await rpc(page.request, "createCustomer", { code: twice, name: `ZZ Twice ${twice}` });
  await rpc(page.request, "createCustomer", { code: kept, name: `ZZ Kept ${kept}` });
  await rpc(page.request, "createCustomer", {
    code: usd,
    name: `ZZ Dollars ${usd}`,
    currencyCode: "USD",
  });
  await rpc(page.request, "createContact", { customerCode: twice, surname: "Zztwice" });
  await page.goto(`/customers/${twice}`);
  await expect(page.getByRole("heading", { level: 1, name: `ZZ Twice ${twice}` })).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Merge into…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Merge ZZ Twice/ });
  const go = dialog.getByRole("button", { name: "Merge customers" });
  const pick = async (code: string) => {
    await dialog.getByRole("combobox", { name: "Customer that stays" }).click();
    await page.getByPlaceholder("Search customer name or code…").fill(code);
    await page.getByRole("option").filter({ hasText: code }).click();
  };
  await expect(go).toBeDisabled();
  // Two currencies can't be put together: it says so, and there is nothing to press.
  await pick(usd);
  await expect(dialog.getByRole("alert")).toContainText("USD");
  await expect(go).toBeDisabled();

  await pick(kept);
  await expect(dialog.getByRole("region", { name: "What moves" })).toContainText("1 contact");
  await go.click();
  await expect(page).toHaveURL(new RegExp(`/customers/${kept}$`));
  await expect(page.getByText(`Merged from ${twice}`)).toBeVisible();
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await expect(page.getByRole("row").filter({ hasText: "Zztwice" })).toHaveCount(1);

  // The duplicate is closed, and leads here.
  await page.goto(`/customers/${twice}`);
  await expect(page.getByText("This customer was entered twice")).toContainText(kept, {
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Merge into…" })).toHaveCount(0);
});

test("filters customers by their analysis codes", async ({ page }) => {
  const codes = new Set<string>();
  while (codes.size < 3) codes.add(testCode());
  const [inArea, elsewhere, area] = [...codes] as [string, string, string];
  await rpc(page.request, "upsertReferenceCode", {
    kind: "area",
    code: area,
    description: `ZZ Area ${area}`,
  });
  await rpc(page.request, "createCustomer", {
    code: inArea,
    name: `ZZ Filed ${area}`,
    areaCode: area,
  });
  await rpc(page.request, "createCustomer", { code: elsewhere, name: `ZZ Filed ${area}` });

  await openCustomers(page);
  await page.getByLabel("Search").fill(`ZZ Filed ${area}`);
  const row = (code: string) => page.getByRole("row").filter({ hasText: code });
  await expect(row(inArea)).toBeVisible();
  await expect(row(elsewhere)).toBeVisible();
  await page.getByRole("button", { name: "Filter by Area" }).click();
  await page.getByRole("option", { name: new RegExp(area) }).click();
  await expect(row(elsewhere)).toHaveCount(0);
  await expect(row(inArea)).toBeVisible();
});
