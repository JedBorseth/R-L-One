import { expect, test } from "./fixtures.ts";
import { manualInvoice } from "./invoice-helpers.ts";
import { testCode } from "./print-helpers.ts";
import { addCode, closeWith } from "./records.ts";
import { press, rowWith, says } from "./screen.ts";
import { readyToShip, shipLine } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/** Empty pallets a driver collected wait for accounts (docs/empty-pallets.md). */
test("accounts deals with the empty pallets collected on a BOL", async ({ page, rpc }) => {
  const { code, lineId } = await readyToShip(rpc, 250);
  const { despatchNo } = await shipLine(rpc, code, lineId, 250, { deliveryMethod: "carrier" });
  const size = `${testCode()} x 48`;
  await addCode(rpc, "pallet_type", size, size);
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
  const row = rowWith(page, String(despatchNo));
  await expect(row).toContainText(`4 × ${size}`);
  // Billed for three, by hand: three of the four earn a credit.
  const pallets = [{ description: "Pallets", quantity: 3, price: 12.5 }];
  const { invoiceNo } = await manualInvoice(rpc, code, pallets, { narrative: "ZZ pallets" });
  await page.reload();
  await expect(row).toContainText(`3 at $12.50 from invoice ${invoiceNo}`);
  await press(row, `Deal with pallets on BOL ${despatchNo}`);
  const deal = page.getByRole("dialog", { name: `4 pallets back on BOL ${despatchNo}` });
  const due = deal.getByRole("region", { name: "Credit due" });
  await says(due, "$37.50 before tax", "No credit for the other 1");
  await deal.getByLabel("No credit is due").check();
  await deal.getByLabel("Why no credit is due").fill("ZZ never charged for");
  await closeWith(deal, "Save");
  await expect(page.getByText("No collected pallets are waiting.")).toBeVisible();

  await page.goto(`/finance/pallets?customer=${code}&show=done`);
  await expect(row).toContainText("Not needed: ZZ never charged for");
  await press(row, `Put back the pallets on BOL ${despatchNo}`);
  await expect(page.getByText("No pallets collected.")).toBeVisible();
});
