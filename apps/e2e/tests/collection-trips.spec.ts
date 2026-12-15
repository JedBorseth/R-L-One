import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * Collections from suppliers: the collection schedule's status and trip (OrderlineBOX
 * PCKe019) and collection trips (PCKm031). ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

async function setUp(request: APIRequestContext) {
  const supplierCode = testCode(10);
  const supplierName = `ZZ Supplier ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [1, 2].map((n) => ({
      description: `ZZ collect ${n}`,
      quantity: 10 * n,
      unitCode: "EAC",
      price: 1,
      dueOn: businessDaysFromToday(3),
    })),
  });
  const driverCode = testCode(8);
  const truckCode = testCode(8);
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 4,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  return { supplierCode, supplierName, po, truckCode, driverCode };
}

test("sets collection statuses, plans a line onto a collection trip and collects it", async ({
  page,
  request,
}) => {
  const { supplierCode, supplierName, po, truckCode, driverCode } = await setUp(request);
  page.on("dialog", (d) => void d.accept());

  // The schedule records an amended status (UpdateStatus) and filters on it.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  await expect(page.getByRole("heading", { name: "Collection schedule" })).toBeVisible({
    timeout: 30_000,
  });
  const first = page.getByRole("combobox", { name: `Collection status for PO ${po.poNo}/1` });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  await page.getByRole("option", { name: "Ready" }).click();
  await page.getByRole("button", { name: "Update statuses (1)" }).click();
  await expect(page.getByText("1 status updated")).toBeVisible();
  await page.getByLabel("On order", { exact: true }).uncheck();
  await expect(page).toHaveURL(/show=ready%2Ccollected%2Clate|show=ready,collected,late/);
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 2" })).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 1" })).toBeVisible();

  // A new collection trip, on the truck, with its usual driver.
  await page.goto("/trips/collections");
  await expect(page.getByRole("heading", { name: "Collection trips" })).toBeVisible();
  // A click before the page hydrates does nothing: try until the dialog opens.
  const dialog = page.getByRole("dialog", { name: "New collection trip" });
  await expect(async () => {
    await page.getByRole("button", { name: "New collection trip" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByRole("combobox", { name: "Truck" }).click();
  await page.getByRole("option", { name: new RegExp(`ZZ Truck ${truckCode}`) }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  const heading = page.getByRole("heading", { name: /^Collection trip RT-\d+$/ });
  await expect(heading).toBeVisible({ timeout: 30_000 });
  const label = ((await heading.textContent()) ?? "").replace("Collection trip ", "");
  await expect(page.getByText(`ZZ Driver ${driverCode}`)).toBeVisible();
  await expect(page.getByText("Nothing to collect yet.")).toBeVisible();

  // Plan the ready line onto it from the schedule.
  await page.goto(`/collection-schedule?supplier=${supplierCode}`);
  const tripSelect = page.getByRole("combobox", { name: `Collection trip for PO ${po.poNo}/1` });
  await expect(tripSelect).toBeVisible({ timeout: 30_000 });
  await tripSelect.click();
  await page.getByRole("option", { name: new RegExp(`^${label} ·`) }).click();
  await expect(tripSelect).toContainText(label);

  // The trip collects it, then goes out and comes back with it.
  await page.goto(`/trips/collections/${label.replace("RT-", "")}`);
  const collections = page.getByRole("list", { name: `Collections on ${label}` });
  await expect(collections).toContainText(supplierName, { timeout: 30_000 });
  await expect(collections).toContainText(`PO ${po.poNo}/1`);
  await expect(page.getByTestId("collection-pallets")).toHaveText("1 of 4");
  await page.getByRole("button", { name: "Truck has left" }).click();
  await page.getByRole("button", { name: "Back with the goods" }).click();
  await expect(page.getByRole("link", { name: `Receive from ${supplierName}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not back yet" })).toBeVisible();

  // Its collection sheet prints the supplier and the line.
  await page.getByRole("link", { name: "Collection sheet" }).click();
  await expect(page.getByRole("heading", { name: `Collection sheet ${label}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("cell", { name: `${po.poNo}/1` })).toBeVisible();

  // Done marked the line collected; the schedule shows it with its trip.
  await page.goto(`/collection-schedule?supplier=${supplierCode}&show=collected`);
  const row = page.getByRole("row").filter({ hasText: "ZZ collect 1" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("link", { name: label })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ collect 2" })).toBeHidden();
});
