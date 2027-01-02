import { expect, type Rpc, test } from "./fixtures.ts";
import { CARTON, customerNamed, orderItem, priceAndApprove } from "./records.ts";
import { openDialog, pickAction, rowWith } from "./screen.ts";

/** A customer's approved box, ordered with a job: the box was drawn 18 5/16" long. */
async function orderedBox(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Item change");
  const spec = await rpc.createSpec({ customerCode: code, description: "ZZ test RSC", ...CARTON });
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  const created = await orderItem(rpc, spec.specNo, 1000, { price: 1.5, dueIn: 10 });
  return {
    code,
    specNo: spec.specNo,
    orderNo: created.order.orderNo,
    woNo: created.line.worksOrderNo!,
  };
}

test("puts a line on the corrected version, and offers its job sheet", async ({ page, rpc }) => {
  const { specNo, orderNo, woNo } = await orderedBox(rpc);
  // The fix is made as a new version, approved.
  await rpc.raiseSpecVersion({ specNo, versionReason: "ZZ wrong length" });
  await rpc.updateSpecVersion({ specNo, versionNo: 2, length16ths: 300 });
  await rpc.setSpecStatus({ specNo, versionNo: 2, status: "approved" });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await pickAction(page, "Actions for line 1", "Change item or version…");
  const dialog = page.getByRole("dialog", { name: "Change line 1's item" });
  await expect(dialog).toBeVisible();
  // The latest version is proposed.
  await expect(dialog.getByRole("combobox", { name: "Version" })).toContainText(`${specNo}.1`);
  const done = await openDialog(dialog, "Change item", `Line 1 is now for ${specNo}.1`);
  await expect(done).toBeVisible();
  await expect(done).toContainText("Its job moved with it.");
  await expect(done).toContainText(`Job ${woNo} is now for ${specNo}.1: print its job sheet.`);
  await expect(done.getByRole("link", { name: "Print job sheet" })).toBeVisible();
  await done.getByRole("button", { name: "Done" }).click();

  await expect(rowWith(page, `${specNo}.1`)).toBeVisible();
});

test("cancelling a line whose job made boxes asks where they go", async ({ page, rpc }) => {
  const { orderNo, woNo } = await orderedBox(rpc);
  await rpc.bookToStock({ woNo, quantity: 250, reason: "ZZ e2e made wrong" });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await pickAction(page, "Actions for line 1", "Cancel line…");
  const dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await expect(dialog).toContainText(`Job ${woNo} has started, so it is completed as it stands`);
  const confirm = dialog.getByRole("button", { name: "Cancel line", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("radio", { name: "Write them off to waste" }).check();
  await confirm.click();

  await expect(page.getByText("Line 1 cancelled")).toBeVisible();
  await expect(rowWith(page, "ZZ test RSC")).toContainText("Cancelled");
});
