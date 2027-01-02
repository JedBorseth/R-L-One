import type { Locator, Page } from "@playwright/test";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { sundryPo } from "./office-helpers.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, press, rowWith } from "./screen.ts";
import { createShipment, readyToShip } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/** "1/5" and, with `year`, "1/5/27": as staff write a date. */
const short = (iso: string, year = false) => {
  const [y = "", m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}${year ? `/${y.slice(2)}` : ""}`;
};

async function typeKeys(page: Page, box: Locator, text: string) {
  await box.click();
  for (const key of text) await page.keyboard.press(key);
}

/** Types a date as staff do, and goes on to the next box. */
async function typeDate(page: Page, box: Locator, text: string) {
  await typeKeys(page, box, text);
  await page.keyboard.press("Tab");
}

/** Create BOL for a job ready to ship, and its ship date. */
async function shipDate(page: Page, rpc: Rpc) {
  const { code, ref } = await readyToShip(rpc);
  const dialog = await createShipment(page, code, ref);
  return { dialog, shipped: dialog.getByLabel("Ship date") };
}

test("an order's date typed short is the date meant, and the year shows", async ({ page, rpc }) => {
  const { code } = await newCustomer(rpc);
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toBeVisible();
  const required = page.getByLabel("Required by");
  // 15 January is where the browser's box went wrong; its year is the one nearest to today.
  await typeDate(page, required, "1/15/27");
  await expect(required).toHaveValue("01/15/27");
  for (const day of [businessDaysFromToday(9), businessDaysFromToday(40)]) {
    await typeDate(page, required, short(day));
    await expect(required).toHaveValue(shownDate(day));
  }
  // Into an empty box too.
  await required.fill("");
  await typeDate(page, required, short(businessDaysFromToday(9)));
  await expect(required).toHaveValue(shownDate(businessDaysFromToday(9)));
});

test("a PO line's due date left half typed stops the save, and a past one is asked about", async ({
  page,
  rpc,
}) => {
  const { poNo } = await sundryPo(rpc, "ZZ Dates");
  await page.goto(`/purchasing/${poNo}`);
  const dialog = await openDialog(page, "Add line", "Add line", { timeout: 30_000 });
  await fillIn(dialog, { Description: "ZZ gloves", Quantity: "10" });
  const due = dialog.getByLabel("Due", { exact: true });
  await typeKeys(page, due, "1/");
  await press(dialog, "Add line");
  await expect(page.getByText(/Finish the date/).first()).toBeVisible();
  await expect(due).toBeFocused();
  await expect(dialog).toBeVisible();

  const past = businessDaysFromToday(-2);
  await due.fill("");
  await typeKeys(page, due, short(past));
  await press(dialog, "Add line");
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText(`The due date ${shownDate(past)} has already passed.`);
  await press(question, "Yes, save it");
  await expect(dialog).toBeHidden();
  await expect(rowWith(page, "ZZ gloves")).toContainText(shownDate(past));
});

test("a BOL's ship date typed short is right, and one in the wrong year is asked about", async ({
  page,
  rpc,
}) => {
  const { dialog, shipped } = await shipDate(page, rpc);

  const yesterday = businessDaysFromToday(-1);
  await typeDate(page, shipped, short(yesterday));
  await expect(shipped).toHaveValue(shownDate(yesterday));

  // The same day with next year typed.
  const nextYear = `${Number(yesterday.slice(0, 4)) + 1}-${yesterday.slice(5)}`;
  await typeKeys(page, shipped, short(nextYear, true));
  await dialog.getByRole("checkbox", { name: `Use ${shownDate(nextYear)} anyway` }).check();
  await press(dialog, "Ship and invoice");
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText(`The ship date, ${shownDate(nextYear)}, is`);
  await closeWith(question, "Go back and change it");
  await expect(shipped).toHaveValue(shownDate(nextYear));
  await expect(dialog.getByText("Not saved.")).toHaveCount(0);
});

test("Save as draft waits for a ship date left half typed", async ({ page, rpc }) => {
  const { dialog, shipped } = await shipDate(page, rpc);
  const saveDraft = dialog.getByRole("button", { name: "Save as draft" });
  const message = page.getByText("Check Ship date first", { exact: true });

  // Entered before it is clicked, as a dialog does on opening, and clicked on its digits: typing
  // still replaces the date.
  const day = businessDaysFromToday(3);
  await shipped.focus();
  await shipped.click({ position: { x: 14, y: 10 } });
  for (const key of short(day, true)) await page.keyboard.press(key);
  await expect(shipped).toHaveValue(short(day, true));
  await expect(shipped).toHaveValue(shownDate(day));

  const [month, rest] = short(day, true).split(/(?<=^\d+\/)/);
  await typeKeys(page, shipped, month!);
  await saveDraft.click();
  await expect(message).toBeVisible();
  await expect(shipped).toBeFocused();
  await expect(dialog).toBeVisible();

  // Finished, the message goes without waiting its time, and the draft saves.
  await page.keyboard.press("End");
  for (const key of rest!) await page.keyboard.press(key);
  await expect(message).toBeHidden({ timeout: 2_000 });
  await saveDraft.click();
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+$/);
});

test("a report's dates typed short are the nearest ones", async ({ page }) => {
  await page.goto("/reports/oee");
  const from = page.getByLabel("From", { exact: true });
  await expect(from).toBeVisible();
  await page.waitForLoadState("networkidle");
  const day = businessDaysFromToday(-40);
  await typeKeys(page, from, short(day));
  // Enter takes it as leaving the box does.
  await page.keyboard.press("Enter");
  await expect(from).toHaveValue(shownDate(day));
  await expect(page).toHaveURL(new RegExp(day));
  expect(day < businessToday()).toBe(true);
});
