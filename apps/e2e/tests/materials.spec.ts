import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The board grades screen and the supplier record's board prices: adding and changing grades
 * and what a supplier charges for them. Made-up ZZ grades and suppliers only; each test
 * retires its grades afterwards.
 */

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 900 } });

const gradesToRetire: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (gradesToRetire.length > 0) {
    const id = gradesToRetire.pop();
    if (id !== undefined) await rpc(request, "updateMaterial", { id, active: false });
  }
});

async function newGrade(request: APIRequestContext) {
  const grade = `ZZ ${testCode(8)}`;
  const { id } = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e board",
  });
  gradesToRetire.push(id);
  return { id, grade };
}

async function newSupplier(request: APIRequestContext) {
  const code = testCode(10);
  await rpc(request, "createSupplier", { code, name: `ZZ Board Mill ${code}` });
  return code;
}

async function openMaterials(page: Page, query = "") {
  await page.goto(`/setup/materials${query}`);
  await expect(page.getByRole("heading", { name: "Board grades", level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

test("adds a board grade and edits it", async ({ page, request }) => {
  const grade = `ZZ ${testCode(8)}`;
  await openMaterials(page);

  await page.getByRole("button", { name: "New board grade" }).click();
  const create = page.getByRole("dialog", { name: "New board grade" });
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  await create.getByLabel("Description").fill("ZZ e2e kraft");
  await create.getByLabel("Weight (lbs per 1000 ft²)").fill("95");
  await create.getByRole("button", { name: "Add grade" }).click();
  await expect(create).toBeHidden();

  await page.getByLabel("Search").fill(grade);
  const row = page.getByRole("row").filter({ hasText: grade });
  await expect(row).toContainText("ZZ e2e kraft");
  await expect(row).toContainText("95");
  const created = await rpc<Array<{ id: number }>>(request, "listMaterials", { search: grade });
  for (const m of created) gradesToRetire.push(m.id);

  await row.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `Edit ${grade}` });
  await expect(edit.getByLabel("Grade", { exact: true })).toHaveValue(grade);
  await edit.getByLabel("Description").fill("ZZ e2e white top");
  await edit.getByRole("button", { name: "Save grade" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("ZZ e2e white top");
});

test("refuses a grade that already exists", async ({ page, request }) => {
  const { grade } = await newGrade(request);
  await openMaterials(page);
  await page.getByRole("button", { name: "New board grade" }).click();
  const create = page.getByRole("dialog", { name: "New board grade" });
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  await create.getByRole("button", { name: "Add grade" }).click();
  await expect(create.getByRole("alert")).toContainText(`Board grade ${grade} already exists`);
});

test("adds a supplier's price bands for a grade and changes them", async ({ page, request }) => {
  const { id, grade } = await newGrade(request);
  const supplier = await newSupplier(request);
  await openMaterials(page, `?material=${id}`);

  await page.getByRole("button", { name: "Add supplier price" }).click();
  const add = page.getByRole("dialog", { name: "Add supplier price" });
  await expect(add.getByLabel("Board grade")).toContainText(grade);
  await add.getByLabel("Supplier code").fill(supplier.toLowerCase());
  await add.getByLabel("Supplier's reference").fill("ZZ-REF-1");
  await add.getByLabel("Band 1 up to ft²").fill("4999");
  await add.getByLabel("Band 1 price per 1000 ft²").fill("650");
  await add.getByRole("button", { name: "Add band" }).click();
  await add.getByLabel("Band 2 price per 1000 ft²").fill("600");
  await add.getByRole("button", { name: "Save prices" }).click();
  await expect(add).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: supplier });
  await expect(row).toContainText("ZZ-REF-1");
  await expect(row).toContainText("0–4,999 ft²: $650.00");
  await expect(row).toContainText("5,000–9,999,999 ft²: $600.00");

  await row.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `${grade} from ${supplier}` });
  await expect(edit.getByLabel("Band 1 up to ft²")).toHaveValue("4999");
  // A band must start above the one before it.
  await edit.getByLabel("Band 2 up to ft²").fill("100");
  await edit.getByRole("button", { name: "Save prices" }).click();
  await expect(edit.getByRole("alert")).toContainText("Band 2 must go above 4,999 ft²");
  await edit.getByLabel("Band 2 up to ft²").fill("");
  await edit.getByLabel("Band 2 price per 1000 ft²").fill("590");
  await edit.getByRole("button", { name: "Save prices" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("5,000–9,999,999 ft²: $590.00");
});

test("sets who a grade is bought from first, changes it and takes it off", async ({
  page,
  request,
}) => {
  const { id, grade } = await newGrade(request);
  const [first, second] = [await newSupplier(request), await newSupplier(request)];
  for (const supplierCode of [first, second]) {
    await rpc(request, "upsertSupplierMaterial", {
      materialId: id,
      supplierCode,
      bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
    });
  }
  await openMaterials(page, `?material=${id}`);

  await page.getByRole("button", { name: "Add preferred supplier" }).click();
  const add = page.getByRole("dialog", { name: "Add a preferred supplier" });
  await expect(add.getByLabel("Board grade")).toContainText(grade);
  await add.getByLabel("Buy from").click();
  await page.getByRole("option", { name: first }).click();
  await add.getByLabel("Width from (in)").fill("60");
  await add.getByLabel("Width to (in)").fill("40");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add.getByRole("alert")).toContainText("The smallest width is more than the largest");
  await add.getByLabel("Width from (in)").fill("20 1/2");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toBeHidden();

  const edit = page.getByRole("button", { name: `Edit the preferred supplier for ${grade}` });
  const row = page.getByRole("row").filter({ has: edit });
  await expect(row).toContainText(`ZZ Board Mill ${first}`);
  await expect(row).toContainText("20.5–40");

  await edit.click();
  const change = page.getByRole("dialog", { name: `Preferred supplier for ${grade}` });
  await change.getByLabel("Buy from").click();
  await page.getByRole("option", { name: second }).click();
  await change.getByLabel("Width from (in)").fill("");
  await change.getByLabel("Width to (in)").fill("");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  await expect(row).toContainText(`ZZ Board Mill ${second}`);
  await expect(row).toContainText("Every size");

  await edit.click();
  await change.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
});

test("adds and edits a grade price from the supplier record", async ({ page, request }) => {
  const { grade } = await newGrade(request);
  const supplier = await newSupplier(request);
  await page.goto(`/suppliers/${supplier}`);
  await expect(page.getByRole("heading", { name: `ZZ Board Mill ${supplier}` })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("tab", { name: "Board prices" }).click();
  await expect(page.getByText("No board grades from this supplier.")).toBeVisible();

  await page.getByRole("button", { name: "Add grade price" }).click();
  const add = page.getByRole("dialog", { name: "Add supplier price" });
  await expect(add.getByLabel("Supplier code")).toHaveCount(0);
  await add.getByLabel("Board grade").click();
  await page.getByRole("option", { name: `${grade} · ZZ e2e board` }).click();
  // The last band left open goes on to any area.
  await add.getByLabel("Band 1 price per 1000 ft²").fill("700");
  await add.getByRole("button", { name: "Save prices" }).click();
  await expect(add).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: grade });
  // Each area band is a column.
  await expect(page.getByRole("columnheader", { name: "0–9,999,999 ft²" })).toBeVisible();
  await expect(row).toContainText("$700.00");

  await row.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `${grade} from ${supplier}` });
  await edit.getByLabel("Transport cost").fill("12.5");
  await edit.getByLabel("Active").click();
  await edit.getByRole("button", { name: "Save prices" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("12.50");
  await expect(row).toContainText("Inactive");
});

