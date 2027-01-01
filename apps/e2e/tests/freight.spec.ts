import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number };

/**
 * Freight (docs/transport.md, "Freight"). The method is one company-wide setting that starts
 * at "No automatic freight"; this test picks one and puts it back. Only a customer with a
 * priced delivery code and Apply Delivery Charge ticked gets freight, so other tests running
 * meanwhile see no change.
 */
test("proposes freight from the delivery code, and the shipper changes or removes it", async ({
  page,
}) => {
  const deliveryCode = testCode("D", 8);
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await rpc(page.request, "upsertReferenceCode", {
    kind: "delivery_code",
    code: deliveryCode,
    description: "ZZ freight run",
    attributes: { price: 25 },
  });
  await rpc(page.request, "upsertReferenceCode", {
    kind: "zone",
    code: zone,
    description: "ZZ zone",
    attributes: { price: 10 },
  });
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "updateCustomer", {
    code,
    deliveryCode,
    applyDeliveryCharge: true,
  });
  await rpc(page.request, "bookToStock", { woNo, quantity: 250 });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const ref = `${line.orderNo}/${line.lineNo}`;

  try {
    // Setup > Freight: pick the method, and map a post code to a zone.
    await page.goto("/setup/freight");
    const method = page.getByRole("combobox", { name: "How freight is worked out" });
    await expect(method).toContainText("No automatic freight");
    await method.click();
    await page.getByRole("option", { name: "Delivery code price" }).click();
    await page.getByRole("button", { name: "Save freight settings" }).click();
    await expect(page.getByText("Freight settings saved")).toBeVisible();

    await page.getByRole("button", { name: "New post code" }).click();
    const dialog = page.getByRole("dialog", { name: "New post code" });
    await dialog.getByLabel("Post code", { exact: true }).fill(postcode.toLowerCase());
    await dialog.getByRole("combobox", { name: "Zone" }).click();
    await page.getByRole("option", { name: `${zone} · ZZ zone` }).click();
    await dialog.getByRole("button", { name: "Save post code" }).click();
    await expect(dialog).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: postcode });
    await expect(row).toContainText(zone);

    // The despatch dialog proposes the delivery code's price; the shipper changes it.
    await page.goto("/despatch");
    await page.getByPlaceholder("Search lines…").fill(code);
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
    await page.getByRole("button", { name: "Create shipment…" }).click();
    const create = page.getByRole("dialog", { name: "Create BOL" });
    const freight = create.getByTestId("despatch-freight");
    await expect(freight).toContainText("Freight: ZZ freight run");
    await expect(freight).toContainText("25.00");
    await expect(freight).toContainText(`Delivery code ${deliveryCode}`);
    await freight.getByRole("button", { name: "Change freight" }).click();
    await create.getByLabel("Freight amount").fill("30");
    await restFollows(create, ref);
    await create.getByRole("button", { name: "Ship and invoice" }).click();
    await expect(create).toBeHidden();

    const [despatch] = await rpc<ReadonlyArray<{ despatchNo: number }>>(
      page.request,
      "listDespatches",
      { customerCode: code },
    );
    if (!despatch) throw new Error("the shipment was not made");

    // On the BOL: the typed freight, removed, then worked out again from the settings.
    await page.goto(`/despatches/${despatch.despatchNo}`);
    await expect(page.getByText("Freight: ZZ freight run · $30.00 (typed)")).toBeVisible();
    await page.getByRole("button", { name: "Change freight" }).click();
    let edit = page.getByRole("dialog", { name: `Freight on BOL ${despatch.despatchNo}` });
    await edit.getByRole("button", { name: "Remove freight" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText("Freight removed")).toBeVisible();

    await page.getByRole("button", { name: "Change freight" }).click();
    edit = page.getByRole("dialog", { name: `Freight on BOL ${despatch.despatchNo}` });
    await edit.getByRole("button", { name: "Work out again" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByText("Freight: ZZ freight run · $25.00", { exact: true })).toBeVisible();
  } finally {
    const settings = await rpc<Record<string, unknown>>(page.request, "getFreightSettings", null);
    await rpc(page.request, "updateFreightSettings", {
      method: "none",
      singleWallQty: settings.singleWallQty,
      doubleWallQty: settings.doubleWallQty,
      palletLengthIn: settings.palletLengthIn,
      palletWidthIn: settings.palletWidthIn,
    });
  }
});

/**
 * A post code's colour highlights its rows on the delivery schedules (PCKm020), and an
 * account in no zone takes its post code's zone.
 */
