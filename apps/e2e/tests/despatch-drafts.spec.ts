import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { restChoice, restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * Draft despatch notes (PCKt027 / PCKt028) and the delivery requirements' report types that
 * follow them (SOPe017), the balance list (PCKt031), and despatching a trip's drops for one
 * customer (PCKt009). Every record is a made-up ZZ one.
 */

type Ready = {
  salesOrderLineId: number;
  orderNo: number;
  lineNo: number;
  customerCode: string;
};

/** A made-up customer's order line for 1,000, due in 10 days, with `stock` booked to stock. */
async function readyLine(page: Page, stock: number) {
  const job = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: stock });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: job.code,
    includeWithoutStock: true,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { ...job, line, ref: `${line.orderNo}/${line.lineNo}` };
}

async function openDialog(page: Page, code: string, ref: string) {
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create shipment…" }).click();
  return page.getByRole("dialog", { name: "Create BOL" });
}

test("saves a draft note, lists it as not confirmed, prints it and confirms it", async ({
  page,
}) => {
  const { code, orderNo, ref, woNo } = await readyLine(page, 1000);
  const dialog = await openDialog(page, code, ref);
  await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("400");
  await dialog.getByRole("spinbutton", { name: `Pallets for line ${ref}` }).fill("2");
  await restFollows(dialog, ref);
  await dialog.getByRole("button", { name: "Save as draft" }).click();

  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+$/, { timeout: 30_000 });
  const draftNo = Number(page.url().split("/").pop());
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`D${draftNo}`);
  await expect(page.getByText("To confirm").first()).toBeVisible();
  // Nothing has shipped: the order line still owes all 1,000.
  const lineRow = page.getByRole("row").filter({ hasText: ref });
  await expect(lineRow).toContainText("400");
  await expect(lineRow).toContainText("1,000");
  await expect(lineRow).toContainText("Will follow");

  // The delivery requirements: on a draft not yet confirmed, not among "note not printed".
  await page.goto(`/despatch/requirements?customer=${code}&report=not_confirmed`);
  const requirement = page.getByRole("row").filter({ hasText: ref });
  await expect(requirement).toContainText(`D${draftNo}`, { timeout: 30_000 });
  await page.goto(`/despatch/requirements?customer=${code}&report=not_printed`);
  await expect(page.getByText("No open order lines are due in these dates.")).toBeVisible({
    timeout: 30_000,
  });

  // The draft note prints for picking.
  await page.goto(`/despatches/drafts/${draftNo}/print`);
  const draftPdf = await downloadPdf(page);
  // Shop-floor paperwork: one page.
  expect(draftPdf.pages).toHaveLength(1);
  expect(draftPdf.text).toContain("Not a BOL");
  expect(draftPdf.text).toContain(ref);
  // The line's job, so the pickers can find its pallets: right after its order and line.
  expect(draftPdf.text).toContain("Job #");
  expect(draftPdf.text).toContain(`${ref} ${woNo} `);
  // And the pallet itself: which one, how many off it, and where it stands.
  expect(draftPdf.text).toMatch(/#\d+ × 400 \S+/);

  // Confirm with what was loaded: 380 of the 400. What was said of the rest is not asked again.
  await page.goto(`/despatches/drafts/${draftNo}`);
  await page.getByRole("button", { name: "Confirm shipment…" }).click();
  const confirm = page.getByRole("dialog", { name: `Confirm D${draftNo}` });
  await expect(
    restChoice(confirm, ref).getByRole("radio", { name: /^The rest will follow/ }),
  ).toBeChecked();
  await confirm.getByRole("spinbutton", { name: `Quantity loaded for line ${ref}` }).fill("380");
  // Nothing more will ship after all: close the line on it.
  await restChoice(confirm, ref)
    .getByRole("radio", { name: "Close the line 620 short: the rest never ships" })
    .click();
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(page).toHaveURL(/\/despatches\/\d+$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("BOL");
  await expect(page.getByRole("row").filter({ hasText: ref })).toContainText("380");

  const draft = await rpc<{ status: string; despatchNo: number | null }>(
    page.request,
    "getDraftDespatch",
    { draftNo },
  );
  expect(draft.status).toBe("confirmed");
  expect(page.url()).toContain(`/despatches/${draft.despatchNo}`);
  const order = await rpc<{ status: string }>(page.request, "getSalesOrder", { orderNo });
  expect(order.status).toBe("complete");
});

