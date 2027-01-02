import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";
import { addCode, closeWith } from "./records.ts";
import { choose, fillIn, openDialog, rowWith, says } from "./screen.ts";
import { restFollows } from "./shipping-helpers.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Freight (docs/transport.md, "Freight"). The method is one company-wide setting that starts
 * at "No automatic freight"; this test picks one and puts it back. Only a customer with a
 * priced delivery code and Apply Delivery Charge ticked gets freight, so other tests running
 * meanwhile see no change.
 */
test("proposes freight from the delivery code, and the shipper changes or removes it", async ({
  page,
  rpc,
}) => {
  const deliveryCode = testCode("D", 8);
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await addCode(rpc, "delivery_code", deliveryCode, "ZZ freight run", { price: 25 });
  await addCode(rpc, "zone", zone, "ZZ zone", { price: 10 });
  const { code, woNo } = await newJob(rpc);
  await rpc.updateCustomer({
    code,
    deliveryCode,
    applyDeliveryCharge: true,
  });
  await rpc.bookToStock({ woNo, quantity: 250 });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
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

    const dialog = await openDialog(page, "New post code", "New post code");
    await dialog.getByLabel("Post code", { exact: true }).fill(postcode.toLowerCase());
    await choose(dialog, "Zone", `${zone} · ZZ zone`);
    await closeWith(dialog, "Save post code");
    const row = rowWith(page, postcode);
    await expect(row).toContainText(zone);

    // The despatch dialog proposes the delivery code's price; the shipper changes it.
    await page.goto("/despatch");
    await page.getByPlaceholder("Search lines…").fill(code);
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
    const create = await openDialog(page, "Create shipment…", "Create BOL");
    const freight = create.getByTestId("despatch-freight");
    await says(freight, "Freight: ZZ freight run", "25.00", `Delivery code ${deliveryCode}`);
    await freight.getByRole("button", { name: "Change freight" }).click();
    await create.getByLabel("Freight amount").fill("30");
    await restFollows(create, ref);
    await closeWith(create, "Ship and invoice");

    const [despatch] = await rpc.listDespatches({ customerCode: code });
    if (!despatch) throw new Error("the shipment was not made");

    // On the BOL: the typed freight, removed, then worked out again from the settings.
    await page.goto(`/despatches/${despatch.despatchNo}`);
    await expect(page.getByText("Freight: ZZ freight run · $30.00 (typed)")).toBeVisible();
    let edit = await openDialog(page, "Change freight", `Freight on BOL ${despatch.despatchNo}`);
    await closeWith(edit, "Remove freight");
    await expect(page.getByText("Freight removed")).toBeVisible();

    await page.getByRole("button", { name: "Change freight" }).click();
    edit = page.getByRole("dialog", { name: `Freight on BOL ${despatch.despatchNo}` });
    await closeWith(edit, "Work out again");
    await expect(page.getByText("Freight: ZZ freight run · $25.00", { exact: true })).toBeVisible();
  } finally {
    const settings = await rpc.getFreightSettings();
    await rpc.updateFreightSettings({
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
test("highlights a post code's rows on the delivery schedules", async ({ page, rpc }) => {
  // Wide enough for the Zone column.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await addCode(rpc, "zone", zone, "ZZ");
  const { code, orderNo } = await newJob(rpc);
  await rpc.updateCustomer({ code, postcode: `${postcode}7` });
  await rpc.saveDeliveryPostCode({ postcode, allCodes: true, zoneCode: zone, colour: "pink" });
  const due = businessDaysFromToday(10);
  try {
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const row = rowWith(page, `${orderNo}/1`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-postcode-colour", "pink");
    await expect(row).toContainText(zone);

    await page.goto(`/trips/by-day?from=${due}`);
    const dayRow = rowWith(page, `${orderNo}/1`);
    await expect(dayRow).toBeVisible();
    await expect(dayRow).toHaveAttribute("data-postcode-colour", "pink");
  } finally {
    await rpc.deleteDeliveryPostCode({ postcode });
  }
});

/** A freight zone at 40 a pallet from 1, 30 from 4, minimum 90, for a city only this test uses. */
const zoneOnCard = async (page: Page, zone: string, city: string) => {
  await page.goto("/setup/freight");
  const dialog = await openDialog(page, "New freight zone", "New freight zone");
  await choose(dialog, "Zone", `${zone} · ZZ north`);
  await fillIn(dialog, { Minimum: "90", "Standard, row 1": "40" });
  await dialog.getByRole("button", { name: "Add row" }).click();
  await fillIn(dialog, { "From pallets, row 2": "4", "Standard, row 2": "30", Cities: city });
  await closeWith(dialog, "Save freight zone");
};

/**
 * The zone rate card (docs/transport.md): a zone set up once gives a quote its delivered price
 * and an order its freight charge, each only when somebody picks it.
 */
test("proposes freight on a quote and an order from the zone rate card", async ({ page, rpc }) => {
  const zone = testCode("Z", 8);
  const city = `Zz${testCode("", 6).replace(/[^A-Z]/g, "")}ville`;
  await addCode(rpc, "zone", zone, "ZZ north");
  const { code, orderNo } = await newJob(rpc);
  await rpc.createDeliveryAddress({ customerCode: code, name: "ZZ Dock", city, isDefault: true });
  try {
    await zoneOnCard(page, zone, city);
    await expect(rowWith(page, zone)).toContainText("1+ $40.00, 4+ $30.00 a pallet");

    // The quote offers the ship-to's zone: 1,000 at 500 a pallet is 2 pallets, the minimum.
    const quote = await rpc.createQuote({
      quoteType: "kitting",
      customerCode: code,
      title: "ZZ freight",
    });
    const { inputs } = await rpc.getQuote({ quoteNo: quote.quoteNo });
    await rpc.saveQuote({
      quoteNo: quote.quoteNo,
      inputs: { ...inputs, piecesPerPallet: 500, columns: { mode: "qty", values: [1000, 2500] } },
    });
    await page.goto(`/quotes/${quote.quoteNo}`);
    await page.getByRole("button", { name: /^Pallets and freight/ }).click();
    await page.getByRole("button", { name: "Use this zone" }).click();
    await expect(page.getByRole("combobox", { name: "Freight zone" })).toHaveValue(zone);
    const freight = page.getByTestId("zone-freight");
    await says(freight, "1,000: $90.00, $0.090 each", "2,500: $150.00, $0.060 each");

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
    await rpc.updateCustomer({ code, city });
    await page.reload();
    await panel.getByRole("button", { name: "Edit charges" }).click({ timeout: 30_000 });
    await charges.getByRole("button", { name: "Work out freight" }).click();
    await charges.getByLabel("Pallets").fill("3");
    await charges.getByRole("button", { name: "Add $120.00 freight" }).click();
    await expect(charges.getByLabel("Charge 1 description")).toHaveValue("Freight: ZZ north");
    await expect(charges.getByLabel("Charge 1 value")).toHaveValue("120");
    await closeWith(charges, "Save charges");
    await expect(panel).toContainText("Freight: ZZ north");
  } finally {
    await rpc.deleteFreightZone({ zoneCode: zone }).catch(() => undefined);
  }
});
