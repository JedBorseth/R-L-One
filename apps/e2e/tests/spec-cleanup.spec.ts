import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

async function newCustomer(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Clean-up ${code}`;
  await rpc(request, "createCustomer", { code, name });
  return { code, name };
}

async function newSpec(request: APIRequestContext, customerCode: string) {
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description: `ZZ clean-up ${customerCode}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 1.1 }],
  });
  return spec.specNo;
}

async function pickCustomer(page: Page, dialog: Locator, label: string, code: string) {
  await dialog.getByRole("combobox", { name: label }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name: new RegExp(code) }).click();
}

test("copies an item to another customer and opens the copy", async ({ page, request }) => {
  const owner = await newCustomer(request);
  const other = await newCustomer(request);
  const specNo = await newSpec(request, owner.code);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Copy" }).click();
  const dialog = page.getByRole("dialog", { name: `Copy item ${specNo}` });
  await expect(dialog.getByRole("combobox", { name: "Customer" })).toContainText(owner.code);
  await pickCustomer(page, dialog, "Customer", other.code);
  await expect(dialog.getByText("the delivery address and contact are left blank")).toBeVisible();
  await dialog.getByRole("button", { name: "Copy item" }).click();

  await expect(page).not.toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header).toContainText(other.name);
  await expect(header).toContainText("Pending");
  await expect(page.getByRole("row").filter({ hasText: "1,000+" })).toContainText("$1.10");
  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("list", { name: "Item history" });
  await expect(history).toContainText(`Copied from item ${specNo}`);

  await history.getByRole("link", { name: String(specNo) }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("list", { name: "Item history" })).toContainText("Copied to item");
});

test("moves an item to another customer, then archives and restores it", async ({
  page,
  request,
}) => {
  const owner = await newCustomer(request);
  const other = await newCustomer(request);
  const specNo = await newSpec(request, owner.code);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Move" }).click();
  const dialog = page.getByRole("dialog", { name: `Move item ${specNo} to another customer` });
  await dialog.getByRole("button", { name: "Move item" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Choose the customer to move it to.");
  await pickCustomer(page, dialog, "New customer", other.code);
  await dialog.getByLabel("Reason").fill("ZZ account merged");
  await dialog.getByRole("button", { name: "Move item" }).click();
  await expect(dialog).toBeHidden();

  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header).toContainText(other.name);
  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("list", { name: "Item history" });
  await expect(history).toContainText(`Moved from ${owner.code} to ${other.code}`);
  await expect(history).toContainText("ZZ account merged");

  await page.getByRole("button", { name: "Archive" }).click();
  await page
    .getByRole("dialog", { name: `Archive item ${specNo}?` })
    .getByRole("button", { name: "Archive item" })
    .click();
  await expect(page.getByText("Specification · archived")).toBeVisible();
  await expect(page.getByRole("button", { name: "Move" })).toHaveCount(0);
  await expect(history).toContainText("Archived");

  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Specification · archived")).toBeHidden();
  await expect(history).toContainText("Restored");
});

test("archives old items after a preview and restores one from the archive", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const first = await newSpec(request, customer.code);
  const second = await newSpec(request, customer.code);

  await page.goto("/specs");
  await page.getByRole("button", { name: "Archive old items" }).click();
  const dialog = page.getByRole("dialog", { name: "Archive old items" });
  // Specs created today count as old for a cut-off after today.
  await dialog.getByLabel("Not ordered since").fill(businessDaysFromToday(2));
  await pickCustomer(page, dialog, "Customer", customer.code);
  await dialog.getByRole("button", { name: "Preview" }).click();

  await expect(dialog.getByText("2 items will be archived.")).toBeVisible();
  const list = dialog.getByRole("table", { name: "Items to archive" });
  await expect(list.getByRole("row").filter({ hasText: String(first) })).toContainText("Never");
  await expect(list.getByRole("row").filter({ hasText: String(second) })).toBeVisible();
  await dialog.getByRole("button", { name: "Archive 2 items" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Archived 2 items")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(customer.code);
  await expect(page.getByText("No items match")).toBeVisible();

  await page.getByRole("tab", { name: "Archived" }).click();
  await page.getByRole("textbox", { name: "Search" }).fill(customer.code);
  const row = page.getByRole("row").filter({ hasText: String(first) });
  await expect(row).toBeVisible();
  await row.click();
  const sheet = page.getByRole("dialog", { name: String(first) });
  await sheet.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText(`Item ${first} restored`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row").filter({ hasText: String(first) })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: String(second) })).toBeVisible();
});