test("highlights a post code's rows on the delivery schedules", async ({ page }) => {
  // Wide enough for the Zone column.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await rpc(page.request, "upsertReferenceCode", { kind: "zone", code: zone, description: "ZZ" });
  const { code, orderNo } = await newJob(page.request);
  await rpc(page.request, "updateCustomer", { code, postcode: `${postcode}7` });
  await rpc(page.request, "saveDeliveryPostCode", {
    postcode,
    allCodes: true,
    zoneCode: zone,
    colour: "pink",
  });
  const due = businessDaysFromToday(10);
  try {
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const row = page.getByRole("row").filter({ hasText: `${orderNo}/1` });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveAttribute("data-postcode-colour", "pink");
    await expect(row).toContainText(zone);

    await page.goto(`/trips/by-day?from=${due}`);
    const dayRow = page.getByRole("row").filter({ hasText: `${orderNo}/1` });
    await expect(dayRow).toBeVisible({ timeout: 30_000 });
    await expect(dayRow).toHaveAttribute("data-postcode-colour", "pink");
  } finally {
    await rpc(page.request, "deleteDeliveryPostCode", { postcode });
  }
});

/** A freight zone at 40 a pallet from 1, 30 from 4, minimum 90, for a city only this test uses. */
const zoneOnCard = async (page: Page, zone: string, city: string) => {
  await page.goto("/setup/freight");
  await page.getByRole("button", { name: "New freight zone" }).click();
  const dialog = page.getByRole("dialog", { name: "New freight zone" });
  await dialog.getByRole("combobox", { name: "Zone" }).click();
  await page.getByRole("option", { name: `${zone} · ZZ north` }).click();
  await dialog.getByLabel("Minimum").fill("90");
  await dialog.getByLabel("Standard, row 1").fill("40");
  await dialog.getByRole("button", { name: "Add row" }).click();
  await dialog.getByLabel("From pallets, row 2").fill("4");
  await dialog.getByLabel("Standard, row 2").fill("30");
  await dialog.getByLabel("Cities").fill(city);
  await dialog.getByRole("button", { name: "Save freight zone" }).click();
  await expect(dialog).toBeHidden();
};

/**
 * The zone rate card (docs/transport.md): a zone set up once gives a quote its delivered price
 * and an order its freight charge, each only when somebody picks it.
 */
test("proposes freight on a quote and an order from the zone rate card", async ({ page }) => {
  const zone = testCode("Z", 8);
  const city = `Zz${testCode("", 6).replace(/[^A-Z]/g, "")}ville`;
  await rpc(page.request, "upsertReferenceCode", {
    kind: "zone",
    code: zone,
    description: "ZZ north",
  });
  const { code, orderNo } = await newJob(page.request);
  await rpc(page.request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ Dock",
    city,
    isDefault: true,
  });
  try {
    await zoneOnCard(page, zone, city);
    await expect(page.getByRole("row").filter({ hasText: zone })).toContainText(
      "1+ $40.00, 4+ $30.00 a pallet",
    );

    // The quote offers the ship-to's zone: 1,000 at 500 a pallet is 2 pallets, the minimum.
    const quote = await rpc<{ quoteNo: number }>(page.request, "createQuote", {
      quoteType: "kitting",
      customerCode: code,
      title: "ZZ freight",
    });
    const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(page.request, "getQuote", {
      quoteNo: quote.quoteNo,
    });
    await rpc(page.request, "saveQuote", {
      quoteNo: quote.quoteNo,
      inputs: { ...inputs, piecesPerPallet: 500, columns: { mode: "qty", values: [1000, 2500] } },
    });
    await page.goto(`/quotes/${quote.quoteNo}`);
    await page.getByRole("button", { name: /^Pallets and freight/ }).click();
    await page.getByRole("button", { name: "Use this zone" }).click();
    await expect(page.getByRole("combobox", { name: "Freight zone" })).toHaveValue(zone);
    const freight = page.getByTestId("zone-freight");
    await expect(freight).toContainText("1,000: $90.00, $0.090 each");
    await expect(freight).toContainText("2,500: $150.00, $0.060 each");

    // The order: the pallets typed, the freight added as a charge that can be changed.
    await page.goto(`/orders/${orderNo}`);
    const panel = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Charges", exact: true }),
    });
    await panel.getByRole("button", { name: "Edit charges" }).click({ timeout: 30_000 });
    const charges = page.getByRole("dialog", { name: `Charges on order ${orderNo}` });
    await charges.getByRole("button", { name: "Work out freight" }).click();
    await charges.getByLabel("Pallets").fill("3");
    // The order ships to the account's own address, which is in no zone.
    await expect(charges).toContainText(/no freight zone|no city or post code/);
    await rpc(page.request, "updateCustomer", { code, city });
    await page.reload();
    await panel.getByRole("button", { name: "Edit charges" }).click({ timeout: 30_000 });
    await charges.getByRole("button", { name: "Work out freight" }).click();
    await charges.getByLabel("Pallets").fill("3");
    await charges.getByRole("button", { name: "Add $120.00 freight" }).click();
    await expect(charges.getByLabel("Charge 1 description")).toHaveValue("Freight: ZZ north");
    await expect(charges.getByLabel("Charge 1 value")).toHaveValue("120");
    await charges.getByRole("button", { name: "Save charges" }).click();
    await expect(charges).toBeHidden();
    await expect(panel).toContainText("Freight: ZZ north");
  } finally {
    await rpc(page.request, "deleteFreightZone", { zoneCode: zone }).catch(() => undefined);
  }
});
