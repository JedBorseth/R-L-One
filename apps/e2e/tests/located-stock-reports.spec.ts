import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { testCode } from "./print-helpers.ts";
import { addCode, CARTON, orderItem, priceAndApprove } from "./records.ts";
import { contains, openPage, press, rowWith } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** Presses Download CSV and returns the file's name and text. */
async function downloadCsv(page: Page) {
  const download = page.waitForEvent("download");
  await press(page, "Download CSV");
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: await readFile((await file.path()) ?? "", "utf8"),
  };
}

/** A ZZ "other" part with 8 on two pallets at a location of its own. */
async function partInBay(rpc: Rpc) {
  const location = testCode("LR", 10);
  await addCode(rpc, "location", location, `ZZ e2e bay ${location}`);
  const partNo = testCode("LSR-", 14);
  const part = await rpc.createPart({
    kind: "other",
    partNo,
    description: "ZZ e2e located widget",
  });
  for (const quantity of [5, 3]) {
    await rpc.adjustStock({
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
async function customerWithStock(rpc: Rpc) {
  const code = testCode("LR");
  await rpc.createCustomer({ code, name: `ZZ Site ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ customer site carton",
    ...CARTON,
  });
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  const created = await orderItem(rpc, spec.specNo, 500, { price: 1.5, dueIn: 10 });
  const { partId, partNo } = created.line;
  for (const quantity of [10, 20]) {
    await rpc.adjustStock({ partId, quantityDelta: quantity, reasonText: "ZZ e2e opening stock" });
  }
  return { code, partNo };
}

test("inventory by location downloads as CSV and prints, in both views", async ({ page, rpc }) => {
  const { location, partNo } = await partInBay(rpc);

  await openPage(page, `/stock/locations?q=${partNo}`, "Inventory by location");
  const bay = rowWith(page, location);
  await expect(bay).toBeVisible();

  // The line over the table says what the report was run for and how many rows it has.
  const summary = page.getByTestId("report-summary");
  await expect(summary).toContainText(`By part · Part "${partNo}" · 1 row`);

  const byPart = await downloadCsv(page);
  expect(byPart.name).toMatch(/^inventory-by-location-\d{4}-\d{2}-\d{2}\.csv$/);
  contains(
    byPart.text,
    "Part,Description,Kind,Customer code,Customer,Location,Pallets,Physical,Allocated,Free,Unit",
    `${partNo},ZZ e2e located widget,Other,`,
    `,${location},2,8,0,8,pcs`,
  );

  // Print: a PDF of the report and what it was run for, and when.
  await press(page, "Print", { exact: true });
  const pdf = await downloadPdf(page);
  contains(
    pdf.text,
    "Inventory by location",
    `By part · Part "${partNo}" · Printed:`,
    location,
    "ZZ e2e located widget",
  );
  await page.keyboard.press("Escape");

  // The warehouse bin view has its own file, with the warehouse and the oldest pallet.
  await page.getByRole("radio", { name: "By warehouse bin" }).click();
  await expect(bay).toBeVisible();
  await expect(summary).toContainText(`By warehouse bin · Part "${partNo}" · 1 row`);
  const byBin = await downloadCsv(page);
  expect(byBin.name).toMatch(/^inventory-by-warehouse-bin-\d{4}-\d{2}-\d{2}\.csv$/);
  contains(
    byBin.text,
    "Warehouse,Location,At customer,Part,Description,Kind,Customer code,Customer,Pallets,Physical,Allocated,Free,Unit,Oldest pallet",
    `,${location},,${partNo},ZZ e2e located widget,Other,`,
  );
  expect(byBin.text).toMatch(/,2,8,0,8,pcs,\d{4}-\d{2}-\d{2}\r\n/);
});

test("customer location inventory downloads as CSV and prints without the transfer boxes", async ({
  page,
  rpc,
}) => {
  const { code, partNo } = await customerWithStock(rpc);

  await openPage(page, `/stock/customer-locations?customer=${code}`, "Customer location inventory");
  const warehouseRow = rowWith(page, partNo);
  await expect(warehouseRow).toContainText("WHSE");
  const summary = page.getByTestId("report-summary");
  await expect(summary).toContainText(`Customer ${code} · 1 row`);

  const csv = await downloadCsv(page);
  expect(csv.name).toMatch(/^customer-location-inventory-\d{4}-\d{2}-\d{2}\.csv$/);
  contains(
    csv.text,
    "Customer,Customer name,Area,Part,Description,Customer ref,Location,At customer,Pallets,Stock,Allocated,Free",
    `${code},ZZ Site ${code},`,
    `,${partNo},`,
    ",WHSE,No,2,30,0,30",
  );

  // The transfer boxes are on screen for one customer, and stay off the paper.
  const transferTo = page.getByRole("combobox", { name: `Transfer ${partNo} from WHSE to` });
  await expect(transferTo).toBeVisible();
  await press(page, "Print", { exact: true });
  const pdf = await downloadPdf(page);
  contains(pdf.text, "Customer location inventory", `Customer ${code}`, partNo, "WHSE");
  expect(pdf.text).not.toContain("Transfer");
  await page.keyboard.press("Escape");

  // The area and location ranges are named on the line that prints.
  await page.getByLabel("From location").fill("WHSE");
  await expect(summary).toContainText(`Customer ${code} · Locations from WHSE · 1 row`);
});
