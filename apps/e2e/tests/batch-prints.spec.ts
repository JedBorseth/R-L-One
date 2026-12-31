import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * Paperwork printed several at a time from the lists staff work in: POs ticked on the PO list,
 * BOLs ticked or filtered on the BOL list, and every trip of a day. ZZ data only.
 */

test("prints the POs ticked on the purchase order list, in one run", async ({ page, request }) => {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const poNos: Array<number> = [];
  for (const quantity of [5, 6, 7]) {
    const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
      type: "sundry",
      supplierCode,
      lines: [
        { description: "ZZ tape", quantity, price: 3 },
        // Nobody has priced the last order's second line.
        ...(quantity === 7 ? [{ description: "ZZ straps", quantity, price: 0 }] : []),
      ],
    });
    poNos.push(poNo);
  }
  const [first, second, third] = poNos as [number, number, number];

  await page.goto("/purchasing");
  await page.getByRole("textbox", { name: "Search" }).fill(supplierCode);
  await page.getByLabel(`Select PO ${first}`).check({ timeout: 30_000 });
  await page.getByLabel(`Select PO ${third}`).check();
  await page
    .getByRole("toolbar", { name: "Selected purchase orders" })
    .getByRole("link", { name: "Print", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 orders to print", {
    timeout: 30_000,
  });
  // A line with no price is named before it goes, and never prints as $0.00.
  await expect(
    page.getByRole("alert").filter({ hasText: `PO ${third}: line 2 has no price` }),
  ).toBeVisible();
  const run = await downloadPdf(page);
  expect(run.text).toContain("Price to be confirmed");
  expect(run.text).toContain("The total excludes line 2,");
  expect(run.text).not.toContain("$0.00");
  expect(run.pages).toHaveLength(2);
  expect(run.text).toContain(`Please quote PO ${first} on`);
  expect(run.text).toContain(`Please quote PO ${third} on`);
  expect(run.text).not.toContain(`Please quote PO ${second} on`);
});

test("prints a day's trip lists and BOLs together, and BOLs ticked on the BOL list", async ({
  page,
  request,
}) => {
  const date = testDate();
  const code = testCode().slice(0, 8);
  await rpc(request, "saveDriver", { code, name: `ZZ Driver ${code}` });
  await rpc(request, "saveTruck", {
    code,
    name: `ZZ Truck ${code}`,
    floorSpots: 10,
    maxWeightLb: 10_000,
    usualDriverCode: code,
  });
  const drops = [
    await delivery(request, date, { lat: 49.1, lng: -122.3 }),
    await delivery(request, date, { lat: 49.2, lng: -122.6 }),
  ];
  const trips: Array<number> = [];
  for (const drop of drops) {
    const { tripNo } = await rpc<{ tripNo: number }>(request, "createTrip", {
      tripDate: date,
      truckCode: code,
      despatchNos: [drop.despatchNo],
    });
    trips.push(tripNo);
  }
  const empty = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: date,
    truckCode: code,
  });

  try {
    // Every trip's drop list in one PDF, a page each; the trip with no stops is named instead.
    await page.goto(`/trips?date=${date}`);
    await page.getByRole("link", { name: "Print drop lists" }).click({ timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Drop lists for /);
    await expect(page.getByText(`Left out, no stops yet: RT-${empty.tripNo}.`)).toBeVisible({
      timeout: 30_000,
    });
    const dropLists = await downloadPdf(page);
    expect(dropLists.fileName).toBe(`Drop lists ${date}.pdf`);
    expect(dropLists.pages).toHaveLength(2);
    for (const tripNo of trips) expect(dropLists.text).toContain(`RT-${tripNo}`);
    for (const drop of drops) expect(dropLists.text).toContain(drop.name);

    // The pick lists are a click away.
    await page.getByRole("link", { name: "Pick lists", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Pick lists for /);
    const pickLists = await downloadPdf(page);
    expect(pickLists.fileName).toBe(`Pick lists ${date}.pdf`);
    expect(pickLists.pages).toHaveLength(2);

    // And the BOLs on those trips.
    await page.goto(`/trips?date=${date}`);
    await page.getByRole("link", { name: "Print 2 BOLs" }).click({ timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 BOLs to print");

    // The BOL list prints what is ticked, or the whole of a list narrowed down.
    await page.goto(`/despatches?from=${date}&to=${date}`);
    await expect(page.getByRole("link", { name: "Print 2 BOLs" })).toBeVisible({ timeout: 30_000 });
    const [one, other] = drops as [(typeof drops)[0], (typeof drops)[0]];
    await page.getByRole("checkbox", { name: `Tick BOL ${one.despatchNo}` }).check();
    await page.getByRole("link", { name: "Print 1 BOL" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 BOL to print");
    const bols = await downloadPdf(page);
    expect(bols.text).toContain(`BOL no. ${one.despatchNo}`);
    expect(bols.text).not.toContain(`BOL no. ${other.despatchNo}`);
  } finally {
    await rpc(request, "setTruckActive", { code, active: false });
  }
});
