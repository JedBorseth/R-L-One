import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

test("adds, renames, retires and restores a code", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=area");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Code tables");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test area");
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("ZZ test area");

  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(code);
  await page.getByLabel("Description").fill("ZZ renamed area");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("ZZ renamed area");

  await row.getByRole("button", { name: "Retire" }).click();
  await expect(row).toHaveCount(0);

  // The box follows the URL, so it turns checked once the navigation lands.
  const includeRetired = page.getByLabel("Include retired");
  await includeRetired.click();
  await expect(includeRetired).toBeChecked();
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByRole("button", { name: "Retire" })).toBeVisible();
});

test("says what uses a tax code before retiring it, and won't add one over it", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "tax_code",
    code,
    description: "ZZ tax in use",
    attributes: { ratePct: 5 },
  });
  await rpc(request, "createCustomer", {
    code: testCode(),
    name: "ZZ Taxed",
    taxCode: code,
  });
  await page.goto("/setup/codes?kind=tax_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const row = page.getByRole("row").filter({ hasText: code });

  // Typed as if it were new, with another rate: refused, and the rate stands.
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ typo");
  await page.getByLabel("Rate (%)", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${code} is already in this table`)).toBeVisible();
  await expect(row).toContainText("ZZ tax in use");
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Retire" }).click();
  const asks = page.getByRole("alertdialog", { name: `Retire ${code}? It is in use.` });
  await expect(asks).toContainText("1 customer uses it");
  await asks.getByRole("button", { name: "Keep it" }).click();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Retire" }).click();
  await asks.getByRole("button", { name: "Retire it" }).click();
  await expect(row).toHaveCount(0);
});

test("keeps a standard PO note of several lines", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=standard_po_note");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Note text").fill("ZZ deliver on pallets\nZZ call before delivery");
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("ZZ deliver on pallets");
  await expect(row).toContainText("ZZ call before delivery");
  // Edit brings both lines back.
  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Note text")).toHaveValue(
    "ZZ deliver on pallets\nZZ call before delivery",
  );
  await row.getByRole("button", { name: "Retire" }).click();
  await expect(row).toHaveCount(0);
});

test("refuses a malformed code", async ({ page }) => {
  await page.goto("/setup/codes?kind=area");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill("ZZ*BAD");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Codes are 1–20 characters")).toBeVisible();
});

test("sets a unit's pricing quantity", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=unit");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ per thousand");
  await page.getByLabel("Priced per").fill("1000");
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("Quantity, priced per 1,000");

  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Priced per")).toHaveValue("1000");
  await page.getByLabel("Measures").click();
  await page.getByRole("option", { name: "Weight" }).click();
  await page.getByLabel("Priced per").fill("0");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Weight, priced per lot");
  await row.getByRole("button", { name: "Retire" }).click();
});

test("sets a tax code's rate and splits it into GST and PST", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=tax_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test tax");
  await page.getByLabel("Rate (%)", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Split into parts" }).click();
  await page.getByLabel("Part 1 name").fill("GST");
  await page.getByLabel("Part 1 rate (%)").fill("5");
  await page.getByRole("button", { name: "Add a part" }).click();
  await page.getByLabel("Part 2 name").fill("PST");
  await page.getByLabel("Part 2 rate (%)").fill("7");
  await expect(page.getByLabel("Rate (%)", { exact: true })).toHaveValue("12");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("12% (GST 5% + PST 7%)");
  await row.getByRole("button", { name: "Retire" }).click();
});

test("sets a classification's margin range and a zone's delivery price", async ({ page }) => {
  const classification = testCode();
  await page.goto("/setup/codes?kind=classification");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(classification);
  await page.getByLabel("Margin from (%)").fill("30");
  await page.getByLabel("Margin to (%)").fill("20");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText("The margin range runs from the lower to the higher %"),
  ).toBeVisible();
  await page.getByLabel("Margin from (%)").fill("20");
  await page.getByLabel("Margin to (%)").fill("30");
  await page.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("row").filter({ hasText: classification });
  await expect(row).toContainText("Margin 20% to 30%");
  await row.getByRole("button", { name: "Retire" }).click();

  const zone = testCode();
  await page.goto("/setup/codes?kind=zone");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(zone);
  await page.getByLabel("Description").fill("ZZ test zone");
  await page.getByLabel("Delivery price").fill("45");
  await page.getByRole("button", { name: "Save" }).click();
  const zoneRow = page.getByRole("row").filter({ hasText: zone });
  await expect(zoneRow).toContainText("45.00");
  await zoneRow.getByRole("button", { name: "Retire" }).click();
});

test("sets a pallet's weight, an operation's flags and a classification's nominal", async ({
  page,
}) => {
  const pallet = testCode();
  await page.goto("/setup/codes?kind=pallet_type");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(pallet);
  await page.getByLabel("Description").fill("ZZ test pallet");
  await page.getByLabel("Weight (lb)").fill("-2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter the pallet's weight in pounds")).toBeVisible();
  await page.getByLabel("Weight (lb)").fill("49.6");
  await page.getByRole("button", { name: "Save" }).click();
  const palletRow = page.getByRole("row").filter({ hasText: pallet });
  await expect(palletRow).toContainText("49.6 lb");
  await palletRow.getByRole("button", { name: "Retire" }).click();

  const operation = testCode();
  await page.goto("/setup/codes?kind=operation_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(operation);
  await page.getByLabel("Manual time").check();
  await page.getByLabel("Outside process").check();
  await page.getByRole("button", { name: "Save" }).click();
  const operationRow = page.getByRole("row").filter({ hasText: operation });
  await expect(operationRow).toContainText("Manual time · Outside process");
  await operationRow.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Manual time")).toBeChecked();
  await page.getByLabel("Manual time").uncheck();
  await page.getByLabel("Multi-op").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(operationRow).toContainText("Multi-op · Outside process");
  await operationRow.getByRole("button", { name: "Retire" }).click();

  const classification = testCode();
  await page.goto("/setup/codes?kind=classification");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(classification);
  await page.getByLabel("Margin from (%)").fill("20");
  await page.getByLabel("Margin to (%)").fill("40");
  await page.getByLabel("Nominal code").fill("4010");
  await page.getByRole("button", { name: "Save" }).click();
  const classRow = page.getByRole("row").filter({ hasText: classification });
  await expect(classRow).toContainText("Margin 20% to 40% · Nominal 4010");
  await classRow.getByRole("button", { name: "Retire" }).click();

  // A unit can measure volume or be a percentage, as in OrderlineBOX.
  const unit = testCode();
  await page.goto("/setup/codes?kind=unit");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(unit);
  await page.getByLabel("Measures").click();
  await page.getByRole("option", { name: "Volume" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  const unitRow = page.getByRole("row").filter({ hasText: unit });
  await expect(unitRow).toContainText("Volume, priced per 1");
  await unitRow.getByRole("button", { name: "Retire" }).click();
});

test("keeps one default warehouse and a cost centre's details", async ({ page, request }) => {
  const [first, second] = [testCode("W"), testCode("W")];
  await page.goto("/setup/codes?kind=warehouse");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  for (const code of [first, second]) {
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Description").fill(`ZZ warehouse ${code}`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("row").filter({ hasText: code })).toBeVisible();
  }
  const firstRow = page.getByRole("row").filter({ hasText: first });
  const secondRow = page.getByRole("row").filter({ hasText: second });
  await secondRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Default warehouse").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(secondRow).toContainText("Default");
  await expect(firstRow).not.toContainText("Default");

  // The default can't be unticked: another warehouse must be made the default.
  await secondRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Default warehouse").uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("make another warehouse the default instead")).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await firstRow.getByRole("button", { name: "Retire" }).click();
  await secondRow.getByRole("button", { name: "Retire" }).click();

  const location = testCode("L");
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ test bay",
  });
  const centre = testCode("C");
  await page.goto("/setup/codes?kind=cost_centre");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(centre);
  await page.getByLabel("Description").fill("ZZ test centre");
  await page.getByLabel("Default stock location").click();
  await page.getByRole("option", { name: `${location} · ZZ test bay` }).click();
  await page.getByLabel("Material (%)").fill("12");
  await page.getByLabel("Daily shipping budget").fill("15000");
  await page.getByRole("button", { name: "Save" }).click();
  const centreRow = page.getByRole("row").filter({ hasText: centre });
  await expect(centreRow).toContainText(`Location ${location}`);
  await expect(centreRow).toContainText("12% material");
  await expect(centreRow).toContainText("15,000.00/day");
  await centreRow.getByRole("button", { name: "Retire" }).click();
});

test("keeps an outside process's expense codes and the suppliers who do it", async ({
  page,
  request,
}) => {
  const process = testCode("X");
  await rpc(request, "upsertReferenceCode", {
    kind: "outside_process",
    code: process,
    description: `ZZ varnish ${process}`,
  });
  const supplier = testCode("S");
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Varnishers ${supplier}` });

  await page.goto("/setup/codes?kind=outside_process");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const processRow = page.getByRole("row").filter({ hasText: process });
  await processRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Expense code 1").fill("5200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(processRow).toContainText("Expense 5200");

  await page.getByLabel("Process", { exact: true }).click();
  await page.getByRole("option", { name: `${process} · ZZ varnish ${process}` }).click();
  await page.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("option", { name: `ZZ Varnishers ${supplier} (${supplier})` }).click();
  await page.getByLabel("Cost", { exact: true }).fill("0.08");
  await page.getByLabel("Blanket PO").fill("ZZ-B7");
  await page.getByLabel("Preferred").check();
  await page.getByRole("button", { name: "Save contract" }).click();
  const contract = page.getByRole("row").filter({ hasText: `ZZ Varnishers ${supplier}` });
  await expect(contract).toContainText("0.08 / each");
  await expect(contract).toContainText("ZZ-B7");
  await expect(contract).toContainText("Preferred");

  await contract.getByRole("button", { name: `Remove ${supplier} from ${process}` }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove contract", exact: true })
    .click();
  await expect(contract).toHaveCount(0);
});

test("marks a CRM task type as the initial default task", async ({ page, request }) => {
  // The flag moves between task types; put back whichever had it when the test ends.
  const before = await rpc<ReadonlyArray<{ code: string; attributes: Record<string, unknown> }>>(
    request,
    "listReferenceCodes",
    { kind: "crm_task_type", limit: 500 },
  );
  const original = before.find((c) => c.attributes.defaultTask === true)?.code;
  const code = testCode();
  try {
    await page.goto("/setup/codes?kind=crm_task_type");
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Description").fill("ZZ visit after quote");
    await page.getByLabel("Initial default task").check();
    await page.getByRole("button", { name: "Save" }).click();
    const row = page.getByRole("row").filter({ hasText: code });
    await expect(row).toContainText("Initial default task");
    await row.getByRole("button", { name: "Retire" }).click();
  } finally {
    if (original) {
      await rpc(request, "upsertReferenceCode", {
        kind: "crm_task_type",
        code: original,
        attributes: { defaultTask: true },
      });
    }
  }
});
