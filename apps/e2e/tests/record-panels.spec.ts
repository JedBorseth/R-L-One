import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { addComment, newTaskType, sundryPo, tabIsOpen } from "./office-helpers.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { openDialog, photo, press, rowWith, says } from "./screen.ts";

/**
 * Files, comments and history on the records that came after orders and jobs: goods receipts,
 * returns to suppliers, trips and CRM tasks. ZZ data only.
 */

const damage = photo("zz-damage.png");

/** A receipt of 10 with 2 of them damaged. */
async function damagedReceipt(rpc: Rpc) {
  const { poNo, lineIds } = await sundryPo(rpc, "ZZ Supplier", {
    description: "ZZ stretch wrap",
    quantity: 10,
    price: 2.5,
    dueOn: businessDaysFromToday(3),
  });
  const grn = await rpc.receiveGoods({
    poNo,
    lines: [
      { poLineId: lineIds[0]!, quantity: 10, damagedQty: 2, damageNote: "ZZ crushed corner" },
    ],
  });
  return { grnNo: grn.grnNo, grnLineId: grn.lines[0]!.id };
}

test("keeps a photo of damaged goods, a comment and history on the receipt", async ({
  browser,
  rpc,
}) => {
  const { grnNo } = await damagedReceipt(rpc);
  // A tablet: Take photo shows on a touch screen.
  const context = await browser.newContext({ storageState: STAFF_STATE, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`/goods-in/${grnNo}`);
  await press(page, "Photos of the damage", { timeout: 30_000 });
  await tabIsOpen(page, "Documents");
  const camera = page.getByLabel("Photo to upload");
  await expect(camera).toHaveAttribute("capture", "environment");
  await camera.setInputFiles(damage);
  await expect(page.getByRole("button", { name: "Open zz-damage.png" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Documents, 1" })).toBeVisible();

  await page.getByRole("tab", { name: "Comments" }).click();
  const thread = page.getByRole("tabpanel", { name: "Comments" });
  await addComment(thread, "ZZ sent to the supplier");
  await expect(thread.getByTestId("comment")).toHaveCount(1);

  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
  await says(history, "ZZ crushed corner", "Added file zz-damage.png", "Added comment");
  await context.close();
});

test("opens a return's files and history from its row", async ({ page, rpc }) => {
  const { grnNo, grnLineId } = await damagedReceipt(rpc);
  const { id } = await rpc.returnToSupplier({ grnLineId, quantity: 2, reason: "ZZ crushed" });
  await page.goto(`/goods-in/${grnNo}`);
  const name = `Return to supplier ${id}`;
  const sheet = await openDialog(page, `Files and history of ${name}`, name, { timeout: 30_000 });
  await sheet.getByLabel("Files to upload").setInputFiles(damage);
  await expect(sheet.getByRole("button", { name: "Open zz-damage.png" })).toBeVisible();
  await expect(sheet).toContainText("ZZ crushed");
});

test("opens one CRM task from its link, with its comments and history", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const { code: taskTypeCode } = await newTaskType(rpc);
  const task = (notes: string) =>
    rpc.createCrmTask({
      customerCode: customer.code,
      taskTypeCode,
      dueOn: "2020-01-02",
      assignedTo: null,
      notes,
    });
  const { id } = await task(`ZZ one ${customer.code}`);
  await task(`ZZ other ${customer.code}`);
  const row = (notes: string) => rowWith(page, notes);

  await page.goto(`/crm?task=${id}`);
  await expect(row(`ZZ one ${customer.code}`)).toBeVisible();
  await expect(row(`ZZ other ${customer.code}`)).toHaveCount(0);
  const sheet = await openDialog(
    row(`ZZ one ${customer.code}`),
    /^Files and history of CRM task/,
    /^CRM task for/,
  );
  await expect(sheet).toContainText(`ZZ one ${customer.code}`);
  await expect(sheet.getByText("No files yet")).toBeVisible();
  await page.keyboard.press("Escape");
  await press(page, "Show the list");
  await expect(page).not.toHaveURL(/task=/);
});
