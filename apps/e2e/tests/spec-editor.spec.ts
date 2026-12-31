import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The spec editor (quote-to-invoice gap 2.1): a spec is created, completed and approved on
 * screen, then ordered; an approved spec gets a new version to change it. Setup data (the
 * customer, a mill grade, a machine) comes from the API; everything on the spec is entered
 * on screen. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });

interface SpecDetail {
  readonly specNo: string;
  readonly versionNo: number;
  readonly status: string;
  readonly supplierMaterialId: number | null;
  readonly palletQty: number;
  readonly depth16ths: number;
  readonly route: ReadonlyArray<{ readonly machineCode: string }>;
  readonly qtyBreaks: ReadonlyArray<{ readonly quantity: number; readonly priceEach: number }>;
  readonly charges: ReadonlyArray<{ readonly description: string; readonly price: number }>;
}

async function newCustomer(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Item editor ${code}`;
  await rpc(request, "createCustomer", { code, name });
  return { code, name };
}

/** A mill grade on Setup › Board grades, and a machine on Setup › Machines. */
async function setupData(request: APIRequestContext) {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = `ZZ ${testCode(8)} C`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ item editor board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const machine = `ZZ${testCode(6).slice(-4)}`;
  await rpc(request, "createMachine", { code: machine, description: "ZZ item editor press" });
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
  await dialog.getByLabel("Description").fill(description);
  await dialog.getByLabel("Length (in)").fill("18 5/16");
  await dialog.getByLabel("Width (in)").fill("12 1/2");
  await dialog.getByLabel("Depth (in)").fill("10 1/2");
  await dialog.getByRole("button", { name: "Create item" }).click();
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");
}

async function setBreaks(page: Page, breaks: ReadonlyArray<readonly [string, string]>) {
  await page.getByRole("button", { name: "Edit price breaks" }).click();
  const dialog = page.getByRole("dialog");
  for (const [i, [quantity, price]] of breaks.entries()) {
    if ((await dialog.getByLabel(`Break ${i + 1} quantity`).count()) === 0) {
      await dialog.getByRole("button", { name: "Add break" }).click();
    }
    await dialog.getByLabel(`Break ${i + 1} quantity`).fill(quantity);
    await dialog.getByLabel(`Break ${i + 1} price`).fill(price);
  }
  await dialog.getByRole("button", { name: "Save breaks" }).click();
  await expect(dialog).toBeHidden();
}

test("creates an item on screen, completes and approves it, and orders it", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const { code, name } = await newCustomer(request);
  const { grade, supplierMaterialId, machine } = await setupData(request);
  const description = `ZZ editor carton ${code}`;

  await page.goto("/specs");
  await page.getByRole("button", { name: "New item" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name }).click();
  await createSpecInDialog(page, description);
  const specNo = specNoOf(page);

  // A new spec lacks everything a job needs.
  await expect(readiness(page)).toContainText("A price at every quantity break: missing");
  await expect(readiness(page)).toContainText("Board: missing");
  await expect(readiness(page)).toContainText("Route: missing");
  await expect(readiness(page)).toContainText("Pallet quantity: missing");

  // Board and packing in the Edit window.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  // By name: a combobox's popover is a dialog too, and lingers while it animates closed.
  const sheet = page.getByRole("dialog", { name: `Edit item ${specNo}` });
  await choose(page, "Board from", "A mill");
  await sheet.getByLabel("Grade and supplier").click();
  await page.getByPlaceholder("Search grade or supplier…").fill(grade);
  await page.getByRole("option", { name: new RegExp(grade) }).click();
  await sheet.getByLabel("Quantity per pallet").fill("250");
  await sheet.getByLabel("Die number").fill("ZZ-DIE-1");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(readiness(page)).toContainText("Board: done");
  await expect(readiness(page)).toContainText("Pallet quantity: done");

  // A route of one machine from Setup.
  await page.getByRole("button", { name: "Edit route" }).click();
  const routeDialog = page.getByRole("dialog");
  await routeDialog.getByRole("button", { name: "Add step" }).click();
  await choose(page, "Step 1 machine", new RegExp(`^${machine}`));
  await routeDialog.getByRole("button", { name: "Save route" }).click();
  await expect(routeDialog).toBeHidden();
  await expect(readiness(page)).toContainText("Route: done");

  // Two price breaks, and a plate charge.
  await setBreaks(page, [
    ["500", "1.25"],
    ["2000", "0.98"],
  ]);
  await expect(page.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$0.98");
  await page.getByRole("button", { name: "Edit charges" }).click();
  const charges = page.getByRole("dialog");
  await charges.getByRole("button", { name: "Add charge" }).click();
  await charges.getByLabel("Charge 1 description").fill("ZZ print plates");
  await charges.getByLabel("Charge 1 price").fill("150");
  await charges.getByRole("button", { name: "Save charges" }).click();
  await expect(charges).toBeHidden();
  await expect(page.getByText("Everything a job needs is on the item.")).toBeVisible();

  // Nothing missing: one click approves it.
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
  await expect(readiness(page)).toHaveCount(0);
  // Its route stays open to whoever plans production, and to nobody else.
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  const quoting = await pageAs(browser, ["estimating"]);
  try {
    await quoting.goto(`/specs/${specNo}`);
    await expect(quoting.getByRole("button", { name: "Edit price breaks" })).toBeVisible();
    await expect(quoting.getByRole("button", { name: "Edit route" })).toHaveCount(0);
  } finally {
    await quoting.context().close();
  }

  const saved = await rpc<SpecDetail>(request, "getSpec", { specNo });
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
  await expect(page.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$1.05");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");

  // It can be ordered now, at the new price.
  await page.getByRole("link", { name: "New order" }).click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("2000");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(15));
  await expect(line.getByLabel("Price each")).toHaveValue("1.05");
  await page.getByRole("button", { name: "Enter order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
});

test("raises a new version of an approved item and changes it", async ({ page, request }) => {
  test.setTimeout(60_000);
  const { code } = await newCustomer(request);
  const { specNo } = await rpc<SpecDetail>(request, "createSpec", {
    customerCode: code,
    description: `ZZ versioned carton ${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
  await page.getByRole("button", { name: "New version" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("ZZ customer wants it deeper");
  await dialog.getByRole("button", { name: "Raise version" }).click();
  await expect(dialog).toBeHidden();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText(`${specNo}.1`);
  await expect(heading).toContainText("Pending");

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Depth (in)").fill("11");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("18.3125″ × 12.5″ × 11″")).toBeVisible();
  await setBreaks(page, [["1000", "1.65"]]);

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  // No board, route or pallet quantity: approval warns first.
  const approve = page.getByRole("dialog");
  await expect(approve).toContainText("Board.");
  await expect(approve).toContainText("Route.");
  await approve.getByRole("button", { name: "Approve anyway" }).click();
  await expect(approve).toBeHidden();
  await expect(heading).toContainText("Approved");

  // Version 1 kept what was approved.
  const v1 = await rpc<SpecDetail>(request, "getSpec", { specNo, versionNo: 1 });
  const v2 = await rpc<SpecDetail>(request, "getSpec", { specNo, versionNo: 2 });
  expect([v1.status, v1.depth16ths, v1.qtyBreaks[0]?.priceEach]).toEqual(["approved", 168, 1.5]);
  expect([v2.status, v2.depth16ths, v2.qtyBreaks[0]?.priceEach]).toEqual(["approved", 176, 1.65]);
});

test("edits an ordered item in place: packing at once, a new size with a reason", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code } = await newCustomer(request);
  const { specNo } = await rpc<SpecDetail>(request, "createSpec", {
    customerCode: code,
    description: `ZZ carton in place ${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    palletQty: 250,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
  });
  const woNo = line.worksOrderNo;

  // The pallet quantity changes from the Design panel with nothing more asked.
  await page.goto(`/specs/${specNo}`);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText("Live", { timeout: 20_000 });
  await page.getByRole("button", { name: "Edit design" }).click();
  const sheet = page.getByRole("dialog", { name: `Edit item ${specNo}` });
  await sheet.getByLabel("Quantity per pallet").fill("300");
  const band = sheet.getByRole("region", { name: "Changing an ordered item" });
  await expect(band).toHaveCount(0);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(heading).toContainText("Live");

  // A new size says what it reaches and wants a reason.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await sheet.getByLabel("Depth (in)").fill("11");
  await expect(band).toContainText("you are changing its size");
  await expect(band).toContainText(`Job ${woNo}, not started, follows the change`);
  await expect(band.getByRole("button", { name: "Save as a new version" })).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet.getByRole("alert")).toContainText("Give a reason for changing its size");
  await band.getByLabel("Reason").fill("ZZ deeper contents");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("18.3125″ × 12.5″ × 11″")).toBeVisible();

  // The prices were worked out for the old size, until someone says they still hold.
  const costing = page.getByRole("status", { name: "Costing out of date" });
  await expect(costing).toContainText("size changed since the costing");
  await costing.getByRole("button", { name: "Still right" }).click();
  await expect(costing).toHaveCount(0);

  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("list", { name: "Item history" })).toContainText(
    "size: ZZ deeper contents",
  );
  const saved = await rpc<SpecDetail>(request, "getSpec", { specNo });
  expect(saved).toMatchObject({ versionNo: 1, status: "live", palletQty: 300, depth16ths: 176 });
});

test("an item made on the customer's page cannot be approved without prices", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: "Items" }).click();
  await page.getByRole("button", { name: "New item" }).click();
  await createSpecInDialog(page, `ZZ customer carton ${code}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("It can't be approved until these are done");
  await expect(dialog).toContainText("No price breaks yet. An item is approved at its prices.");
  await expect(dialog.getByRole("button", { name: "Approve anyway" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Lost: the status menu marks it dead, and it can be revived.
  await page.getByRole("button", { name: "Change status" }).click();
  await page.getByRole("menuitem", { name: "Mark dead (lost)" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark dead" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Dead");
  await page.getByRole("button", { name: "Change status" }).click();
  await page.getByRole("menuitem", { name: "Revive as pending" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Pending");
});
