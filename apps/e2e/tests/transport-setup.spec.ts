import { expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

async function choose(page: Page, scope: Locator, label: string, option: string | RegExp) {
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("adds a driver and a truck that starts its trips with that driver", async ({ page }) => {
  const driverCode = testCode().slice(0, 8);
  const truckCode = testCode().slice(0, 8);
  await page.goto("/setup/transport");
  // The lists load in the browser only: once the trip settings show, React has hydrated.
  await expect(page.getByLabel("The plant on the map")).toBeVisible();

  await page.getByRole("button", { name: "New driver" }).click();
  const driver = page.getByRole("dialog", { name: "New driver" });
  await driver.getByLabel("Code").fill(driverCode);
  await driver.getByLabel("Name").fill(`ZZ Driver ${driverCode}`);
  await driver.getByLabel("Mobile").fill("555-0100");
  await driver.getByLabel("Work email").fill("someone@example.com");
  await expect(driver.getByText("Their @rlpackaging.ca email, or leave it empty")).toBeVisible();
  await driver.getByLabel("Work email").fill(`${driverCode.toLowerCase()}@rlpackaging.ca`);
  await driver.getByRole("button", { name: "Save" }).click();
  await expect(driver).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: driverCode })).toContainText("555-0100");

  await page.getByRole("button", { name: "New truck" }).click();
  const truck = page.getByRole("dialog", { name: "New truck" });
  await truck.getByLabel("Code").fill(truckCode);
  await truck.getByLabel("Name").fill(`ZZ Truck ${truckCode}`);
  await truck.getByLabel("Floor spots").fill("12");
  await truck.getByLabel("Maximum weight (lb)").fill("10000");
  await choose(page, truck, "Usual driver", `ZZ Driver ${driverCode} (${driverCode})`);
  await truck.getByRole("button", { name: "Save" }).click();
  await expect(truck).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: truckCode });
  await expect(row).toContainText("12");
  await expect(row).toContainText("10,000");
  await expect(row).toContainText(`ZZ Driver ${driverCode}`);

  // The usual driver of a truck in use can't be retired.
  const asks = page.getByRole("alertdialog");
  await page.getByRole("button", { name: `Retire ${driverCode}` }).click();
  await asks.getByRole("button", { name: "Retire", exact: true }).click();
  await expect(asks.getByText(/is the usual driver of/)).toBeVisible();
  await asks.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: `Retire ${truckCode}` }).click();
  await asks.getByRole("button", { name: "Retire", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: truckCode })).toHaveCount(0);
  await page.getByLabel("Include retired").check();
  await expect(page.getByRole("row").filter({ hasText: truckCode })).toContainText("Inactive");
});

test("keeps the plant's location from a pasted Google Maps link", async ({ page }) => {
  const before = await rpc<Record<string, unknown>>(page.request, "getTransportSettings", null);
  try {
    await page.goto("/setup/transport");
    const plant = page.getByLabel("The plant on the map");
    await plant.fill("by the ZZ bridge");
    await expect(page.getByText("No location in that.")).toBeVisible();
    // Google's Share button gives a short link with no place in it: it says how to get the long one.
    await plant.fill("https://maps.app.goo.gl/ZZnothing");
    await expect(page.getByText("That short link doesn't say where the place is.")).toBeVisible();
    await plant.fill(
      "https://www.google.com/maps/place/ZZ/@49.1,-122.5,17z/data=!3m1!4b1!3d49.0523!4d-122.3787",
    );
    await expect(page.getByRole("link", { name: "49.052300, -122.378700" })).toBeVisible();
    await page.getByLabel("Minutes at each stop").fill("15");
    await page.getByRole("button", { name: "Save trip settings" }).click();
    await expect(page.getByText("Trip settings saved")).toBeVisible();
    const saved = await rpc<{ plantLocation: unknown; stopMinutes: number }>(
      page.request,
      "getTransportSettings",
      null,
    );
    expect(saved).toMatchObject({
      plantLocation: { lat: 49.0523, lng: -122.3787 },
      stopMinutes: 15,
    });
  } finally {
    // trips.spec.ts may be planning from the plant: never leave it off the map.
    await rpc(page.request, "updateTransportSettings", {
      ...before,
      plantLocation: before.plantLocation ?? { lat: 49.0523, lng: -122.3787 },
    });
  }
});

test("lets a delivery address be put on the map", async ({ page }) => {
  const code = testCode();
  await rpc(page.request, "createCustomer", { code, name: "ZZ Mapped" });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await page.getByRole("tabpanel").getByRole("button", { name: "Add address" }).click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Yard");
  await dialog.getByLabel("Location on the map").fill("49.2, -122.9");
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();
  const [address] = await rpc<ReadonlyArray<{ location: unknown }>>(
    page.request,
    "listDeliveryAddresses",
    { customerCode: code },
  );
  expect(address?.location).toEqual({ lat: 49.2, lng: -122.9 });
});