test("sets a grade's board type and a supplier's contract prices, then deletes the price", async ({
  page,
  request,
}) => {
  const { id, grade } = await newGrade(request);
  const supplier = await newSupplier(request);
  await rpc(request, "upsertSupplierMaterial", {
    materialId: id,
    supplierCode: supplier,
    bands: [{ fromFt2: 0, toFt2: 9999999, pricePerMsf: 640 }],
  });
  await openMaterials(page, `?material=${id}`);

  await page.getByLabel("Search").fill(grade);
  const gradeRow = page.getByRole("row").filter({ hasText: grade }).first();
  await expect(gradeRow).toContainText("Single wall");
  await gradeRow.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `Edit ${grade}` });
  await edit.getByLabel("Board type").click();
  await page.getByRole("option", { name: "Double wall" }).click();
  await edit.getByRole("button", { name: "Save grade" }).click();
  await expect(edit).toBeHidden();
  await expect(gradeRow).toContainText("Double wall");

  const priceRow = page.getByRole("row").filter({ hasText: supplier });
  await priceRow.getByRole("button", { name: "Edit" }).click();
  const price = page.getByRole("dialog", { name: `${grade} from ${supplier}` });
  await price.getByLabel("Contract prices", { exact: true }).click();
  await price.getByRole("button", { name: "Save prices" }).click();
  await expect(price).toBeHidden();
  await expect(priceRow).toContainText("Contract prices");

  await priceRow.getByRole("button", { name: "Edit" }).click();
  await price.getByRole("button", { name: "Delete" }).click();
  const confirm = page.getByRole("alertdialog", { name: `Delete ${grade} from ${supplier}?` });
  await confirm.getByRole("button", { name: "Delete price" }).click();
  await expect(confirm).toBeHidden();
  await expect(price).toBeHidden();
  await expect(priceRow).toHaveCount(0);
});

test("adds standard grades with their ECT and burst tests in a flute", async ({
  page,
  request,
}) => {
  // A made-up two-letter flute: double wall, so its grades are 42 to 82 ECT and 200# to 400#.
  const flute = testCode(6);
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  try {
    await openMaterials(page);
    await page.getByRole("button", { name: "Add standard grades" }).click();
    const dialog = page.getByRole("dialog", { name: "Add standard grades" });
    await dialog.getByRole("combobox", { name: "Flute" }).click();
    await page.getByRole("option", { name: new RegExp(`^${flute}`) }).click();
    await expect(dialog).toContainText(`Double wall grades in ${flute} flute`);
    await dialog.getByRole("checkbox", { name: "51 ECT" }).check();
    await dialog.getByRole("checkbox", { name: "275# test" }).check();
    await dialog.getByRole("button", { name: "Add grades" }).click();
    await expect(dialog).toBeHidden();

    const added = await rpc<Array<{ id: number }>>(request, "listMaterials", { fluteCode: flute });
    for (const m of added) gradesToRetire.push(m.id);
    expect(added).toHaveLength(2);

    await page.getByLabel("Search").fill(flute);
    const ect = page.getByRole("row").filter({ hasText: `ECT 51 ${flute}` });
    await expect(ect).toContainText("51 ECT");
    await expect(ect).toContainText("Double wall");
    await expect(page.getByRole("row").filter({ hasText: `275# ${flute}` })).toContainText(
      "275# test",
    );

    // The test is kept on the grade, and can be changed there.
    await ect.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: `Edit ECT 51 ${flute}` });
    await expect(edit.getByLabel("ECT (lb/in)")).toHaveValue("51");
    await edit.getByLabel("ECT (lb/in)").fill("48");
    await edit.getByRole("button", { name: "Save grade" }).click();
    await expect(edit).toBeHidden();
    await expect(ect).toContainText("48 ECT");
  } finally {
    await rpc(request, "upsertFlute", { code: flute, active: false });
  }
});
