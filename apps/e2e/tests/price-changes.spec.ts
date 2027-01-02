import { expect, test } from "./fixtures.ts";
import { createTestMachine } from "./print-helpers.ts";
import { quantities } from "./quotes-helpers.ts";
import { CARTON, customerNamed, millGrade } from "./records.ts";
import { openDialog, press, rowWith, says, shows } from "./screen.ts";

test("changes a supplier's purchase prices by a % and keeps the history", async ({ page, rpc }) => {
  const { mill, millName, grade, materialId } = await millGrade(rpc, { pricePerMsf: null });
  await rpc.upsertSupplierMaterial({
    materialId,
    supplierCode: mill,
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 99999, pricePerMsf: 80 },
    ],
    reason: "ZZ first list",
  });

  await page.goto(`/setup/supplier-prices?supplier=${mill}`);
  await expect(page.getByRole("heading", { name: "New change" })).toBeVisible();
  await page.getByLabel("%", { exact: true }).fill("10");
  await press(page, "Preview");
  await shows(page, `1 grade of ${millName} will change.`);
  const changes = page.getByRole("region", { name: "Price changes" });
  await says(changes, grade, "110", "88");

  await page.getByLabel("Reason").fill("ZZ supplier letter");
  await press(page, "Apply change");
  await shows(page, `Changed 1 grade for ${millName}`);

  // The history shows the grades the change moved, before and after.
  const history = page.getByRole("region", { name: "Price history" });
  await says(history, grade, "ZZ supplier letter");
  await press(page, "Show all");
  await expect(history).toContainText("ZZ first list");
});

test("recosts the items on a machine and lists the recost", async ({ page, rpc }) => {
  const machine = await createTestMachine(rpc, { description: "ZZ recost press" });
  const { specNo } = await rpc.createSpec({
    customerCode: await customerNamed(rpc, "ZZ Recost"),
    description: "ZZ recost item",
    ...CARTON,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    route: [{ seq: 10, machineCode: machine }],
  });
  const seeded = await rpc.getSpecCosting({ specNo });
  await rpc.costSpec({
    specNo,
    quoteType: seeded.quoteType,
    inputs: { ...seeded.inputs, msfOverride: 100, columns: quantities(1000) },
  });

  await page.goto(`/specs/recost?machine=${machine}`);
  await expect(page.getByRole("heading", { name: "What to recost" })).toBeVisible();
  await press(page, "Preview");
  await shows(page, "1 item can be recosted.");
  const items = page.getByRole("region", { name: "Items to recost" });
  await expect(items).toContainText(specNo);
  await expect(page.getByRole("checkbox", { name: `Recost ${specNo}` })).toBeChecked();

  await page.getByLabel("Reason").fill("ZZ rates reviewed");
  await press(page, "Recost 1 item");
  await shows(page, "Recosted 1 item");
  await expect(page.getByRole("region", { name: "Recosted items" })).toContainText(specNo);
  await expect(rowWith(page, "ZZ rates reviewed").first()).toBeVisible();
});

test("deletes an unused item for good and refuses one that is unknown", async ({ page, rpc }) => {
  const { specNo } = await rpc.createSpec({
    customerCode: await customerNamed(rpc, "ZZ Delete"),
    description: "ZZ delete item",
    ...CARTON,
  });

  await page.goto("/specs");
  const dialog = await openDialog(page, "Delete items", "Delete items");
  await dialog.getByLabel("Item numbers").fill(`${specNo} ZZNOSUCH1`);
  await press(dialog, "Check");
  const table = dialog.getByRole("table", { name: "Items to delete" });
  await says(rowWith(table, specNo), "Yes, 1 version");
  await says(rowWith(table, "ZZNOSUCH1"), "No such item");
  await dialog.getByLabel("Reason").fill("ZZ entered twice");
  await press(dialog, "Delete 1 item");
  await shows(page, "Deleted 1 item");
  await expect(dialog).toBeHidden();

  const again = await openDialog(page, "Delete items", "Delete items");
  await again.getByText("Deletion log", { exact: true }).click();
  await says(again.getByRole("list", { name: "Deletion log" }), specNo, "ZZ entered twice");
});
