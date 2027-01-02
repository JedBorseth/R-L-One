import type { Page } from "@playwright/test";
import { businessToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import {
  addCode,
  CARTON,
  closeWith,
  customerNamed,
  orderItem,
  priceAndApprove,
} from "./records.ts";
import { fillIn, openDialog, openPage, press, rowWith, says, shows } from "./screen.ts";

/**
 * The tooling register (OrderlineBOX Forme List and Stereo List): adding, editing and retiring
 * dies and printing plates. Made-up ZZ numbers only; each test retires what it added.
 */

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ viewport: { width: 2400, height: 900 } });

const added: Array<string> = [];

test.afterEach(async ({ rpc }) => {
  while (added.length > 0) {
    const number = added.pop();
    const tools = await rpc.listTooling({ search: number });
    for (const tool of tools.filter((t) => t.number === number)) {
      await rpc.retireTooling({ id: tool.id });
    }
  }
});

async function openRegister(page: Page, path: string, heading: string) {
  await openPage(page, path, heading);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("adds a die, edits its location and condition, and retires it", async ({ page }) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await openRegister(page, "/tooling/dies", "Dies");

  const create = await openDialog(page, "New die", "New die");
  await create.getByLabel("Die number").fill(number);
  await create.getByLabel("Die type").click();
  await page.getByRole("option", { name: "Flatbed" }).click();
  await fillIn(create, {
    Description: "ZZ e2e RSC die",
    "Finished size width (in)": "60 1/2",
    "Finished size length (in)": "40",
    "Number up": "2",
    Location: "ZZ Shelf 3 B",
  });
  await closeWith(create, "Add die");

  await page.getByLabel("Search").fill(number);
  const row = rowWith(page, number);
  await says(row, "ZZ e2e RSC die", "Flatbed", "60.5″ × 40″", "ZZ Shelf 3 B", "Good");

  const edit = await openDialog(row, "Edit", `Edit ${number}`);
  await expect(edit.getByLabel("Die number")).toHaveValue(number);
  await edit.getByLabel("Location").fill("ZZ Shelf 9 A");
  await edit.getByLabel("Condition", { exact: true }).click();
  await page.getByRole("option", { name: "Worn" }).click();
  await edit.getByLabel("Condition note").fill("ZZ nicks on the rule");
  await closeWith(edit, "Save");
  await says(row, "ZZ Shelf 9 A", "Worn", "ZZ nicks on the rule");

  const retire = await openDialog(row, "Retire", `Retire ${number}`);
  await retire.getByLabel("Reason").fill("ZZ rule broken, scrapped");
  await closeWith(retire, "Retire die");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No dies match.")).toBeVisible();

  await page.getByLabel("Include retired").click();
  await says(row, "Retired", "ZZ rule broken, scrapped");
  await expect(row.getByRole("button", { name: "Retire" })).toHaveCount(0);
});

test("adds a printing plate with its colours and refuses a number in use", async ({ page }) => {
  const number = testCode(10);
  added.push(number);
  await openRegister(page, "/tooling/plates", "Printing plates");

  const create = await openDialog(page, "New printing plate", "New printing plate");
  await fillIn(create, {
    "Plate number": number,
    Colours: "Black, ZZ Red",
    Location: "ZZ Plate rack 2",
  });
  await closeWith(create, "Add printing plate");

  await page.getByLabel("Search").fill(number);
  const row = rowWith(page, number);
  await says(row, "Black, ZZ Red", "ZZ Plate rack 2");

  const again = await openDialog(page, "New printing plate", "New printing plate");
  await again.getByLabel("Plate number").fill(number.toLowerCase());
  await press(again, "Add printing plate");
  await says(again.getByRole("alert"), `Printing plate ${number.toLowerCase()} already exists`);
});

