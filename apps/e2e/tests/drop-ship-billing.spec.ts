import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * What a load bills and what its Issue window says of it (docs/transport.md, "Shipped direct" and
 * "Not delivered yet"): goods a supplier delivers, and freight somebody else pays. ZZ data only.
 */

/** Another screen's change, or a first load, can take a moment. */
const SEEN = { timeout: 30_000 };

/** An order for 1,000 at 2.00 on a PO, not sent, whose supplier delivers to the customer. */
async function dropShipOrder(request: APIRequestContext) {
  const code = testCode();
  const supplierCode = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Direct ${code}` });
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ mailer",
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 100, priceEach: 2 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const order = await rpc<{ salesOrderNo: number; purchaseOrder: { poNo: number } }>(
    request,
    "enterBackToBackOrder",
    {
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
    },
  );
  const { poNo } = order.purchaseOrder;
  const po = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getPurchaseOrder", {
    poNo,
  });
  return {
    code,
    supplierName: `ZZ Supplier ${supplierCode}`,
    poNo,
    poLineId: po.lines[0]!.id,
    ref: `${order.salesOrderNo}/1`,
  };
}

/** The Create BOL dialog for the customer's one line ready to ship. */
async function createBol(page: Page, code: string, ref: string) {
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check(SEEN);
  await page.getByRole("button", { name: "Create shipment…" }).click();
  return page.getByRole("dialog", { name: "Create BOL" });
}

const shipmentOf = async (request: APIRequestContext, customerCode: string) => {
  const [bol] = await rpc<ReadonlyArray<{ despatchNo: number; invoiceNo: number }>>(
    request,
    "listDespatches",
    { customerCode },
  );
  if (!bol) throw new Error("the shipment was not made");
  return bol;
};

test("a drop-ship warns while its PO is not sent, and bills what the supplier delivered", async ({
  page,
  request,
}) => {
  const { code, supplierName, poNo, poLineId, ref } = await dropShipOrder(request);
  const dialog = await createBol(page, code, ref);

  // No truck of ours goes, whatever the customer's usual terms say.
  await expect(dialog.getByText("Supplier delivers · Any time")).toBeVisible(SEEN);
  // Nobody asked the supplier to ship: it says so, and who can, before anything is billed.
  const unsent = dialog.getByTestId("supplier-not-sent");
  await expect(unsent).toContainText(`PO ${poNo} has not been sent to ${supplierName}`);
  await expect(unsent).toContainText("Purchasing");
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Send the supplier its PO first");
  await unsent.getByRole("checkbox", { name: "The supplier already has this order" }).check();
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden(SEEN);
  const { despatchNo, invoiceNo } = await shipmentOf(request, code);
  const fromSupplier = page.getByRole("region", { name: "Shipped by the supplier" });
  await page.goto(`/despatches/${despatchNo}`);
  await expect(fromSupplier).toContainText("The supplier delivers these goods", SEEN);

  // The supplier delivers 800 in two loads. After the first, the Issue window says part came.
  const receive = (quantity: number, markComplete: boolean) =>
    rpc(request, "receiveGoods", {
      poNo,
      directToCustomer: true,
      lines: [{ poLineId, quantity, markComplete, acceptCompleteLine: true }],
    });
  await rpc(request, "recordPurchaseOrderSent", { poNo, method: "phone" });
  await receive(500, false);
  await page.reload();
  await expect(fromSupplier).toContainText("The supplier delivered some of these goods", SEEN);
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Issue", exact: true }).click(SEEN);
  const issue = page.getByRole("dialog");
  await expect(issue.getByRole("note", { name: "Not delivered yet" })).toContainText(
    `Only part delivered so far: PO ${poNo} is still open`,
  );
  await issue.getByRole("button", { name: "Cancel" }).click();

  // The rest never comes: the invoice bills the 800, and there is nothing left to warn of.
  await receive(300, true);
  await page.reload();
  await expect(page.getByText("$1,600.00").first()).toBeVisible(SEEN);
  await expect(page.getByRole("note", { name: "Not delivered yet" })).toHaveCount(0);
});

test("the Issue window says a pickup was not collected, and freight on a Collect load asks why", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const tax = await newTaxCode(request, 0);
  await rpc(request, "updateCustomer", {
    code,
    // An invoice can't be issued without one.
    taxCode: tax.code,
    deliveryMethod: "pickup",
    freightTerms: "collect",
  });
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ orderNo: number; lineNo: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const dialog = await createBol(page, code, `${line.orderNo}/${line.lineNo}`);

  // The customer pays the carrier, so freight of ours needs a reason.
  const freight = dialog.getByTestId("despatch-freight");
  await expect(freight).toContainText("None: the customer pays the carrier");
  await freight.getByRole("button", { name: "Add freight" }).click();
  await dialog.getByLabel("Freight amount").fill("95");
  await expect(freight.getByTestId("freight-reason")).toContainText(
    "freight on our invoice charges for it twice",
  );
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why this load bills freight");
  await dialog.getByLabel("Why bill it all the same?").fill("ZZ they asked us to arrange it");
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden(SEEN);

  const { despatchNo, invoiceNo } = await shipmentOf(request, code);
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByText("ZZ they asked us to arrange it")).toBeVisible(SEEN);

  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Issue", exact: true }).click(SEEN);
  const issue = page.getByRole("dialog");
  const note = issue.getByRole("note", { name: "Not delivered yet" });
  await expect(note).toContainText("Not collected yet");
  await expect(note.getByRole("link", { name: `BOL ${despatchNo}` })).toBeVisible();
  const twice = issue.getByRole("note", { name: "Freight somebody else pays" });
  await expect(twice).toContainText("the customer pays the carrier");
  await expect(twice).toContainText("Billed because: ZZ they asked us to arrange it");
  // It only tells: the invoice can still be issued.
  await issue.getByRole("button", { name: "Issue" }).click();
  await expect(issue).toBeHidden(SEEN);
});
