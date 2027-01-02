import { expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * Dates typed the short way, a key at a time as staff do: `fill` puts the whole text in at once,
 * and the browser's own date box went wrong only on keys ("1/15/27" became November 5). Every
 * record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE });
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

test("an order's date typed short is the date meant, and the year shows", async ({ page }) => {
  const { code } = await newCustomer(page.request);
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toBeVisible({ timeout: 30_000 });
  const required = page.getByLabel("Required by");
  // 15 January is where the browser's box went wrong; its year is the one nearest to today.
  await typeKeys(page, required, "1/15/27");
  await page.keyboard.press("Tab");
  await expect(required).toHaveValue("01/15/27");
  for (const day of [businessDaysFromToday(9), businessDaysFromToday(40)]) {
    await typeKeys(page, required, short(day));
    await page.keyboard.press("Tab");
    await expect(required).toHaveValue(shownDate(day));
  }
  // Into an empty box too.
  await required.fill("");
  await typeKeys(page, required, short(businessDaysFromToday(9)));
  await page.keyboard.press("Tab");
  await expect(required).toHaveValue(shownDate(businessDaysFromToday(9)));
});

test("a PO line's due date left half typed stops the save, and a past one is asked about", async ({
  page,
}) => {
  const code = testCode("S");
  await rpc(page.request, "createSupplier", { code, name: `ZZ Dates ${code}` });
  const po = await rpc<{ poNo: number }>(page.request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: code,
  });
  await page.goto(`/purchasing/${po.poNo}`);
  await page.getByRole("button", { name: "Add line" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByLabel("Description").fill("ZZ gloves");
  await dialog.getByLabel("Quantity").fill("10");
  const due = dialog.getByLabel("Due", { exact: true });
  await typeKeys(page, due, "1/");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(page.getByText(/Finish the date/).first()).toBeVisible();
  await expect(due).toBeFocused();
  await expect(dialog).toBeVisible();

  const past = businessDaysFromToday(-2);
  await due.fill("");
  await typeKeys(page, due, short(past));
  await dialog.getByRole("button", { name: "Add line" }).click();
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText(`The due date ${shownDate(past)} has already passed.`);
  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ gloves" })).toContainText(
    shownDate(past),
  );
});

test("a BOL's ship date typed short is right, and one in the wrong year is asked about", async ({
  page,
}) => {
  const job = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ orderNo: number; lineNo: number }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: job.code, includeWithoutStock: true },
  );
  const ref = `${line!.orderNo}/${line!.lineNo}`;
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(job.code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  const shipped = dialog.getByLabel("Ship date");

  const yesterday = businessDaysFromToday(-1);
  await typeKeys(page, shipped, short(yesterday));
  await page.keyboard.press("Tab");
  await expect(shipped).toHaveValue(shownDate(yesterday));

  // The same day with next year typed.
  const nextYear = `${Number(yesterday.slice(0, 4)) + 1}-${yesterday.slice(5)}`;
  await typeKeys(page, shipped, short(nextYear, true));
  await dialog.getByRole("checkbox", { name: `Use ${shownDate(nextYear)} anyway` }).check();
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText(`The ship date, ${shownDate(nextYear)}, is`);
  await question.getByRole("button", { name: "Go back and change it" }).click();
  await expect(question).toBeHidden();
  await expect(shipped).toHaveValue(shownDate(nextYear));
  await expect(dialog.getByText("Not saved.")).toHaveCount(0);
});

test("Save as draft waits for a ship date left half typed", async ({ page }) => {
  const job = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ orderNo: number; lineNo: number }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: job.code, includeWithoutStock: true },
  );
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(job.code);
  await page
    .getByRole("checkbox", { name: `Select line ${line!.orderNo}/${line!.lineNo}` })
    .check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  const shipped = dialog.getByLabel("Ship date");
  const saveDraft = dialog.getByRole("button", { name: "Save as draft" });
  const message = page.getByText("Check Ship date first", { exact: true });

  // Entered before it is clicked, as a dialog does on opening, and clicked on its digits: typing
  // still replaces the date.
  const day = businessDaysFromToday(3);
  await shipped.focus();
  await shipped.click({ position: { x: 14, y: 10 } });
  for (const key of short(day, true)) await page.keyboard.press(key);
  await expect(shipped).toHaveValue(short(day, true));
  await page.keyboard.press("Tab");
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
  await expect(page).toHaveURL(/\/despatches\/drafts\/\d+$/, { timeout: 30_000 });
});

test("a report's dates typed short are the nearest ones", async ({ page }) => {
  await page.goto("/reports/oee");
  const from = page.getByLabel("From", { exact: true });
  await expect(from).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  const day = businessDaysFromToday(-40);
  await typeKeys(page, from, short(day));
  // Enter takes it as leaving the box does.
  await page.keyboard.press("Enter");
  await expect(from).toHaveValue(shownDate(day));
  await expect(page).toHaveURL(new RegExp(day));
  expect(day < businessToday()).toBe(true);
});
