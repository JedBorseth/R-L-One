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
  await expect(page.getByRole("heading", { name: "Despatch", level: 1 })).toBeVisible();
  // The first load in a cold dev server compiles the page, so allow it some time.
  await expect(page.getByPlaceholder("Search lines…")).toBeVisible({ timeout: 30_000 });
}

test("shows lines ready to ship and the despatch history", async ({ page }) => {
  await openDespatch(page);
  for (const label of ["Lines ready", "Value ready", "Despatched this week"]) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: /Ready to despatch/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.getByRole("tab", { name: /History/ }).click();
  await expect(page.getByPlaceholder("Search despatches…")).toBeVisible();
  const empty = page.getByText("No despatches yet");
  // With no despatches the empty message sits inside the table, in a row of its own.
  const firstDespatch = page
    .getByRole("tabpanel")
    .getByRole("row")
    .filter({ hasNotText: "No despatches yet" })
    .nth(1);
  await expect(firstDespatch.or(empty)).toBeVisible();

  if (await empty.isVisible()) return;
  const despatchNo = ((await firstDespatch.getByRole("cell").first().textContent()) ?? "").trim();
  await firstDespatch.click();
  const sheet = page.getByRole("dialog", { name: `Despatch ${despatchNo}` });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Lines" })).toBeVisible();
  // The full note (proof of delivery upload and all) is one click away.
  await sheet.getByRole("link", { name: "Open full page" }).click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${despatchNo}$`));
});

test("asks before creating a despatch, since it also invoices", async ({ page }) => {
  await openDespatch(page);
  const boxes = page.getByRole("checkbox", { name: /Select line/ });
  const empty = page.getByText("Nothing ready to ship");
  await expect(boxes.first().or(empty)).toBeVisible();
  test.skip(await empty.isVisible(), "No lines are ready to ship in this database");

  await boxes.first().check();
  await page.getByRole("button", { name: "Create despatch…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create despatch note" });
  await expect(dialog.getByText("This also raises the invoice")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Despatch and invoice" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByRole("button", { name: "Create despatch…" })).toBeHidden();
});
