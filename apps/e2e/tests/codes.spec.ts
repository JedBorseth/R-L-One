import { expect, test } from "./fixtures.ts";
import { addCode } from "./records.ts";
import { fillIn, press, rowWith, says, shows } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test("adds, renames, retires and restores a code", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=area");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Code tables");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test area");
  await press(page, "Save");

  const row = rowWith(page, code);
  await expect(row).toContainText("ZZ test area");

  await press(row, "Edit");
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(code);
  await page.getByLabel("Description").fill("ZZ renamed area");
  await press(page, "Save");
  await expect(row).toContainText("ZZ renamed area");

  await press(row, "Retire");
  await expect(row).toHaveCount(0);

  // The box follows the URL, so it turns checked once the navigation lands.
  const includeRetired = page.getByLabel("Include retired");
  await includeRetired.click();
  await expect(includeRetired).toBeChecked();
  await press(row, "Restore");
  await expect(row.getByRole("button", { name: "Retire" })).toBeVisible();
});

test("says what uses a tax code before retiring it, and won't add one over it", async ({
  page,
  rpc,
}) => {
  const code = testCode();
  await addCode(rpc, "tax_code", code, "ZZ tax in use", { ratePct: 5 });
  await rpc.createCustomer({
    code: testCode(),
    name: "ZZ Taxed",
    taxCode: code,
  });
  await page.goto("/setup/codes?kind=tax_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const row = rowWith(page, code);

  // Typed as if it were new, with another rate: refused, and the rate stands.
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ typo");
  await page.getByLabel("Rate (%)", { exact: true }).fill("50");
  await press(page, "Save");
  await expect(page.getByText(`${code} is already in this table`)).toBeVisible();
  await expect(row).toContainText("ZZ tax in use");
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await press(row, "Retire");
  const asks = page.getByRole("alertdialog", { name: `Retire ${code}? It is in use.` });
  await expect(asks).toContainText("1 customer uses it");
  await press(asks, "Keep it");
  await expect(row).toBeVisible();
  await press(row, "Retire");
  await press(asks, "Retire it");
  await expect(row).toHaveCount(0);
});

test("keeps a standard PO note of several lines", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=standard_po_note");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Note text").fill("ZZ deliver on pallets\nZZ call before delivery");
  await press(page, "Save");

  const row = rowWith(page, code);
  await says(row, "ZZ deliver on pallets", "ZZ call before delivery");
  // Edit brings both lines back.
  await press(row, "Edit");
  await expect(page.getByLabel("Note text")).toHaveValue(
    "ZZ deliver on pallets\nZZ call before delivery",
  );
  await press(row, "Retire");
  await expect(row).toHaveCount(0);
});

test("refuses a malformed code", async ({ page }) => {
  await page.goto("/setup/codes?kind=area");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill("ZZ*BAD");
  await press(page, "Save");
  await expect(page.getByText("Codes are 1–20 characters")).toBeVisible();
});

test("sets a unit's pricing quantity", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=unit");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await fillIn(page, { Description: "ZZ per thousand", "Priced per": "1000" });
  await press(page, "Save");

  const row = rowWith(page, code);
  await expect(row).toContainText("Quantity, priced per 1,000");

  await press(row, "Edit");
  await expect(page.getByLabel("Priced per")).toHaveValue("1000");
  await page.getByLabel("Measures").click();
  await page.getByRole("option", { name: "Weight" }).click();
  await page.getByLabel("Priced per").fill("0");
  await press(page, "Save");
  await expect(row).toContainText("Weight, priced per lot");
  await press(row, "Retire");
});

test("sets a tax code's rate and splits it into GST and PST", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=tax_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test tax");
  await page.getByLabel("Rate (%)", { exact: true }).fill("5");
  await press(page, "Save");
  const row = rowWith(page, code);
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await press(row, "Edit");
  await press(page, "Split into parts");
  await fillIn(page, { "Part 1 name": "GST", "Part 1 rate (%)": "5" });
  await press(page, "Add a part");
  await fillIn(page, { "Part 2 name": "PST", "Part 2 rate (%)": "7" });
  await expect(page.getByLabel("Rate (%)", { exact: true })).toHaveValue("12");
  await press(page, "Save");
  await expect(row).toContainText("12% (GST 5% + PST 7%)");
  await press(row, "Retire");
});

test("sets a classification's margin range and a zone's delivery price", async ({ page }) => {
  const classification = testCode();
  await page.goto("/setup/codes?kind=classification");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(classification);
  await fillIn(page, { "Margin from (%)": "30", "Margin to (%)": "20" });
  await press(page, "Save");
  await shows(page, "The margin range runs from the lower to the higher %");
  await fillIn(page, { "Margin from (%)": "20", "Margin to (%)": "30" });
  await press(page, "Save");
  const row = rowWith(page, classification);
  await expect(row).toContainText("Margin 20% to 30%");
  await press(row, "Retire");

  const zone = testCode();
  await page.goto("/setup/codes?kind=zone");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(zone);
  await fillIn(page, { Description: "ZZ test zone", "Delivery price": "45" });
  await press(page, "Save");
  const zoneRow = rowWith(page, zone);
  await expect(zoneRow).toContainText("45.00");
  await press(zoneRow, "Retire");
});

