import { expect, type Rpc, test } from "./fixtures.ts";
import { newBay, stockIn } from "./office-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { testCode } from "./print-helpers.ts";
import { addStock, orderedItem } from "./records.ts";
import { contains, openPage, press, rowWith, savedFile } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** A ZZ "other" part with 8 on two pallets at a location of its own. */
async function partInBay(rpc: Rpc) {
  const location = await newBay(rpc);
  const partNo = testCode("LSR-", 14);
  const part = await rpc.createPart({
    kind: "other",
    partNo,
    description: "ZZ e2e located widget",
  });
  for (const quantity of [5, 3]) await stockIn(rpc, location, part.id, quantity);
  return { location, partNo };
}

/** A ZZ customer with one finished part (from an order of an approved spec), 30 in stock. */
async function customerWithStock(rpc: Rpc) {
  const { code, partId, partNo } = await orderedItem(rpc, "ZZ Site", { quantity: 500 });
  for (const quantity of [10, 20]) await addStock(rpc, partId, quantity);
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

  const byPart = await savedFile(page, "Download CSV");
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
  const byBin = await savedFile(page, "Download CSV");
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

  const csv = await savedFile(page, "Download CSV");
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
