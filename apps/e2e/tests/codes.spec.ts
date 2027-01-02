import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { holds, openLoaded, pick, supplierNamed } from "./office-helpers.ts";
import { addCode, customerNamed } from "./records.ts";
import { choose, fillIn, press, rowWith, says, shows } from "./screen.ts";
import { testCode } from "./test-codes.ts";

const openTable = (page: Page, kind: string) => openLoaded(page, `/setup/codes?kind=${kind}`);

/** Opens a table of codes, and types a new one. */
async function newCode(page: Page, kind: string, boxes: Record<string, string> = {}, prefix = "") {
  const code = testCode(prefix);
  await openTable(page, kind);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await fillIn(page, boxes);
  return code;
}

/** Saves it. Returns its row, which says `texts`. */
async function saved(page: Page, code: string, ...texts: ReadonlyArray<string>) {
  await press(page, "Save");
  const row = rowWith(page, code);
  await says(row, ...texts);
  return row;
}

test("adds, renames, retires and restores a code", async ({ page }) => {
  const code = await newCode(page, "area", { Description: "ZZ test area" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Code tables");
  const row = await saved(page, code, "ZZ test area");

  await press(row, "Edit");
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(code);
  await page.getByLabel("Description").fill("ZZ renamed area");
  await saved(page, code, "ZZ renamed area");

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
  await customerNamed(rpc, "ZZ Taxed", { taxCode: code });
  await openTable(page, "tax_code");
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
  const note = { "Note text": "ZZ deliver on pallets\nZZ call before delivery" };
  const code = await newCode(page, "standard_po_note", note);
  const row = await saved(page, code, "ZZ deliver on pallets", "ZZ call before delivery");
  // Edit brings both lines back.
  await press(row, "Edit");
  await holds(page, note);
  await press(row, "Retire");
  await expect(row).toHaveCount(0);
});

test("refuses a malformed code", async ({ page }) => {
  await openTable(page, "area");
  await page.getByLabel("Code", { exact: true }).fill("ZZ*BAD");
  await press(page, "Save");
  await expect(page.getByText("Codes are 1–20 characters")).toBeVisible();
});

test("sets a unit's pricing quantity", async ({ page }) => {
  const code = await newCode(page, "unit", {
    Description: "ZZ per thousand",
    "Priced per": "1000",
  });
  const row = await saved(page, code, "Quantity, priced per 1,000");

  await press(row, "Edit");
  await expect(page.getByLabel("Priced per")).toHaveValue("1000");
  await choose(page, "Measures", "Weight");
  await page.getByLabel("Priced per").fill("0");
  await saved(page, code, "Weight, priced per lot");
  await press(row, "Retire");
});

test("sets a tax code's rate and splits it into GST and PST", async ({ page }) => {
  const code = await newCode(page, "tax_code", { Description: "ZZ test tax" });
  await page.getByLabel("Rate (%)", { exact: true }).fill("5");
  const row = await saved(page, code);
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await press(row, "Edit");
  await press(page, "Split into parts");
  await fillIn(page, { "Part 1 name": "GST", "Part 1 rate (%)": "5" });
  await press(page, "Add a part");
  await fillIn(page, { "Part 2 name": "PST", "Part 2 rate (%)": "7" });
  await expect(page.getByLabel("Rate (%)", { exact: true })).toHaveValue("12");
  await saved(page, code, "12% (GST 5% + PST 7%)");
  await press(row, "Retire");
});

test("sets a classification's margin range and a zone's delivery price", async ({ page }) => {
  const classification = await newCode(page, "classification", {
    "Margin from (%)": "30",
    "Margin to (%)": "20",
  });
  await press(page, "Save");
  await shows(page, "The margin range runs from the lower to the higher %");
  await fillIn(page, { "Margin from (%)": "20", "Margin to (%)": "30" });
  await press(await saved(page, classification, "Margin 20% to 30%"), "Retire");

  const zone = await newCode(page, "zone", { Description: "ZZ test zone", "Delivery price": "45" });
  await press(await saved(page, zone, "45.00"), "Retire");
});

test("sets a pallet's weight, an operation's flags and a classification's nominal", async ({
  page,
}) => {
  const pallet = await newCode(page, "pallet_type", {
    Description: "ZZ test pallet",
    "Weight (lb)": "-2",
  });
  await press(page, "Save");
  await expect(page.getByText("Enter the pallet's weight in pounds")).toBeVisible();
  await page.getByLabel("Weight (lb)").fill("49.6");
  await press(await saved(page, pallet, "49.6 lb"), "Retire");

  const operation = await newCode(page, "operation_code");
  await page.getByLabel("Manual time").check();
  await page.getByLabel("Outside process").check();
  const operationRow = await saved(page, operation, "Manual time · Outside process");
  await press(operationRow, "Edit");
  await expect(page.getByLabel("Manual time")).toBeChecked();
  await page.getByLabel("Manual time").uncheck();
  await page.getByLabel("Multi-op").check();
  await press(await saved(page, operation, "Multi-op · Outside process"), "Retire");

  const classification = await newCode(page, "classification", {
    "Margin from (%)": "20",
    "Margin to (%)": "40",
    "Nominal code": "4010",
  });
  await press(await saved(page, classification, "Margin 20% to 40% · Nominal 4010"), "Retire");

  // A unit can measure volume or be a percentage, as in OrderlineBOX.
  const unit = await newCode(page, "unit");
  await choose(page, "Measures", "Volume");
  await press(await saved(page, unit, "Volume, priced per 1"), "Retire");
});

test("keeps one default warehouse and a cost centre's details", async ({ page, rpc }) => {
  const [first, second] = [testCode("W"), testCode("W")];
  await openTable(page, "warehouse");
  for (const code of [first, second]) {
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Description").fill(`ZZ warehouse ${code}`);
    await expect(await saved(page, code)).toBeVisible();
  }
  const firstRow = rowWith(page, first);
  const secondRow = rowWith(page, second);
  await press(secondRow, "Edit");
  await page.getByLabel("Default warehouse").check();
  await saved(page, second, "Default");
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
  const centre = await newCode(page, "cost_centre", { Description: "ZZ test centre" }, "C");
  await choose(page, "Default stock location", `${location} · ZZ test bay`);
  await fillIn(page, { "Material (%)": "12", "Daily shipping budget": "15000" });
  const details = [`Location ${location}`, "12% material", "15,000.00/day"];
  await press(await saved(page, centre, ...details), "Retire");
});

test("keeps an outside process's expense codes and the suppliers who do it", async ({
  page,
  rpc,
}) => {
  const process = testCode("X");
  await addCode(rpc, "outside_process", process, `ZZ varnish ${process}`);
  const supplier = await supplierNamed(rpc, "ZZ Varnishers");

  await openTable(page, "outside_process");
  const processRow = rowWith(page, process);
  await press(processRow, "Edit");
  await page.getByLabel("Expense code 1").fill("5200");
  await press(page, "Save", { exact: true });
  await expect(processRow).toContainText("Expense 5200");

  await pick(page, "Process", `${process} · ZZ varnish ${process}`);
  await pick(page, "Supplier", `ZZ Varnishers ${supplier} (${supplier})`);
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
  try {
    const code = await newCode(page, "crm_task_type", { Description: "ZZ visit after quote" });
    await page.getByLabel("Initial default task").check();
    await press(await saved(page, code, "Initial default task"), "Retire");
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