test("sets a pallet's weight, an operation's flags and a classification's nominal", async ({
  page,
}) => {
  const pallet = testCode();
  await page.goto("/setup/codes?kind=pallet_type");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(pallet);
  await fillIn(page, { Description: "ZZ test pallet", "Weight (lb)": "-2" });
  await press(page, "Save");
  await expect(page.getByText("Enter the pallet's weight in pounds")).toBeVisible();
  await page.getByLabel("Weight (lb)").fill("49.6");
  await press(page, "Save");
  const palletRow = rowWith(page, pallet);
  await expect(palletRow).toContainText("49.6 lb");
  await press(palletRow, "Retire");

  const operation = testCode();
  await page.goto("/setup/codes?kind=operation_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(operation);
  await page.getByLabel("Manual time").check();
  await page.getByLabel("Outside process").check();
  await press(page, "Save");
  const operationRow = rowWith(page, operation);
  await expect(operationRow).toContainText("Manual time · Outside process");
  await press(operationRow, "Edit");
  await expect(page.getByLabel("Manual time")).toBeChecked();
  await page.getByLabel("Manual time").uncheck();
  await page.getByLabel("Multi-op").check();
  await press(page, "Save");
  await expect(operationRow).toContainText("Multi-op · Outside process");
  await press(operationRow, "Retire");

  const classification = testCode();
  await page.goto("/setup/codes?kind=classification");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(classification);
  await fillIn(page, { "Margin from (%)": "20", "Margin to (%)": "40", "Nominal code": "4010" });
  await press(page, "Save");
  const classRow = rowWith(page, classification);
  await expect(classRow).toContainText("Margin 20% to 40% · Nominal 4010");
  await press(classRow, "Retire");

  // A unit can measure volume or be a percentage, as in OrderlineBOX.
  const unit = testCode();
  await page.goto("/setup/codes?kind=unit");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(unit);
  await page.getByLabel("Measures").click();
  await page.getByRole("option", { name: "Volume" }).click();
  await press(page, "Save");
  const unitRow = rowWith(page, unit);
  await expect(unitRow).toContainText("Volume, priced per 1");
  await press(unitRow, "Retire");
});

test("keeps one default warehouse and a cost centre's details", async ({ page, rpc }) => {
  const [first, second] = [testCode("W"), testCode("W")];
  await page.goto("/setup/codes?kind=warehouse");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  for (const code of [first, second]) {
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Description").fill(`ZZ warehouse ${code}`);
    await press(page, "Save");
    await expect(rowWith(page, code)).toBeVisible();
  }
  const firstRow = rowWith(page, first);
  const secondRow = rowWith(page, second);
  await press(secondRow, "Edit");
  await page.getByLabel("Default warehouse").check();
  await press(page, "Save");
  await expect(secondRow).toContainText("Default");
  await expect(firstRow).not.toContainText("Default");

  // The default can't be unticked: another warehouse must be made the default.
  await press(secondRow, "Edit");
  await page.getByLabel("Default warehouse").uncheck();
  await press(page, "Save");
  await expect(page.getByText("make another warehouse the default instead")).toBeVisible();
  await press(page, "Clear");
  await press(firstRow, "Retire");
  await press(secondRow, "Retire");

  const location = testCode("L");
  await addCode(rpc, "location", location, "ZZ test bay");
  const centre = testCode("C");
  await page.goto("/setup/codes?kind=cost_centre");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(centre);
  await page.getByLabel("Description").fill("ZZ test centre");
  await page.getByLabel("Default stock location").click();
  await page.getByRole("option", { name: `${location} · ZZ test bay` }).click();
  await fillIn(page, { "Material (%)": "12", "Daily shipping budget": "15000" });
  await press(page, "Save");
  const centreRow = rowWith(page, centre);
  await says(centreRow, `Location ${location}`, "12% material", "15,000.00/day");
  await press(centreRow, "Retire");
});

test("keeps an outside process's expense codes and the suppliers who do it", async ({
  page,
  rpc,
}) => {
  const process = testCode("X");
  await addCode(rpc, "outside_process", process, `ZZ varnish ${process}`);
  const supplier = testCode("S");
  await rpc.createSupplier({ code: supplier, name: `ZZ Varnishers ${supplier}` });

  await page.goto("/setup/codes?kind=outside_process");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const processRow = rowWith(page, process);
  await press(processRow, "Edit");
  await page.getByLabel("Expense code 1").fill("5200");
  await press(page, "Save", { exact: true });
  await expect(processRow).toContainText("Expense 5200");

  await page.getByLabel("Process", { exact: true }).click();
  await page.getByRole("option", { name: `${process} · ZZ varnish ${process}` }).click();
  await page.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("option", { name: `ZZ Varnishers ${supplier} (${supplier})` }).click();
  await page.getByLabel("Cost", { exact: true }).fill("0.08");
  await page.getByLabel("Blanket PO").fill("ZZ-B7");
  await page.getByLabel("Preferred").check();
  await press(page, "Save contract");
  const contract = rowWith(page, `ZZ Varnishers ${supplier}`);
  await says(contract, "0.08 / each", "ZZ-B7", "Preferred");

  await press(contract, `Remove ${supplier} from ${process}`);
  await press(page.getByRole("alertdialog"), "Remove contract", { exact: true });
  await expect(contract).toHaveCount(0);
});

test("marks a CRM task type as the initial default task", async ({ page, rpc }) => {
  // The flag moves between task types; put back whichever had it when the test ends.
  const before = await rpc.listReferenceCodes({ kind: "crm_task_type", limit: 500 });
  const original = before.find((c) => c.attributes.defaultTask === true)?.code;
  const code = testCode();
  try {
    await page.goto("/setup/codes?kind=crm_task_type");
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Description").fill("ZZ visit after quote");
    await page.getByLabel("Initial default task").check();
    await press(page, "Save");
    const row = rowWith(page, code);
    await expect(row).toContainText("Initial default task");
    await press(row, "Retire");
  } finally {
    if (original) {
      await rpc.upsertReferenceCode({
        kind: "crm_task_type",
        code: original,
        attributes: { defaultTask: true },
      });
    }
  }
});
