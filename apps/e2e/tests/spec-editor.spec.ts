import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { CARTON, closeWith, orderItem, priceAndApprove } from "./records.ts";
import { fillIn, openDialog, pickAction, press, rowWith, says } from "./screen.ts";

async function newCustomer(rpc: Rpc) {
  const code = testCode();
  const name = `ZZ Item editor ${code}`;
  await rpc.createCustomer({ code, name });
  return { code, name };
}

/** A mill grade on Setup › Board grades, and a machine on Setup › Machines. */
async function setupData(rpc: Rpc) {
  const mill = testCode(10);
  await rpc.createSupplier({ code: mill, name: `ZZ Mill ${mill}` });
  const grade = `ZZ ${testCode(8)} C`;
  const material = await rpc.createMaterial({ grade, description: "ZZ item editor board" });
  const price = await rpc.upsertSupplierMaterial({
    materialId: material.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const machine = `ZZ${testCode(6).slice(-4)}`;
  await rpc.createMachine({ code: machine, description: "ZZ item editor press" });
  return { grade, supplierMaterialId: price.id, machine };
}

const specNoOf = (page: Page) => /\/specs\/([A-Z0-9.-]+)/.exec(page.url())?.[1] ?? "";

const readiness = (page: Page) => page.getByRole("list", { name: "Before approval" });

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Fills the New spec dialog's description and size, and creates the spec. */
async function createSpecInDialog(page: Page, description: string) {
  const dialog = page.getByRole("dialog");
  await fillIn(dialog, {
    Description: description,
    "Length (in)": "18 5/16",
    "Width (in)": "12 1/2",
    "Depth (in)": "10 1/2",
  });
  await press(dialog, "Create item");
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");
}

async function setBreaks(page: Page, breaks: ReadonlyArray<readonly [string, string]>) {
  const dialog = await openDialog(page, "Edit price breaks");
  for (const [i, [quantity, price]] of breaks.entries()) {
    if ((await dialog.getByLabel(`Break ${i + 1} quantity`).count()) === 0) {
      await press(dialog, "Add break");
    }
    await dialog.getByLabel(`Break ${i + 1} quantity`).fill(quantity);
    await dialog.getByLabel(`Break ${i + 1} price`).fill(price);
  }
  await closeWith(dialog, "Save breaks");
}

test("creates an item on screen, completes and approves it, and orders it", async ({
  page,
  rpc,
  pageAs,
}) => {
  test.setTimeout(120_000);
  const { code, name } = await newCustomer(rpc);
  const { grade, supplierMaterialId, machine } = await setupData(rpc);
  const description = `ZZ editor carton ${code}`;

  await page.goto("/specs");
  const dialog = await openDialog(page, "New item");
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name }).click();
  await createSpecInDialog(page, description);
  const specNo = specNoOf(page);

  // A new spec lacks everything a job needs.
  await says(
    readiness(page),
    "A price at every quantity break: missing",
    "Board: missing",
    "Route: missing",
    "Pallet quantity: missing",
  );

  // Board and packing in the Edit window.
  await press(page, "Edit", { exact: true });
  // By name: a combobox's popover is a dialog too, and lingers while it animates closed.
  const sheet = page.getByRole("dialog", { name: `Edit item ${specNo}` });
  await choose(page, "Board from", "A mill");
  await sheet.getByLabel("Grade and supplier").click();
  await page.getByPlaceholder("Search grade or supplier…").fill(grade);
  await page.getByRole("option", { name: new RegExp(grade) }).click();
  await fillIn(sheet, { "Quantity per pallet": "250", "Die number": "ZZ-DIE-1" });
  await closeWith(sheet, "Save");
  await says(readiness(page), "Board: done", "Pallet quantity: done");

  // A route of one machine from Setup.
  const routeDialog = await openDialog(page, "Edit route");
  await press(routeDialog, "Add step");
  await choose(page, "Step 1 machine", new RegExp(`^${machine}`));
  await closeWith(routeDialog, "Save route");
  await expect(readiness(page)).toContainText("Route: done");

  // Two price breaks, and a plate charge.
  await setBreaks(page, [
    ["500", "1.25"],
    ["2000", "0.98"],
  ]);
  await expect(rowWith(page, "2,000+")).toContainText("$0.98");
  const charges = await openDialog(page, "Edit charges");
  await press(charges, "Add charge");
  await fillIn(charges, { "Charge 1 description": "ZZ print plates", "Charge 1 price": "150" });
  await closeWith(charges, "Save charges");
  await expect(page.getByText("Everything a job needs is on the item.")).toBeVisible();

  // Nothing missing: one click approves it.
  await press(page, "Approve", { exact: true });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
  await expect(readiness(page)).toHaveCount(0);
  // Its route stays open to whoever plans production, and to nobody else.
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  const quoting = await pageAs(["estimating"]);

  await quoting.goto(`/specs/${specNo}`);
  await expect(quoting.getByRole("button", { name: "Edit price breaks" })).toBeVisible();
  await expect(quoting.getByRole("button", { name: "Edit route" })).toHaveCount(0);

  const saved = await rpc.getSpec({ specNo });
  expect(saved).toMatchObject({ status: "approved", supplierMaterialId, palletQty: 250 });
  expect(saved.route.map((op) => op.machineCode)).toEqual([machine]);
  expect(saved.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
    [500, 1.25],
    [2000, 0.98],
  ]);
  expect(saved.charges.map((c) => [c.description, c.price])).toEqual([["ZZ print plates", 150]]);

  // Its price can still change, without a new version.
  await setBreaks(page, [
    ["500", "1.25"],
    ["2000", "1.05"],
  ]);
  await expect(rowWith(page, "2,000+")).toContainText("$1.05");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");

  // It can be ordered now, at the new price.
  await page.getByRole("link", { name: "New order" }).click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await fillIn(line, { Quantity: "2000", "Due date": businessDaysFromToday(15) }, { exact: true });
  await expect(line.getByLabel("Price each")).toHaveValue("1.05");
  await press(page, "Enter order");
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
});

