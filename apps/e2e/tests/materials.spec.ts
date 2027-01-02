import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, isRefused, openDialog, openPage, press, rowWith, says } from "./screen.ts";

/**
 * The board grades screen and the supplier record's board prices: adding and changing grades
 * and what a supplier charges for them. Made-up ZZ grades and suppliers only; each test
 * retires its grades afterwards.
 */

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ viewport: { width: 1920, height: 900 } });

const gradesToRetire: Array<number> = [];

test.afterEach(async ({ rpc }) => {
  while (gradesToRetire.length > 0) {
    const id = gradesToRetire.pop();
    if (id !== undefined) await rpc.updateMaterial({ id, active: false });
  }
});

async function newGrade(rpc: Rpc) {
  const grade = `ZZ ${testCode(8)}`;
  const { id } = await rpc.createMaterial({ grade, description: "ZZ e2e board" });
  gradesToRetire.push(id);
  return { id, grade };
}

async function newSupplier(rpc: Rpc) {
  const code = testCode(10);
  await rpc.createSupplier({ code, name: `ZZ Board Mill ${code}` });
  return code;
}

async function openMaterials(page: Page, query = "") {
  await openPage(page, `/setup/materials${query}`, "Board grades");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("adds a board grade and edits it", async ({ page, rpc }) => {
  const grade = `ZZ ${testCode(8)}`;
  await openMaterials(page);

  const create = await openDialog(page, "New board grade", "New board grade");
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  await fillIn(create, { Description: "ZZ e2e kraft", "Weight (lbs per 1000 ft²)": "95" });
  await closeWith(create, "Add grade");

  await page.getByLabel("Search").fill(grade);
  const row = rowWith(page, grade);
  await says(row, "ZZ e2e kraft", "95");
  const created = await rpc.listMaterials({ search: grade });
  for (const m of created) gradesToRetire.push(m.id);

  const edit = await openDialog(row, "Edit", `Edit ${grade}`);
  await expect(edit.getByLabel("Grade", { exact: true })).toHaveValue(grade);
  await edit.getByLabel("Description").fill("ZZ e2e white top");
  await closeWith(edit, "Save grade");
  await expect(row).toContainText("ZZ e2e white top");
});

test("refuses a grade that already exists", async ({ page, rpc }) => {
  const { grade } = await newGrade(rpc);
  await openMaterials(page);
  const create = await openDialog(page, "New board grade", "New board grade");
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  await isRefused(create, "Add grade", `Board grade ${grade} already exists`);
});

test("adds a supplier's price bands for a grade and changes them", async ({ page, rpc }) => {
  const { id, grade } = await newGrade(rpc);
  const supplier = await newSupplier(rpc);
  await openMaterials(page, `?material=${id}`);

  const add = await openDialog(page, "Add supplier price", "Add supplier price");
  await expect(add.getByLabel("Board grade")).toContainText(grade);
  await fillIn(add, {
    "Supplier code": supplier.toLowerCase(),
    "Supplier's reference": "ZZ-REF-1",
    "Band 1 up to ft²": "4999",
    "Band 1 price per 1000 ft²": "650",
  });
  await press(add, "Add band");
  await add.getByLabel("Band 2 price per 1000 ft²").fill("600");
  await closeWith(add, "Save prices");

  const row = rowWith(page, supplier);
  await says(row, "ZZ-REF-1", "0–4,999 ft²: $650.00", "5,000–9,999,999 ft²: $600.00");

  const edit = await openDialog(row, "Edit", `${grade} from ${supplier}`);
  await expect(edit.getByLabel("Band 1 up to ft²")).toHaveValue("4999");
  // A band must start above the one before it.
  await edit.getByLabel("Band 2 up to ft²").fill("100");
  await isRefused(edit, "Save prices", "Band 2 must go above 4,999 ft²");
  await fillIn(edit, { "Band 2 up to ft²": "", "Band 2 price per 1000 ft²": "590" });
  await closeWith(edit, "Save prices");
  await expect(row).toContainText("5,000–9,999,999 ft²: $590.00");
});

test("sets who a grade is bought from first, changes it and takes it off", async ({
  page,
  rpc,
}) => {
  const { id, grade } = await newGrade(rpc);
  const [first, second] = [await newSupplier(rpc), await newSupplier(rpc)];
  for (const supplierCode of [first, second]) {
    await rpc.upsertSupplierMaterial({
      materialId: id,
      supplierCode,
      bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
    });
  }
  await openMaterials(page, `?material=${id}`);

  const add = await openDialog(page, "Add preferred supplier", "Add a preferred supplier");
  await expect(add.getByLabel("Board grade")).toContainText(grade);
  await add.getByLabel("Buy from").click();
  await page.getByRole("option", { name: first }).click();
  await fillIn(add, { "Width from (in)": "60", "Width to (in)": "40" });
  await isRefused(add, "Save", "The smallest width is more than the largest");
  await add.getByLabel("Width from (in)").fill("20 1/2");
  await closeWith(add, "Save");

  const edit = page.getByRole("button", { name: `Edit the preferred supplier for ${grade}` });
  const row = page.getByRole("row").filter({ has: edit });
  await says(row, `ZZ Board Mill ${first}`, "20.5–40");

  await edit.click();
  const change = page.getByRole("dialog", { name: `Preferred supplier for ${grade}` });
  await change.getByLabel("Buy from").click();
  await page.getByRole("option", { name: second }).click();
  await fillIn(change, { "Width from (in)": "", "Width to (in)": "" });
  await closeWith(change, "Save");
  await says(row, `ZZ Board Mill ${second}`, "Every size");

  await edit.click();
  await press(change, "Remove");
  await press(page.getByRole("alertdialog"), "Remove");
  await expect(row).toHaveCount(0);
});

test("adds and edits a grade price from the supplier record", async ({ page, rpc }) => {
  const { grade } = await newGrade(rpc);
  const supplier = await newSupplier(rpc);
  await page.goto(`/suppliers/${supplier}`);
  await expect(page.getByRole("heading", { name: `ZZ Board Mill ${supplier}` })).toBeVisible();
  await page.getByRole("tab", { name: "Board prices" }).click();
  await expect(page.getByText("No board grades from this supplier.")).toBeVisible();

  const add = await openDialog(page, "Add grade price", "Add supplier price");
  await expect(add.getByLabel("Supplier code")).toHaveCount(0);
  await add.getByLabel("Board grade").click();
  await page.getByRole("option", { name: `${grade} · ZZ e2e board` }).click();
  // The last band left open goes on to any area.
  await add.getByLabel("Band 1 price per 1000 ft²").fill("700");
  await closeWith(add, "Save prices");

  const row = rowWith(page, grade);
  // Each area band is a column.
  await expect(page.getByRole("columnheader", { name: "0–9,999,999 ft²" })).toBeVisible();
  await expect(row).toContainText("$700.00");

  const edit = await openDialog(row, "Edit", `${grade} from ${supplier}`);
  await edit.getByLabel("Transport cost").fill("12.5");
  await edit.getByLabel("Active").click();
  await closeWith(edit, "Save prices");
  await says(row, "12.50", "Inactive");
});

test("sets a grade's board type and a supplier's contract prices, then deletes the price", async ({
  page,
  rpc,
}) => {
  const { id, grade } = await newGrade(rpc);
  const supplier = await newSupplier(rpc);
  await rpc.upsertSupplierMaterial({
    materialId: id,
    supplierCode: supplier,
    bands: [{ fromFt2: 0, toFt2: 9999999, pricePerMsf: 640 }],
  });
  await openMaterials(page, `?material=${id}`);

  await page.getByLabel("Search").fill(grade);
  const gradeRow = rowWith(page, grade).first();
  await expect(gradeRow).toContainText("Single wall");
  const edit = await openDialog(gradeRow, "Edit", `Edit ${grade}`);
  await edit.getByLabel("Board type").click();
  await page.getByRole("option", { name: "Double wall" }).click();
  await closeWith(edit, "Save grade");
  await expect(gradeRow).toContainText("Double wall");

  const priceRow = rowWith(page, supplier);
  const price = await openDialog(priceRow, "Edit", `${grade} from ${supplier}`);
  await price.getByLabel("Contract prices", { exact: true }).click();
  await closeWith(price, "Save prices");
  await expect(priceRow).toContainText("Contract prices");

  await press(priceRow, "Edit");
  await press(price, "Delete");
  const confirm = page.getByRole("alertdialog", { name: `Delete ${grade} from ${supplier}?` });
  await closeWith(confirm, "Delete price");
  await expect(price).toBeHidden();
  await expect(priceRow).toHaveCount(0);
});

test("adds standard grades with their ECT and burst tests in a flute", async ({ page, rpc }) => {
  // A made-up two-letter flute: double wall, so its grades are 42 to 82 ECT and 200# to 400#.
  const flute = testCode(6);
  await rpc.upsertFlute({ code: flute, description: "ZZ e2e flute" });
  try {
    await openMaterials(page);
    const dialog = await openDialog(page, "Add standard grades", "Add standard grades");
    await choose(dialog, "Flute", new RegExp(`^${flute}`));
    await expect(dialog).toContainText(`Double wall grades in ${flute} flute`);
    await dialog.getByRole("checkbox", { name: "51 ECT" }).check();
    await dialog.getByRole("checkbox", { name: "275# test" }).check();
    await closeWith(dialog, "Add grades");

    const added = await rpc.listMaterials({ fluteCode: flute });
    for (const m of added) gradesToRetire.push(m.id);
    expect(added).toHaveLength(2);

    await page.getByLabel("Search").fill(flute);
    const ect = rowWith(page, `ECT 51 ${flute}`);
    await says(ect, "51 ECT", "Double wall");
    await expect(rowWith(page, `275# ${flute}`)).toContainText("275# test");

    // The test is kept on the grade, and can be changed there.
    const edit = await openDialog(ect, "Edit", `Edit ECT 51 ${flute}`);
    await expect(edit.getByLabel("ECT (lb/in)")).toHaveValue("51");
    await edit.getByLabel("ECT (lb/in)").fill("48");
    await closeWith(edit, "Save grade");
    await expect(ect).toContainText("48 ECT");
  } finally {
    await rpc.upsertFlute({ code: flute, active: false });
  }
});