test("a click anywhere on a plate's row, or Enter on it, opens it for editing", async ({
  page,
  rpc,
}) => {
  const number = testCode(10);
  added.push(number);
  await rpc.createTooling({ kind: "plate", number, location: "ZZ Plate rack 4" });
  await openRegister(page, "/tooling/plates", "Printing plates");
  await page.getByLabel("Search").fill(number);
  // The search lands a moment after the typing, and the list it loads takes the focus away.
  await expect(page).toHaveURL(new RegExp(`q=${number}`));
  const row = rowWith(page, number);
  const edit = page.getByRole("dialog", { name: `Edit ${number}` });

  // Not only the Edit button at the far end: the location cell, mid-row.
  await row.getByRole("cell", { name: "ZZ Plate rack 4" }).click();
  await expect(edit.getByLabel("Plate number")).toHaveValue(number);
  await edit.getByLabel("Location").fill("ZZ Plate rack 5");
  await closeWith(edit, "Save");
  await expect(row).toContainText("ZZ Plate rack 5");

  await row.focus();
  await page.keyboard.press("Enter");
  await expect(edit).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();

  // A button in the row still does only its own thing.
  await press(row, "Retire");
  await expect(page.getByRole("dialog", { name: `Retire ${number}` })).toBeVisible();
  await expect(edit).toHaveCount(0);
});

test("shows the items using a die with their customer, and when a job last ran with it", async ({
  page,
  rpc,
}) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await rpc.createTooling({ kind: "die", number, location: "ZZ Shelf 1 A" });
  const code = await customerNamed(rpc, "ZZ Tooling");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ tooling carton",
    dieRef: number,
    ...CARTON,
  });

  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(number);
  const row = rowWith(page, number);
  await expect(row.getByRole("link", { name: String(spec.specNo) })).toBeVisible();
  await expect(row).toContainText(`ZZ Tooling ${code}`);
  // Once the search has landed: the headings and the die.
  await expect(page.getByRole("row")).toHaveCount(2);
  const headings = await page.getByRole("columnheader").allTextContents();
  await expect(row.getByRole("cell").nth(headings.indexOf("Last used"))).toHaveText("—");

  // A job of the item books production: the die was used today.
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  const { woNo } = await orderItem(rpc, spec.specNo, 1000, { price: 1.5, dueIn: 10 });
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc.createMachine({
    code: machineCode,
    description: "ZZ tooling press",
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    labourRate: 80,
  });
  const operation = await rpc.addJobOperation({ woNo, seq: 10, machineCode });
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await addCode(rpc, "operator", operatorCode, `ZZ Operator ${code}`);
  await rpc.bookProduction({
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

test("says which dies items name that the list doesn't have", async ({ page, rpc }) => {
  const number = `${testCode(8)}-9`;
  const code = await customerNamed(rpc, "ZZ Tooling");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ carton with no die",
    dieRef: number,
    ...CARTON,
  });
  await openRegister(page, "/tooling/dies", "Dies");
  const note = page.getByRole("note", { name: "Missing from the list" });
  await note.getByText(/not on this list/).click();
  const missing = note.getByRole("listitem").filter({ hasText: number });
  await expect(missing.getByRole("link", { name: String(spec.specNo) })).toBeVisible();
});

test("finds a die by size, and leaves a new one off the not-used list", async ({ page, rpc }) => {
  const number = `${testCode(8)}-0`;
  added.push(number);
  await rpc.createTooling({ kind: "die", number, width16ths: 60.5 * 16, length16ths: 40 * 16 });
  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(number);
  const row = rowWith(page, number);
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
  const { keepMonths } = await rpc.getToolingSettings();
  await press(page, "Disposal list");
  await expect(page).toHaveURL(new RegExp(`unused=${keepMonths}\\b`));
  await shows(page, /^No job has run with these in /, "No dies match.");
});

test("shows how long dies and plates are kept on Setup, and refuses a time out of range", async ({
  page,
  rpc,
}) => {
  const { keepMonths } = await rpc.getToolingSettings();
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