test("raises a new version of an approved item and changes it", async ({ page, rpc }) => {
  test.setTimeout(60_000);
  const { code } = await newCustomer(rpc);
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: `ZZ versioned carton ${code}`,
    ...CARTON,
  });
  await priceAndApprove(rpc, specNo, [{ quantity: 1000, priceEach: 1.5 }]);

  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
  const dialog = await openDialog(page, "New version");
  await dialog.getByLabel("Reason").fill("ZZ customer wants it deeper");
  await closeWith(dialog, "Raise version");
  const heading = page.getByRole("heading", { level: 1 });
  await says(heading, `${specNo}.1`, "Pending");

  const sheet = await openDialog(page, "Edit", undefined, { exact: true });
  await sheet.getByLabel("Depth (in)").fill("11");
  await closeWith(sheet, "Save");
  await expect(page.getByText("18.3125″ × 12.5″ × 11″")).toBeVisible();
  await setBreaks(page, [["1000", "1.65"]]);

  await press(page, "Approve", { exact: true });
  // No board, route or pallet quantity: approval warns first.
  const approve = page.getByRole("dialog");
  await says(approve, "Board.", "Route.");
  await closeWith(approve, "Approve anyway");
  await expect(heading).toContainText("Approved");

  // Version 1 kept what was approved.
  const v1 = await rpc.getSpec({ specNo, versionNo: 1 });
  const v2 = await rpc.getSpec({ specNo, versionNo: 2 });
  expect([v1.status, v1.depth16ths, v1.qtyBreaks[0]?.priceEach]).toEqual(["approved", 168, 1.5]);
  expect([v2.status, v2.depth16ths, v2.qtyBreaks[0]?.priceEach]).toEqual(["approved", 176, 1.65]);
});

test("edits an ordered item in place: packing at once, a new size with a reason", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { code } = await newCustomer(rpc);
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: `ZZ carton in place ${code}`,
    ...CARTON,
    palletQty: 250,
  });
  await priceAndApprove(rpc, specNo, [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }]);
  const { line } = await orderItem(rpc, specNo, 1000, { dueIn: 15 });
  const woNo = line.worksOrderNo;

  // The pallet quantity changes from the Design panel with nothing more asked.
  await page.goto(`/specs/${specNo}`);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText("Live");
  const sheet = await openDialog(page, "Edit design", `Edit item ${specNo}`);
  await sheet.getByLabel("Quantity per pallet").fill("300");
  const band = sheet.getByRole("region", { name: "Changing an ordered item" });
  await expect(band).toHaveCount(0);
  await press(sheet, "Save", { exact: true });
  await expect(sheet).toBeHidden();
  await expect(heading).toContainText("Live");

  // A new size says what it reaches and wants a reason.
  await press(page, "Edit", { exact: true });
  await sheet.getByLabel("Depth (in)").fill("11");
  await says(band, "you are changing its size", `Job ${woNo}, not started, follows the change`);
  await expect(band.getByRole("button", { name: "Save as a new version" })).toBeVisible();
  await press(sheet, "Save", { exact: true });
  await expect(sheet.getByRole("alert")).toContainText("Give a reason for changing its size");
  await band.getByLabel("Reason").fill("ZZ deeper contents");
  await press(sheet, "Save", { exact: true });
  await expect(sheet).toBeHidden();
  await expect(page.getByText("18.3125″ × 12.5″ × 11″")).toBeVisible();

  // The prices were worked out for the old size, until someone says they still hold.
  const costing = page.getByRole("status", { name: "Costing out of date" });
  await expect(costing).toContainText("size changed since the costing");
  await press(costing, "Still right");
  await expect(costing).toHaveCount(0);

  await page.getByRole("tab", { name: "History", exact: true }).click();
  await says(page.getByRole("list", { name: "Item history" }), "size: ZZ deeper contents");
  const saved = await rpc.getSpec({ specNo });
  expect(saved).toMatchObject({ versionNo: 1, status: "live", palletQty: 300, depth16ths: 176 });
});

test("an item made on the customer's page cannot be approved without prices", async ({
  page,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: "Items" }).click();
  await press(page, "New item");
  await createSpecInDialog(page, `ZZ customer carton ${code}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");

  const dialog = await openDialog(page, "Approve", undefined, { exact: true });
  await says(
    dialog,
    "It can't be approved until these are done",
    "No price breaks yet. An item is approved at its prices.",
  );
  await expect(dialog.getByRole("button", { name: "Approve anyway" })).toBeDisabled();
  await press(dialog, "Cancel");

  // Lost: the status menu marks it dead, and it can be revived.
  await pickAction(page, "Change status", "Mark dead (lost)");
  await press(page.getByRole("dialog"), "Mark dead");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Dead");
  await pickAction(page, "Change status", "Revive as pending");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");
});
