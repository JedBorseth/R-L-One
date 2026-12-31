import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * A line set to be made can ship from stock instead. Its job was left open, its board still on the
 * list to buy, with nobody told: shipping says so, and the BOL and the order offer to cancel it.
 */
test("shipping from stock says the job is still open, and the BOL cancels it", async ({
  page,
  request,
}) => {
  const supplierCode = testCode();
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const { orderNo, woNo } = await newJob(request, { supplierMaterialId: price.id });
  const { partId } = await rpc<{ partId: number }>(request, "getWorksOrder", { woNo });
  await rpc(request, "adjustStock", {
    partId,
    quantityDelta: 1000,
    reasonText: "ZZ e2e boxes in stock",
    confirmSharedStock: true,
  });
  const stillOpen = page.getByRole("region", { name: `Job ${woNo} still open` });

  await page.goto(`/orders/${orderNo}`);
  const next = page.getByRole("status", { name: "Next step" });
  await next.getByRole("link", { name: "Ship this order" }).click({ timeout: 30_000 });
  await expect(page.getByRole("checkbox", { name: `Select line ${orderNo}/1` })).toBeChecked({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Create shipment…" }).click();

  // Said before it ships, and only for a line that ships in full.
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  const warning = dialog.getByRole("note", { name: "Jobs left open" });
  await expect(warning).toContainText(`Job ${woNo} to make these has not started`);
  await expect(warning).toContainText("its board is still on the list to buy");
  const quantity = dialog.getByRole("spinbutton", {
    name: `Quantity to ship for line ${orderNo}/1`,
  });
  await quantity.fill("400");
  await expect(warning).toHaveCount(0);
  await quantity.fill("1000");
  await expect(warning).toBeVisible();
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();

  // Nothing is cancelled by itself: the BOL says so, and so do the order and Board to order.
  const bol = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(bol.getByRole("region", { name: `Job ${woNo} still open` })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto("/board-to-order");
  const proposal = page.getByTestId(`proposal-${woNo}`);
  await expect(proposal).toContainText("Order shipped", { timeout: 30_000 });
  await page.getByRole("button", { name: "Tick all" }).click();
  await expect(proposal.getByRole("checkbox")).not.toBeChecked();

  await page.goto(`/orders/${orderNo}`);
  await expect(stillOpen).toContainText("its board is still on the list to buy", {
    timeout: 30_000,
  });
  await stillOpen.getByRole("button", { name: `Cancel job ${woNo}` }).click();
  const cancel = page.getByRole("dialog", { name: `Cancel job ${woNo}?` });
  await cancel.getByRole("button", { name: "Cancel job", exact: true }).click();
  await expect(cancel).toBeHidden();
  await expect(stillOpen).toHaveCount(0);

  // The job and its board are gone with it.
  await page.goto("/board-to-order");
  await expect(page.getByRole("heading", { name: "Board to order", level: 1 })).toBeVisible();
  await expect(proposal).toHaveCount(0);
  expect(await rpc(request, "getWorksOrder", { woNo })).toMatchObject({ status: "cancelled" });
});
