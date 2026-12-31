import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The tooling register (OrderlineBOX Forme List and Stereo List): adding, editing and retiring
 * dies and printing plates. Made-up ZZ numbers only; each test retires what it added.
 */

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 2400, height: 900 } });

const added: Array<string> = [];

test.afterEach(async ({ request }) => {
  while (added.length > 0) {
    const number = added.pop();
    const tools = await rpc<Array<{ id: number; number: string }>>(request, "listTooling", {
      search: number,
    });
    for (const tool of tools.filter((t) => t.number === number)) {
      await rpc(request, "retireTooling", { id: tool.id });
    }
  }
});

async function openRegister(page: Page, path: string, heading: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

test("adds a die, edits its location and condition, and retires it", async ({ page }) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await openRegister(page, "/tooling/dies", "Dies");

  await page.getByRole("button", { name: "New die" }).click();
  const create = page.getByRole("dialog", { name: "New die" });
  await create.getByLabel("Die number").fill(number);
  await create.getByLabel("Die type").click();
  await page.getByRole("option", { name: "Flatbed" }).click();
  await create.getByLabel("Description").fill("ZZ e2e RSC die");
  await create.getByLabel("Finished size width (in)").fill("60 1/2");
  await create.getByLabel("Finished size length (in)").fill("40");
  await create.getByLabel("Number up").fill("2");
  await create.getByLabel("Location").fill("ZZ Shelf 3 B");
  await create.getByRole("button", { name: "Add die" }).click();
  await expect(create).toBeHidden();

  await page.getByLabel("Search").fill(number);
  const row = page.getByRole("row").filter({ hasText: number });
  await expect(row).toContainText("ZZ e2e RSC die");
  await expect(row).toContainText("Flatbed");
  await expect(row).toContainText("60.5″ × 40″");
  await expect(row).toContainText("ZZ Shelf 3 B");
  await expect(row).toContainText("Good");

  await row.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: `Edit ${number}` });
  await expect(edit.getByLabel("Die number")).toHaveValue(number);
  await edit.getByLabel("Location").fill("ZZ Shelf 9 A");
  await edit.getByLabel("Condition", { exact: true }).click();
  await page.getByRole("option", { name: "Worn" }).click();
  await edit.getByLabel("Condition note").fill("ZZ nicks on the rule");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("ZZ Shelf 9 A");
  await expect(row).toContainText("Worn");
  await expect(row).toContainText("ZZ nicks on the rule");

  await row.getByRole("button", { name: "Retire" }).click();
  const retire = page.getByRole("dialog", { name: `Retire ${number}` });
  await retire.getByLabel("Reason").fill("ZZ rule broken, scrapped");
  await retire.getByRole("button", { name: "Retire die" }).click();
  await expect(retire).toBeHidden();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No dies match.")).toBeVisible();

  await page.getByLabel("Include retired").click();
  await expect(row).toContainText("Retired");
  await expect(row).toContainText("ZZ rule broken, scrapped");
  await expect(row.getByRole("button", { name: "Retire" })).toHaveCount(0);
});

test("adds a printing plate with its colours and refuses a number in use", async ({ page }) => {
  const number = testCode(10);
  added.push(number);
  await openRegister(page, "/tooling/plates", "Printing plates");

  await page.getByRole("button", { name: "New printing plate" }).click();
  const create = page.getByRole("dialog", { name: "New printing plate" });
  await create.getByLabel("Plate number").fill(number);
  await create.getByLabel("Colours").fill("Black, ZZ Red");
  await create.getByLabel("Location").fill("ZZ Plate rack 2");
  await create.getByRole("button", { name: "Add printing plate" }).click();
  await expect(create).toBeHidden();

  await page.getByLabel("Search").fill(number);
  const row = page.getByRole("row").filter({ hasText: number });
  await expect(row).toContainText("Black, ZZ Red");
  await expect(row).toContainText("ZZ Plate rack 2");

  await page.getByRole("button", { name: "New printing plate" }).click();
  const again = page.getByRole("dialog", { name: "New printing plate" });
  await again.getByLabel("Plate number").fill(number.toLowerCase());
  await again.getByRole("button", { name: "Add printing plate" }).click();
  await expect(again.getByRole("alert")).toContainText(
    `Printing plate ${number.toLowerCase()} already exists`,
  );
});

