import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { chooseCustomer } from "./pickers.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { CARTON, closeWith } from "./records.ts";
import { openDialog, press, rowWith, says, shows } from "./screen.ts";

/** A customer's pending item, 1,000 and up at 1.10. */
async function newSpec(rpc: Rpc, customerCode: string) {
  const { specNo } = await rpc.createSpec({
    customerCode,
    description: `ZZ clean-up ${customerCode}`,
    ...CARTON,
  });
  await rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 1000, priceEach: 1.1 }] });
  return specNo;
}

const pageTop = (page: Page) =>
  page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });

/** Opens an item's History tab; returns its entries. */
async function itemHistory(page: Page) {
  await page.getByRole("tab", { name: "History", exact: true }).click();
  return page.getByRole("list", { name: "Item history" });
}

test("copies an item to another customer and opens the copy", async ({ page, rpc }) => {
  const owner = await newCustomer(rpc, "ZZ Clean-up");
  const other = await newCustomer(rpc, "ZZ Clean-up");
  const specNo = await newSpec(rpc, owner.code);

  await page.goto(`/specs/${specNo}`);
  const dialog = await openDialog(page, "Copy", `Copy item ${specNo}`);
  await expect(dialog.getByRole("combobox", { name: "Customer" })).toContainText(owner.code);
  await chooseCustomer(dialog, other.code);
  await expect(dialog.getByText(/what is this customer's is left blank/)).toBeVisible();
  await press(dialog, "Copy item");

  await expect(page).not.toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  await says(pageTop(page), other.name, "Pending");
  await expect(rowWith(page, "1,000+")).toContainText("$1.10");
  const history = await itemHistory(page);
  await expect(history).toContainText(`Copied from item ${specNo}`);

  await history.getByRole("link", { name: specNo }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(await itemHistory(page)).toContainText("Copied to item");
});

test("moves an item to another customer, then archives and restores it", async ({ page, rpc }) => {
  const owner = await newCustomer(rpc, "ZZ Clean-up");
  const other = await newCustomer(rpc, "ZZ Clean-up");
  const specNo = await newSpec(rpc, owner.code);

  await page.goto(`/specs/${specNo}`);
  const dialog = await openDialog(page, "Move", `Move item ${specNo} to another customer`);
  await press(dialog, "Move item");
  await expect(dialog.getByRole("alert")).toHaveText("Choose the customer to move it to.");
  await chooseCustomer(dialog, other.code, "New customer");
  await dialog.getByLabel("Reason").fill("ZZ account merged");
  await closeWith(dialog, "Move item");

  await expect(pageTop(page)).toContainText(other.name);
  const history = await itemHistory(page);
  await says(history, `Moved from ${owner.code} to ${other.code}`, "ZZ account merged");

  await press(page, "Archive");
  await press(page.getByRole("dialog", { name: `Archive item ${specNo}?` }), "Archive item");
  const archived = page.getByText("Specification · archived");
  await expect(archived).toBeVisible();
  await expect(page.getByRole("button", { name: "Move" })).toHaveCount(0);
  await expect(history).toContainText("Archived");

  await press(page, "Restore");
  await expect(archived).toBeHidden();
  await expect(history).toContainText("Restored");
});

test("archives old items after a preview and restores one from the archive", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc, "ZZ Clean-up");
  const first = await newSpec(rpc, customer.code);
  const second = await newSpec(rpc, customer.code);

  await page.goto("/specs");
  const dialog = await openDialog(page, "Archive old items", "Archive old items");
  // Specs created today count as old for a cut-off after today.
  await dialog.getByLabel("Not ordered since").fill(businessDaysFromToday(2));
  await chooseCustomer(dialog, customer.code);
  await press(dialog, "Preview");

  await shows(dialog, "2 items will be archived.");
  const list = dialog.getByRole("table", { name: "Items to archive" });
  await expect(rowWith(list, first)).toContainText("Never");
  await expect(rowWith(list, second)).toBeVisible();
  await closeWith(dialog, "Archive 2 items");
  await expect(page.getByText("Archived 2 items")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(customer.code);
  await expect(page.getByText("No items match")).toBeVisible();

  await page.getByRole("tab", { name: "Archived" }).click();
  await page.getByRole("textbox", { name: "Search" }).fill(customer.code);
  const row = rowWith(page, first);
  await expect(row).toBeVisible();
  await row.click();
  await press(page.getByRole("dialog", { name: first }), "Restore");
  await expect(page.getByText(`Item ${first} restored`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(rowWith(page, second)).toBeVisible();
});