test("ships the pallet that was loaded, not the one on the pick list", async ({ page }) => {
  const { line, ref } = await readyLine(page, 1000);
  type Pallets = ReadonlyArray<{
    pallets: ReadonlyArray<{ palletId: number; quantity: number }>;
  }>;
  const linePallets = async () =>
    (
      await rpc<Pallets>(page.request, "listLinePallets", {
        salesOrderLineIds: [line.salesOrderLineId],
      })
    )[0]!.pallets;
  const [picked] = await linePallets();
  if (!picked) throw new Error("the job's stock is on no pallet");
  // A second pallet of the box, in a rack of its own.
  const rack = testCode("R", 10);
  await rpc(page.request, "upsertReferenceCode", {
    kind: "location",
    code: rack,
    description: "ZZ e2e rack",
  });
  const [stocked] = await rpc<ReadonlyArray<{ partId: number }>>(page.request, "listPallets", {
    palletId: picked.palletId,
  });
  const other = await rpc<{ id: number }>(page.request, "adjustStock", {
    partId: stocked?.partId,
    quantityDelta: 500,
    locationCode: rack,
    reasonText: "ZZ e2e second pallet",
  });
  const draft = await rpc<{ draftNo: number; customerCode: string }>(
    page.request,
    "createDraftDespatch",
    {
      customerCode: line.customerCode,
      lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 200 }],
    },
  );

  await rpc(page.request, "markDraftDespatchPrinted", { draftNo: draft.draftNo });

  await page.goto(`/despatches/drafts/${draft.draftNo}`);
  await page.getByRole("button", { name: "Confirm shipment…" }).click({ timeout: 30_000 });
  const confirm = page.getByRole("dialog", { name: `Confirm D${draft.draftNo}` });
  const from = (palletId: number) =>
    confirm.getByRole("spinbutton", { name: `Loaded from pallet ${palletId} for line ${ref}` });
  // The pick list's pallet stands until somebody says otherwise.
  await expect(from(picked.palletId)).toHaveValue("200");
  // Only another draft's pick list is worth a warning, not its own.
  await expect(confirm.getByText(/on D\d+'s pick list/)).toHaveCount(0);
  await confirm.getByRole("button", { name: /other pallets?$/ }).click();
  await from(picked.palletId).fill("");
  // 10 short, off the pallet that went.
  await from(other.id).fill("190");
  await expect(
    confirm.getByRole("spinbutton", { name: `Quantity loaded for line ${ref}` }),
  ).toHaveValue("190");
  await restFollows(confirm, ref);
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(page).toHaveURL(/\/despatches\/\d+$/, { timeout: 30_000 });

  const left = new Map((await linePallets()).map((p) => [p.palletId, p.quantity]));
  expect([left.get(picked.palletId), left.get(other.id)]).toEqual([picked.quantity, 310]);
});

