import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });
// The lists load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * The despatch screen ships real stock and raises invoices, so these tests never submit a
 * despatch: they check the screen and that creating one asks for confirmation first.
 */
async function openDespatch(page: Page) {
  await page.goto("/despatch");
  await expect(page.getByRole("heading", { name: "Shipping", level: 1 })).toBeVisible();
  // The first load in a cold dev server compiles the page, so allow it some time.
  await expect(page.getByPlaceholder("Search lines…")).toBeVisible({ timeout: 30_000 });
}

test("shows lines ready to ship, and goes to past BOLs", async ({ page }) => {
  await openDespatch(page);
  for (const label of ["Lines ready", "Value ready", "Shipped this week"]) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: /Ready to ship/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.getByRole("link", { name: "Past BOLs" }).click();
  await expect(page.getByRole("heading", { name: "BOLs", level: 1 })).toBeVisible();
  const row = page.getByRole("row").nth(1);
  const empty = page.getByText("No BOLs match.");
  await expect(row.or(empty)).toBeVisible();
  if (await empty.isVisible()) return;
  const despatchNo = ((await row.getByRole("cell").first().textContent()) ?? "").trim();

  // Found by its number.
  await page.getByLabel("Search", { exact: true }).fill(despatchNo);
  await expect(page).toHaveURL(new RegExp(`q=.*${despatchNo}`));
  await page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: despatchNo, exact: true }) })
    .getByRole("link", { name: despatchNo, exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${despatchNo}$`));
});

test("asks before creating a shipment, since it also invoices", async ({ page }) => {
  await openDespatch(page);
  const boxes = page.getByRole("checkbox", { name: /Select line/ });
  const empty = page.getByText("Nothing ready to ship");
  await expect(boxes.first().or(empty)).toBeVisible();
  test.skip(await empty.isVisible(), "No lines are ready to ship in this database");

  await boxes.first().check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByText("This also raises the invoice")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Ship and invoice" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByRole("button", { name: "Create shipment…" })).toBeHidden();
});
