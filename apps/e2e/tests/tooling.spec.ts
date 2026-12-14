import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The tooling register (OrderlineBOX Forme List and Stereo List): adding, editing and retiring
 * dies and printing plates. Made-up ZZ numbers only; each test retires what it added.
 */

test.use({ storageState: STAFF_STATE });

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
  await create.getByLabel("Length (in)").fill("40");
  await create.getByLabel("Width (in)").fill("60 1/2");
  await create.getByLabel("Number up").fill("2");
  await create.getByLabel("Location").fill("ZZ Shelf 3 B");
  await create.getByRole("button", { name: "Add die" }).click();
  await expect(create).toBeHidden();

  await page.getByLabel("Search").fill(number);
  const row = page.getByRole("row").filter({ hasText: number });
  await expect(row).toContainText("ZZ e2e RSC die");
  await expect(row).toContainText("Flatbed");
  await expect(row).toContainText("40″ × 60 1/2″");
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