test("cancels a draft note", async ({ page }) => {
  const { code, line } = await readyLine(page, 200);
  const draft = await rpc<{ draftNo: number }>(page.request, "createDraftDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 200 }],
  });
  await page.goto("/despatch");
  await page.getByRole("tab", { name: /Draft notes/ }).click();
  await page.getByPlaceholder("Search drafts…").fill(code);
  await page.getByRole("link", { name: `D${draft.draftNo}`, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`D${draft.draftNo}`);
  await page.getByRole("button", { name: "Cancel draft" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel D${draft.draftNo}` });
  await dialog.getByLabel("Reason").fill("ZZ customer asked to wait");
  await dialog.getByRole("button", { name: "Cancel draft" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("ZZ customer asked to wait")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm shipment…" })).toBeHidden();
});

test("prints a balance list of what goes and what is still owed", async ({ page }) => {
  const { code, ref } = await readyLine(page, 100);
  await page.goto(`/despatch/balance-list?customer=${code}&dueBy=${businessDaysFromToday(30)}`);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  await page.getByRole("spinbutton", { name: `Ship quantity for line ${ref}` }).fill("600");
  await page.getByRole("button", { name: "Print balance list" }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.fileName).toMatch(new RegExp(`^balance-list-${code}-.*\\.pdf$`));
  expect(pdf.text).toContain(ref);
  // Required 1,000, despatching 600, leaves 400 owed.
  expect(pdf.text).toContain("1,000 600 400");
});

test("ships a trip's planned lines for one customer onto the trip", async ({ page }) => {
  const { code, line, ref } = await readyLine(page, 1000);
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await rpc(page.request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(page.request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 20,
    maxWeightLb: 40_000,
    usualDriverCode: driverCode,
  });
  try {
    const trip = await rpc<{ tripNo: number }>(page.request, "createTrip", {
      tripDate: businessToday(),
      truckCode,
    });
    await rpc(page.request, "planOrderLines", {
      tripNo: trip.tripNo,
      salesOrderLineIds: [line.salesOrderLineId],
    });

    await page.goto(`/despatch?trip=${trip.tripNo}&customer=${code}`);
    await expect(page.getByText(`Shipping RT-${trip.tripNo} for ${code}`)).toBeVisible({
      timeout: 30_000,
    });
    // The trip's lines for the customer start selected.
    await expect(page.getByRole("checkbox", { name: `Select line ${ref}` })).toBeChecked();
    await page.getByRole("button", { name: "Create shipment…" }).click();
    const dialog = page.getByRole("dialog", { name: "Create BOL" });
    await dialog.getByRole("button", { name: "Ship and invoice" }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    const after = await rpc<{ stops: ReadonlyArray<{ despatchNo: number }> }>(
      page.request,
      "getTrip",
      { tripNo: trip.tripNo },
    );
    expect(after.stops).toHaveLength(1);
  } finally {
    await rpc(page.request, "setTruckActive", { code: truckCode, active: false });
  }
});

test("ships a back-to-back line straight from the supplier with no stock", async ({ page }) => {
  const request = page.request;
  const customer = testCode("", 10);
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Drop Ship ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ bought-in tray",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 64,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    palletQty: 100,
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  // The finished part is made with the spec's first order.
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 100,
    price: 2,
    dueOn: businessDaysFromToday(15),
  });
  const supplier = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Supplier ${supplier}` });
  const site = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: customer,
    name: "ZZ Site",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  const order = await rpc<{ salesOrderNo: number; purchaseOrder: { poNo: number } }>(
    request,
    "enterBackToBackOrder",
    {
      customerCode: customer,
      supplierCode: supplier,
      deliveryAddressId: site.id,
      deliverTo: "customer",
      lines: [
        { specNo: spec.specNo, quantity: 250, sellPrice: 2, dueOn: businessDaysFromToday(20) },
      ],
    },
  );
  const ref = `${order.salesOrderNo}/1`;
  const poNo = order.purchaseOrder.poNo;

  // Some of the item on our own shelf changes nothing: the supplier still ships this line.
  const [part] = await rpc<Array<{ id: number }>>(request, "listParts", {
    search: spec.specNo,
    kind: "finished",
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part!.id,
    quantityDelta: 40,
    reasonText: "ZZ e2e drop-ship",
  });

  // Listed with the PO that delivers it.
  // A wide window, so the list has room for its Back-to-back PO column whatever else it holds.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(customer);
  await expect(page.getByRole("columnheader", { name: "Back-to-back PO" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: ref })
      .getByRole("link", { name: String(poNo) }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(
    dialog.getByRole("checkbox", { name: `Supplier ships line ${ref} direct` }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }),
  ).toHaveValue("250");
  await dialog.getByRole("checkbox", { name: "The supplier already has this order" }).check();
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
});
