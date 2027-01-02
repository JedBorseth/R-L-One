import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { supplierNamed } from "./office-helpers.ts";
import { closeWith, customerNamed, priceAndApprove } from "./records.ts";
import { isRefused, openDialog, press, says } from "./screen.ts";
import { createShipment, readyToShip, zeroRate } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * What a load bills and what its Issue window says of it (docs/transport.md, "Shipped direct" and
 * "Not delivered yet"): goods a supplier delivers, and freight somebody else pays. ZZ data only.
 */

/** Another screen's change, or a first load, can take a moment. */
const SEEN = { timeout: 30_000 };

/** An order for 1,000 at 2.00 on a PO, not sent, whose supplier delivers to the customer. */
async function dropShipOrder(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Direct");
  const supplierCode = await supplierNamed(rpc, "ZZ Supplier");
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: "ZZ mailer",
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await priceAndApprove(rpc, specNo, [{ quantity: 100, priceEach: 2 }]);
  const order = await rpc.enterBackToBackOrder({
    customerCode: code,
    supplierCode,
    deliverTo: "customer",
    lines: [
      {
        specNo,
        quantity: 1000,
        sellPrice: 2,
        supplierPrice: 0.8,
        dueOn: businessDaysFromToday(20),
        requiredBy: businessDaysFromToday(15),
      },
    ],
  });
  const { poNo } = order.purchaseOrder;
  const { lines } = await rpc.getPurchaseOrder({ poNo });
  return {
    code,
    supplierName: `ZZ Supplier ${supplierCode}`,
    poNo,
    poLineId: lines[0]!.id,
    ref: `${order.salesOrderNo}/1`,
  };
}

const shipmentOf = async (rpc: Rpc, customerCode: string) => {
  const [bol] = await rpc.listDespatches({ customerCode });
  if (!bol) throw new Error("the shipment was not made");
  return bol;
};

/** The Issue window of an invoice, and what it says of goods not delivered yet. */
async function issueWindow(page: Page) {
  const issue = await openDialog(page, "Issue", undefined, { exact: true, ...SEEN });
  return { issue, notDelivered: issue.getByRole("note", { name: "Not delivered yet" }) };
}

test("a drop-ship warns while its PO is not sent, and bills what the supplier delivered", async ({
  page,
  rpc,
}) => {
  const { code, supplierName, poNo, poLineId, ref } = await dropShipOrder(rpc);
  const dialog = await createShipment(page, code, ref);

  // No truck of ours goes, whatever the customer's usual terms say.
  await expect(dialog.getByText("Supplier delivers · Any time")).toBeVisible();
  // Nobody asked the supplier to ship: it says so, and who can, before anything is billed.
  const unsent = dialog.getByTestId("supplier-not-sent");
  await says(unsent, `PO ${poNo} has not been sent to ${supplierName}`, "Purchasing");
  await isRefused(dialog, "Ship and invoice", "Send the supplier its PO first");
  await unsent.getByRole("checkbox", { name: "The supplier already has this order" }).check();
  await closeWith(dialog, "Ship and invoice");
  const { despatchNo, invoiceNo } = await shipmentOf(rpc, code);
  const fromSupplier = page.getByRole("region", { name: "Shipped by the supplier" });
  await page.goto(`/despatches/${despatchNo}`);
  await expect(fromSupplier).toContainText("The supplier delivers these goods");

  // The supplier delivers 800 in two loads. After the first, the Issue window says part came.
  const receive = (quantity: number, markComplete: boolean) =>
    rpc.receiveGoods({
      poNo,
      directToCustomer: true,
      lines: [{ poLineId, quantity, markComplete, acceptCompleteLine: true }],
    });
  await rpc.recordPurchaseOrderSent({ poNo, method: "phone" });
  await receive(500, false);
  await page.reload();
  await expect(fromSupplier).toContainText("The supplier delivered some of these goods");
  await page.goto(`/invoices/${invoiceNo}`);
  const { issue, notDelivered } = await issueWindow(page);
  await expect(notDelivered).toContainText(`Only part delivered so far: PO ${poNo} is still open`);
  await press(issue, "Cancel");

  // The rest never comes: the invoice bills the 800, and there is nothing left to warn of.
  await receive(300, true);
  await page.reload();
  await expect(page.getByText("$1,600.00").first()).toBeVisible();
  await expect(page.getByRole("note", { name: "Not delivered yet" })).toHaveCount(0);
});

test("the Issue window says a pickup was not collected, and freight on a Collect load asks why", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc);
  // An invoice can't be issued without a tax code.
  await zeroRate(rpc, code);
  await rpc.updateCustomer({ code, deliveryMethod: "pickup", freightTerms: "collect" });
  const dialog = await createShipment(page, code, ref);

  // The customer pays the carrier, so freight of ours needs a reason.
  const freight = dialog.getByTestId("despatch-freight");
  await expect(freight).toContainText("None: the customer pays the carrier");
  await press(freight, "Add freight");
  await dialog.getByLabel("Freight amount").fill("95");
  await expect(freight.getByTestId("freight-reason")).toContainText(
    "freight on our invoice charges for it twice",
  );
  await isRefused(dialog, "Ship and invoice", "Say why this load bills freight");
  await dialog.getByLabel("Why bill it all the same?").fill("ZZ they asked us to arrange it");
  await closeWith(dialog, "Ship and invoice");

  const { despatchNo, invoiceNo } = await shipmentOf(rpc, code);
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByText("ZZ they asked us to arrange it")).toBeVisible();

  await page.goto(`/invoices/${invoiceNo}`);
  const { issue, notDelivered } = await issueWindow(page);
  await expect(notDelivered).toContainText("Not collected yet");
  await expect(notDelivered.getByRole("link", { name: `BOL ${despatchNo}` })).toBeVisible();
  const twice = issue.getByRole("note", { name: "Freight somebody else pays" });
  await says(
    twice,
    "the customer pays the carrier",
    "Billed because: ZZ they asked us to arrange it",
  );
  // It only tells: the invoice can still be issued.
  await closeWith(issue, "Issue");
});
