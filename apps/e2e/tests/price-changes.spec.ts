import { expect, test } from "./fixtures.ts";
import { quantities } from "./quotes-helpers.ts";
import { openDialog, press, rowWith, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test("changes a supplier's purchase prices by a % and keeps the history", async ({ page, rpc }) => {
  const code = testCode();
  await rpc.createSupplier({ code, name: `ZZ Board Mill ${code}` });
  const grade = `ZZ ${code} B`;
  const material = await rpc.createMaterial({ grade });
  await rpc.upsertSupplierMaterial({
    materialId: material.id,
    supplierCode: code,
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 99999, pricePerMsf: 80 },
    ],
    reason: "ZZ first list",
  });

  await page.goto(`/setup/supplier-prices?supplier=${code}`);
  await expect(page.getByRole("heading", { name: "New change" })).toBeVisible();
  await page.getByLabel("%", { exact: true }).fill("10");
  await press(page, "Preview");
  await expect(page.getByText(`1 grade of ZZ Board Mill ${code} will change.`)).toBeVisible();
  const changes = page.getByRole("region", { name: "Price changes" });
  await says(changes, grade, "110", "88");

  await page.getByLabel("Reason").fill("ZZ supplier letter");
  await press(page, "Apply change");
  await expect(page.getByText(`Changed 1 grade for ZZ Board Mill ${code}`)).toBeVisible();

  // The history shows the grades the change moved, before and after.
  const history = page.getByRole("region", { name: "Price history" });
  await says(history, grade, "ZZ supplier letter");
  await press(page, "Show all");
  await expect(history).toContainText("ZZ first list");
});

test("recosts the items on a machine and lists the recost", async ({ page, rpc }) => {
  const code = testCode();
  const customer = `ZZ${code.slice(-6)}`;
  await rpc.createCustomer({ code: customer, name: `ZZ Recost ${customer}` });
  const machine = `ZZ${code.slice(-4)}`;
  await rpc.createMachine({ code: machine, description: "ZZ recost press" });
  const spec = await rpc.createSpec({
    customerCode: customer,
    description: `ZZ recost ${customer}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    blankWidth16ths: 293,
    blankLength16ths: 736,
  });
  await rpc.setSpecRoute({ specNo: spec.specNo, route: [{ seq: 10, machineCode: machine }] });
  const seeded = await rpc.getSpecCosting({ specNo: spec.specNo });
  await rpc.costSpec({
    specNo: spec.specNo,
    quoteType: seeded.quoteType,
    inputs: { ...seeded.inputs, msfOverride: 100, columns: quantities(1000) },
  });

  await page.goto(`/specs/recost?machine=${machine}`);
  await expect(page.getByRole("heading", { name: "What to recost" })).toBeVisible();
  await press(page, "Preview");
  await expect(page.getByText("1 item can be recosted.")).toBeVisible();
  const items = page.getByRole("region", { name: "Items to recost" });
  await expect(items).toContainText(spec.specNo);
  await expect(page.getByRole("checkbox", { name: `Recost ${spec.specNo}` })).toBeChecked();

  await page.getByLabel("Reason").fill("ZZ rates reviewed");
  await press(page, "Recost 1 item");
  await expect(page.getByText("Recosted 1 item")).toBeVisible();
  await expect(page.getByRole("region", { name: "Recosted items" })).toContainText(spec.specNo);
  await expect(rowWith(page, "ZZ rates reviewed").first()).toBeVisible();
});

test("deletes an unused item for good and refuses one that is unknown", async ({ page, rpc }) => {
  const code = testCode();
  const customer = `ZZ${code.slice(-6)}`;
  await rpc.createCustomer({ code: customer, name: `ZZ Delete ${customer}` });
  const spec = await rpc.createSpec({
    customerCode: customer,
    description: `ZZ delete ${customer}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });

  await page.goto("/specs");
  const dialog = await openDialog(page, "Delete items", "Delete items");
  await dialog.getByLabel("Item numbers").fill(`${spec.specNo} ZZNOSUCH1`);
  await press(dialog, "Check");
  const table = dialog.getByRole("table", { name: "Items to delete" });
  await says(rowWith(table, spec.specNo), "Yes, 1 version");
  await says(rowWith(table, "ZZNOSUCH1"), "No such item");
  await dialog.getByLabel("Reason").fill("ZZ entered twice");
  await press(dialog, "Delete 1 item");
  await expect(page.getByText("Deleted 1 item")).toBeVisible();
  await expect(dialog).toBeHidden();

  const again = await openDialog(page, "Delete items", "Delete items");
  await again.getByText("Deletion log", { exact: true }).click();
  await says(again.getByRole("list", { name: "Deletion log" }), spec.specNo, "ZZ entered twice");
});
