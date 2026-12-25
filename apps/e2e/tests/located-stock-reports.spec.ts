import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { printCount, rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** Presses Download CSV and returns the file's name and text. */
async function downloadCsv(page: Page) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: await readFile((await file.path()) ?? "", "utf8"),
  };
}

/** A ZZ "other" part with 8 on two pallets at a location of its own. */
async function partInBay(request: APIRequestContext) {
  const location = testCode("LR", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: `ZZ e2e bay ${location}`,
  });
  const partNo = testCode("LSR-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e located widget",
  });
  for (const quantity of [5, 3]) {
    await rpc(request, "adjustStock", {
      partId: part.id,
      quantityDelta: quantity,
      reasonText: "ZZ e2e opening stock",
      confirmSharedStock: true,
      locationCode: location,
    });
  }
  return { location, partNo };
}

/** A ZZ customer with one finished part (from an order of an approved spec), 30 in stock. */
async function customerWithStock(request: APIRequestContext) {
  const code = testCode("LR");
  await rpc(request, "createCustomer", { code, name: `ZZ Site ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ customer site carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { partId: number; partNo: string } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 500, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const { partId, partNo } = created.line;
  for (const quantity of [10, 20]) {
    await rpc(request, "adjustStock", {
      partId,
      quantityDelta: quantity,
      reasonText: "ZZ e2e opening stock",
    });
  }
  return { code, partNo };
}

test("inventory by location downloads as CSV and prints, in both views", async ({
  page,
  request,
}) => {
  const { location, partNo } = await partInBay(request);
  await stubPrint(page);

  await page.goto(`/stock/locations?q=${partNo}`);
  await expect(
    page.getByRole("heading", { name: "Inventory by location", level: 1 }),
  ).toBeVisible();
  const bay = page.getByRole("row").filter({ hasText: location });
  await expect(bay).toBeVisible({ timeout: 30_000 });

  // The line over the table says what the report was run for and how many rows it has.
  const summary = page.getByTestId("report-summary");
  await expect(summary).toContainText(`By part · Part "${partNo}" · 1 row`);
  // When it was printed shows on paper only.
  const printed = summary.locator("span");
  await expect(printed).toBeHidden();

  const byPart = await downloadCsv(page);
  expect(byPart.name).toMatch(/^inventory-by-location-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(byPart.text).toContain(
    "Part,Description,Kind,Customer,Location,Pallets,Physical,Allocated,Free,Unit",
  );
  expect(byPart.text).toContain(`${partNo},ZZ e2e located widget,Other,`);
  expect(byPart.text).toContain(`,${location},2,8,0,8,EAC`);

  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);

  // On paper: the report and what it was run for, without the filters and buttons.
  await page.emulateMedia({ media: "print" });
  await expect(bay).toBeVisible();
  await expect(printed).toContainText("Printed");
  await expect(printed).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Stock" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeHidden();
  await expect(page.getByRole("radio", { name: "By warehouse bin" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // The warehouse bin view has its own file, with the warehouse and the oldest pallet.
  await page.getByRole("radio", { name: "By warehouse bin" }).click();
  await expect(page.getByRole("columnheader", { name: "Oldest pallet" })).toBeVisible();
  await expect(bay).toBeVisible({ timeout: 30_000 });
  await expect(summary).toContainText(`By warehouse bin · Part "${partNo}" · 1 row`);
  const byBin = await downloadCsv(page);
  expect(byBin.name).toMatch(/^inventory-by-warehouse-bin-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(byBin.text).toContain(
    "Warehouse,Location,At customer,Part,Description,Kind,Customer,Pallets,Physical,Allocated,Free,Unit,Oldest pallet",
  );
  expect(byBin.text).toContain(`,${location},,${partNo},ZZ e2e located widget,Other,`);
  expect(byBin.text).toMatch(/,2,8,0,8,EAC,\d{4}-\d{2}-\d{2}\r\n/);
});

test("customer location inventory downloads as CSV and prints without the transfer boxes", async ({
  page,
  request,
}) => {
  const { code, partNo } = await customerWithStock(request);
  await stubPrint(page);

  await page.goto(`/stock/customer-locations?customer=${code}`);
  await expect(
    page.getByRole("heading", { name: "Customer location inventory", level: 1 }),
  ).toBeVisible();
  const warehouseRow = page.getByRole("row").filter({ hasText: partNo });
  await expect(warehouseRow).toContainText("WHSE", { timeout: 30_000 });
  const summary = page.getByTestId("report-summary");
  await expect(summary).toContainText(`Customer ${code} · 1 row`);

  const csv = await downloadCsv(page);
  expect(csv.name).toMatch(/^customer-location-inventory-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain(
    "Customer,Customer name,Area,Part,Description,Customer ref,Location,At customer,Pallets,Stock,Allocated,Free",
  );
  expect(csv.text).toContain(`${code},ZZ Site ${code},`);
  expect(csv.text).toContain(`,${partNo},`);
  expect(csv.text).toContain(",WHSE,No,2,30,0,30");

  // The transfer boxes are on screen for one customer, and stay off the paper.
  const transferTo = page.getByRole("combobox", { name: `Transfer ${partNo} from WHSE to` });
  await expect(transferTo).toBeVisible();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(warehouseRow).toBeVisible();
  await expect(summary.locator("span")).toBeVisible();
  await expect(transferTo).toBeHidden();
  await expect(page.getByRole("button", { name: "Transfer", exact: true })).toBeHidden();
  await expect(page.getByLabel("From area")).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // The area and location ranges are named on the line that prints.
  await page.getByLabel("From location").fill("WHSE");
  await expect(summary).toContainText(`Customer ${code} · Locations from WHSE · 1 row`, {
    timeout: 30_000,
  });
});