test("a click anywhere on a plate's row, or Enter on it, opens it for editing", async ({
  page,
  request,
}) => {
  const number = testCode(10);
  added.push(number);
  await rpc(request, "createTooling", { kind: "plate", number, location: "ZZ Plate rack 4" });
  await openRegister(page, "/tooling/plates", "Printing plates");
  await page.getByLabel("Search").fill(number);
  // The search lands a moment after the typing, and the list it loads takes the focus away.
  await expect(page).toHaveURL(new RegExp(`q=${number}`));
  const row = page.getByRole("row").filter({ hasText: number });
  const edit = page.getByRole("dialog", { name: `Edit ${number}` });

  // Not only the Edit button at the far end: the location cell, mid-row.
  await row.getByRole("cell", { name: "ZZ Plate rack 4" }).click();
  await expect(edit.getByLabel("Plate number")).toHaveValue(number);
  await edit.getByLabel("Location").fill("ZZ Plate rack 5");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("ZZ Plate rack 5");

  await row.focus();
  await page.keyboard.press("Enter");
  await expect(edit).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();

  // A button in the row still does only its own thing.
  await row.getByRole("button", { name: "Retire" }).click();
  await expect(page.getByRole("dialog", { name: `Retire ${number}` })).toBeVisible();
  await expect(edit).toHaveCount(0);
});

test("shows the items using a die with their customer, and when a job last ran with it", async ({
  page,
  request,
}) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await rpc(request, "createTooling", { kind: "die", number, location: "ZZ Shelf 1 A" });
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Tooling ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ tooling carton",
    dieRef: number,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });

  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(number);
  const row = page.getByRole("row").filter({ hasText: number });
  await expect(row.getByRole("link", { name: String(spec.specNo) })).toBeVisible();
  await expect(row).toContainText(`ZZ Tooling ${code}`);
  // Once the search has landed: the headings and the die.
  await expect(page.getByRole("row")).toHaveCount(2);
  const headings = await page.getByRole("columnheader").allTextContents();
  await expect(row.getByRole("cell").nth(headings.indexOf("Last used"))).toHaveText("—");

  // A job of the item books production: the die was used today.
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", {
    code: machineCode,
    description: "ZZ tooling press",
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    labourRate: 80,
  });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  await rpc(request, "bookProduction", {
    operationId: operation.id,
    operatorCode,
    goodQty: 100,
    runHours: 0.1,
  });

  const today = shownDate(businessToday());
  await page.reload();
  await page.getByLabel("Search").fill(number);
  await expect(row).toContainText(today);
  await expect(page.getByRole("row")).toHaveCount(2);
  const after = await page.getByRole("columnheader").allTextContents();
  await expect(row.getByRole("cell").nth(after.indexOf("Jobs run"))).toHaveText("1");
});

test("says which dies items name that the list doesn't have", async ({ page, request }) => {
  const number = `${testCode(8)}-9`;
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Tooling ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ carton with no die",
    dieRef: number,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await openRegister(page, "/tooling/dies", "Dies");
  const note = page.getByRole("note", { name: "Missing from the list" });
  await note.getByText(/not on this list/).click();
  const missing = note.getByRole("listitem").filter({ hasText: number });
  await expect(missing.getByRole("link", { name: String(spec.specNo) })).toBeVisible();
});

test("finds a die by size, and leaves a new one off the not-used list", async ({
  page,
  request,
}) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await rpc(request, "createTooling", {
    kind: "die",
    number,
    width16ths: 60.5 * 16,
    length16ths: 40 * 16,
  });
  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(number);
  const row = page.getByRole("row").filter({ hasText: number });
  await expect(row).toBeVisible();

  const size = page.getByLabel("Size (in)");
  await size.fill("40 x 60 1/2");
  await expect(page.getByText("Dies of this size, or used by items")).toBeVisible();
  await expect(row).toBeVisible();
  await size.fill("30 x 30");
  await expect(page.getByText("No dies match.")).toBeVisible();
  await size.fill("30");
  await expect(page.getByText("Type the size as 12 x 8")).toBeVisible();
  await size.fill("");
  await expect(row).toBeVisible();

  // Added today, so not on the disposal list: what no job has run with for as long as we keep them.
  const { keepMonths } = await rpc<{ keepMonths: number }>(request, "getToolingSettings", null);
  await page.getByRole("button", { name: "Disposal list" }).click();
  await expect(page).toHaveURL(new RegExp(`unused=${keepMonths}\\b`));
  await expect(page.getByText(/^No job has run with these in /)).toBeVisible();
  await expect(page.getByText("No dies match.")).toBeVisible();
});

test("shows how long dies and plates are kept on Setup, and refuses a time out of range", async ({
  page,
  request,
}) => {
  const { keepMonths } = await rpc<{ keepMonths: number }>(request, "getToolingSettings", null);
  await page.goto("/setup/die-types");
  const form = page.getByRole("form", { name: "Keeping dies and plates" });
  const months = form.getByLabel("Keep after last run (months)");
  const save = form.getByRole("button", { name: "Save keep time" });
  await expect(months).toHaveValue(String(keepMonths));
  await expect(save).toBeDisabled();
  await months.fill("0");
  await save.click();
  await expect(page.getByText("Enter whole months from 1 to 120")).toBeVisible();
});
