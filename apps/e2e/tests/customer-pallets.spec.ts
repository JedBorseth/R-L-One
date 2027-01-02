import { expect, test } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/** Empty pallets a driver collected wait for accounts (docs/empty-pallets.md). */
test("accounts deals with the empty pallets collected on a BOL", async ({ page, rpc }) => {
  const { code, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 250 });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  const { despatchNo } = await rpc.createDespatch({
    customerCode: code,
    deliveryMethod: "carrier",
    lines: [{ salesOrderLineId: line!.salesOrderLineId, quantity: 250 }],
  });
  const size = `${testCode()} x 48`;
  await rpc.upsertReferenceCode({
    kind: "pallet_type",
    code: size,
    description: size,
  });
  await rpc.recordDeliveryWithoutTrip({
    despatchNo,
    outcome: "delivered",
    receiverName: "ZZ Receiver",
    note: "",
    capturedAt: new Date().toISOString(),
    idempotencyKey: `zz-pallets-${despatchNo}`,
    emptyPallets: [{ code: size, quantity: 4 }],
  });

  await page.goto(`/finance/pallets?customer=${code}`);
  const row = page.getByRole("row").filter({ hasText: String(despatchNo) });
  await expect(row).toContainText(`4 × ${size}`);
  // Billed for three, by hand: three of the four earn a credit.
  const { invoiceNo } = await rpc.createManualInvoice({
    customerCode: code,
    narrative: "ZZ pallets",
    lines: [{ description: "Pallets", quantity: 3, price: 12.5 }],
  });
  await page.reload();
  await expect(row).toContainText(`3 at $12.50 from invoice ${invoiceNo}`);
  await row.getByRole("button", { name: `Deal with pallets on BOL ${despatchNo}` }).click();
  const deal = page.getByRole("dialog", { name: `4 pallets back on BOL ${despatchNo}` });
  const due = deal.getByRole("region", { name: "Credit due" });
  await expect(due).toContainText("$37.50 before tax");
  await expect(due).toContainText("No credit for the other 1");
  await deal.getByLabel("No credit is due").check();
  await deal.getByLabel("Why no credit is due").fill("ZZ never charged for");
  await deal.getByRole("button", { name: "Save" }).click();
  await expect(deal).toBeHidden();
  await expect(page.getByText("No collected pallets are waiting.")).toBeVisible();

  await page.goto(`/finance/pallets?customer=${code}&show=done`);
  await expect(row).toContainText("Not needed: ZZ never charged for");
  await row.getByRole("button", { name: `Put back the pallets on BOL ${despatchNo}` }).click();
  await expect(page.getByText("No pallets collected.")).toBeVisible();
});
