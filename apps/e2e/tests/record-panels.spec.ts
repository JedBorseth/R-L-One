import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newCustomer, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Files, comments and history on the records that came after orders and jobs: goods receipts,
 * returns to suppliers, trips and CRM tasks. ZZ data only.
 */

// A 1×1 PNG, as a tablet's camera would hand over.
const photo = {
  name: "zz-damage.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
};

/** A receipt of 10 with 2 of them damaged. */
async function damagedReceipt(request: APIRequestContext) {
  const supplierCode = testCode(10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "sundry",
      supplierCode,
      lines: [
        {
          description: "ZZ stretch wrap",
          quantity: 10,
          unitCode: "EAC",
          price: 2.5,
          dueOn: businessDaysFromToday(3),
        },
      ],
    },
  );
  const grn = await rpc<{ grnNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "receiveGoods",
    {
      poNo: po.poNo,
      lines: [
        { poLineId: po.lines[0]!.id, quantity: 10, damagedQty: 2, damageNote: "ZZ crushed corner" },
      ],
    },
  );
  return { grnNo: grn.grnNo, grnLineId: grn.lines[0]!.id };
}

test("keeps a photo of damaged goods, a comment and history on the receipt", async ({
  browser,
  request,
}) => {
  const { grnNo } = await damagedReceipt(request);
  // A tablet: Take photo shows on a touch screen.
  const context = await browser.newContext({ storageState: STAFF_STATE, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`/goods-in/${grnNo}`);
  await page.getByRole("button", { name: "Photos of the damage" }).click({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Documents" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const camera = page.getByLabel("Photo to upload");
  await expect(camera).toHaveAttribute("capture", "environment");
  await camera.setInputFiles(photo);
  await expect(page.getByRole("button", { name: "Open zz-damage.png" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Documents, 1" })).toBeVisible();

  await page.getByRole("tab", { name: "Comments" }).click();
  const thread = page.getByRole("tabpanel", { name: "Comments" });
  await thread.getByRole("combobox", { name: "Add a comment" }).fill("ZZ sent to the supplier");
  await thread.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(thread.getByTestId("comment")).toHaveCount(1);

  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
  await expect(history).toContainText("ZZ crushed corner");
  await expect(history).toContainText("Added file zz-damage.png");
  await expect(history).toContainText("Added comment");
  await context.close();
});

test("opens a return's files and history from its row", async ({ page, request }) => {
  const { grnNo, grnLineId } = await damagedReceipt(request);
  const { id } = await rpc<{ id: number }>(request, "returnToSupplier", {
    grnLineId,
    quantity: 2,
    reason: "ZZ crushed",
  });
  await page.goto(`/goods-in/${grnNo}`);
  const name = `Return to supplier ${id}`;
  await page
    .getByRole("button", { name: `Files and history of ${name}` })
    .click({ timeout: 30_000 });
  const sheet = page.getByRole("dialog", { name });
  await sheet.getByLabel("Files to upload").setInputFiles(photo);
  await expect(sheet.getByRole("button", { name: "Open zz-damage.png" })).toBeVisible();
  await expect(sheet).toContainText("ZZ crushed");
});

test("opens one CRM task from its link, with its comments and history", async ({
  page,
  request,
}) => {
  const customer = await newCustomer(request);
  const taskTypeCode = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "crm_task_type",
    code: taskTypeCode,
    description: `ZZ Call ${taskTypeCode}`,
  });
  const task = (notes: string) =>
    rpc<{ id: number }>(request, "createCrmTask", {
      customerCode: customer.code,
      taskTypeCode,
      dueOn: "2020-01-02",
      assignedTo: null,
      notes,
    });
  const { id } = await task(`ZZ one ${customer.code}`);
  await task(`ZZ other ${customer.code}`);
  const row = (notes: string) => page.getByRole("row").filter({ hasText: notes });

  await page.goto(`/crm?task=${id}`);
  await expect(row(`ZZ one ${customer.code}`)).toBeVisible({ timeout: 30_000 });
  await expect(row(`ZZ other ${customer.code}`)).toHaveCount(0);
  await row(`ZZ one ${customer.code}`)
    .getByRole("button", { name: /^Files and history of CRM task/ })
    .click();
  const sheet = page.getByRole("dialog", { name: /^CRM task for/ });
  await expect(sheet).toContainText(`ZZ one ${customer.code}`);
  await expect(sheet.getByText("No files yet")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Show the list" }).click();
  await expect(page).not.toHaveURL(/task=/);
});
