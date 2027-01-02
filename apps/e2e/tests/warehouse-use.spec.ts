import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";

// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Used in warehouse (Trello "Stock boxes: Used in warehouse button"): stock boxes our own
 * warehouse team uses come out of stock as warehouse use, apart from adjustments, and the parts
 * the warehouse uses are marked on the part and listed together.
 */

/** A ZZ customer's finished part with 100 free in stock. */
async function boxInStock(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Warehouse ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ warehouse packing carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 100,
    orderType: "sales_only",
    dueOn: businessDaysFromToday(10),
  });
  await rpc.adjustStock({
    partId: created.line.partId,
    quantityDelta: 100,
    reasonText: "ZZ e2e warehouse stock",
  });
  return { partId: created.line.partId, partNo: created.line.partNo };
}

test("takes stock the warehouse used out as warehouse use, and lists the parts it uses", async ({
  page,
  rpc,
}) => {
  const { partId, partNo } = await boxInStock(rpc);

  await page.goto(`/stock/${partId}`);
  await expect(page.getByRole("button", { name: "Edit part" })).toBeVisible();
  // A customer's own product gets the button only once it is marked as used in our warehouse.
  await expect(page.getByRole("button", { name: "Used in warehouse" })).toHaveCount(0);

  await page.getByRole("button", { name: "Edit part" }).click();
  const form = page.getByRole("dialog", { name: "Edit part" });
  await form.getByLabel("Used in our warehouse").check();
  await form.getByRole("button", { name: "Save part" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Saved ${partNo}`)).toBeVisible();

  // Take 12 out, with a note.
  await page.getByRole("button", { name: "Used in warehouse" }).click();
  const dialog = page.getByRole("dialog", { name: "Used in warehouse" });
  await expect(dialog).toContainText("100 free");
  await dialog.getByLabel("Quantity used").fill("120");
  await dialog.getByRole("button", { name: "Take out of stock" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Only 100 free in stock.");
  await dialog.getByLabel("Quantity used").fill("12");
  await dialog.getByLabel("Note (optional)").fill("ZZ packing bench");
  await dialog.getByRole("button", { name: "Take out of stock" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`12 ${partNo} used in warehouse`)).toBeVisible();

  // The movement is warehouse use, not an adjustment, with the note and who made it.
  const movement = page.getByRole("row").filter({ hasText: "ZZ packing bench" });
  await expect(movement).toHaveCount(1);
  await expect(movement).toContainText("Warehouse use");
  await expect(movement).toContainText("-12");
  await expect(movement).toContainText("88");

  // The Inventory audit filters it by its own type.
  await page.goto(`/stock/movements?part=${partId}&type=warehouse_use`);
  await expect(page.getByRole("heading", { name: "Inventory audit", level: 1 })).toBeVisible();
  const audit = page.getByRole("row").filter({ hasText: partNo });
  await expect(audit).toHaveCount(1);
  await expect(audit).toContainText("ZZ packing bench");

  // The parts used in our warehouse list together.
  await page.goto("/stock?type=warehouseUse");
  await expect(page.getByRole("tab", { name: /^Warehouse use/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByPlaceholder("Search parts…").fill(partNo);
  const row = page.getByRole("row").filter({ hasText: partNo });
  await expect(row).toHaveCount(1);

  // Its sheet has the badge and the button too.
  await row.click();
  const sheet = page.getByRole("dialog", { name: partNo });
  await expect(sheet.getByText("Used in our warehouse")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Used in warehouse" })).toBeEnabled();
});
