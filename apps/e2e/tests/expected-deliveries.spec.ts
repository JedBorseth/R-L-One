import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 180_000 });

/**
 * Purchasing → Expected deliveries (Trello card gzqTGmMy): the office changes ETAs one line at a
 * time or several together, with a note kept in the history; the due date stays as it was; the
 * forklift drivers (Shop floor) see the list but cannot change it. ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

test("changes ETAs one at a time and together, and keeps who changed them", async ({
  page,
  request,
  browser,
}) => {
  const supplierCode = testCode(10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const due = businessDaysFromToday(3);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [1, 2].map((n) => ({
      description: `ZZ ink ${n}`,
      quantity: 10 * n,
      unitCode: "EAC",
      price: 1,
      dueOn: due,
    })),
  });
  const url = `/expected-deliveries?kinds=other&supplier=${supplierCode}`;

  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Expected deliveries" })).toBeVisible({
    timeout: 30_000,
  });
  const first = page.getByRole("row").filter({ hasText: "ZZ ink 1" });
  await expect(first).toBeVisible({ timeout: 30_000 });
  await expect(first).toContainText("Not confirmed");

  // One line: click its ETA, pick a day and the afternoon, with a note.
  const later = businessDaysFromToday(5);
  const dialog = page.getByRole("dialog", { name: `Change ETA: PO ${po.poNo}/1` });
  await expect(async () => {
    await page.getByRole("button", { name: new RegExp(`^Change ETA of PO ${po.poNo}/1`) }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Expected on").fill(later);
  await dialog.getByRole("radio", { name: "PM" }).click();
  await dialog.getByLabel("Supplier confirmed this ETA").check();
  await dialog.getByLabel("Note").fill("ZZ supplier called");
  await dialog.getByRole("button", { name: "Save ETA" }).click();
  await expect(dialog).toBeHidden();
  await expect(first).toContainText(`${shownDate(later)} PM`, { timeout: 30_000 });
  await expect(first).toContainText("Confirmed");

  // Both lines together.
  const together = businessDaysFromToday(6);
  await page.getByRole("checkbox", { name: `Select PO ${po.poNo}/1` }).check();
  await page.getByRole("checkbox", { name: `Select PO ${po.poNo}/2` }).check();
  await page.getByRole("button", { name: "Move selected (2)" }).click();
  const move = page.getByRole("dialog", { name: "Move 2 lines" });
  await move.getByLabel("Expected on").fill(together);
  await move.getByLabel("Note").fill("ZZ truck rebooked");
  await move.getByRole("button", { name: "Save ETA" }).click();
  await expect(move).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ ink 2" })).toContainText(
    shownDate(together),
    { timeout: 30_000 },
  );

  // The history keeps each change, with its note.
  await page.getByRole("button", { name: `More for PO ${po.poNo}/1` }).click();
  await page.getByRole("menuitem", { name: /ETA history/ }).click();
  const history = page.getByRole("dialog", { name: `ETA history: PO ${po.poNo}/1` });
  // The PO's due date is kept as it was.
  await expect(history).toContainText(`Due ${shownDate(due)}`);
  await expect(history).toContainText("ZZ supplier called");
  await expect(history).toContainText("ZZ truck rebooked");
  await page.keyboard.press("Escape");

  // The calendar shows the supplier's delivery on its day.
  await page.goto(`${url}&view=month`);
  await expect(page.locator(`[data-day="${together}"]`)).toContainText(supplierCode, {
    timeout: 30_000,
  });

  // The shop floor sees it but can't change it.
  const floor = await pageAs(browser, ["shopfloor"]);
  try {
    await floor.goto(url);
    const row = floor.getByRole("row").filter({ hasText: "ZZ ink 1" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.getByRole("button", { name: /^Change ETA/ })).toHaveCount(0);
    await expect(floor.getByRole("button", { name: /Move selected/ })).toHaveCount(0);

    // The forklift view: today and tomorrow, full screen.
    await floor.goto("/expected-deliveries/forklift");
    await expect(floor.getByRole("heading", { name: "Deliveries coming in" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(floor.getByRole("region", { name: /^Today/ })).toBeVisible();
  } finally {
    await floor.context().close();
  }
});
