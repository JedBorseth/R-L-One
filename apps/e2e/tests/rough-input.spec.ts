import type { Locator, Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { issue, manualInvoice } from "./invoice-helpers.ts";
import { boughtPart, supplierNamed } from "./office-helpers.ts";
import { newQuote, openQuote, priceOf, pricePanel, testCode } from "./quotes-helpers.ts";
import { addStock, approvedItem, closeWith, customerNamed, taxedCustomer } from "./records.ts";
import { openDialog, press, rowWith } from "./screen.ts";

test.setTimeout(90_000);

const alertSaying = (scope: Page | Locator, text: string) =>
  scope.getByRole("alert").filter({ hasText: text });

test("adjusting stock asks about a quantity the stock doesn't explain", async ({ page, rpc }) => {
  const part = await boughtPart(rpc);
  const onHand = async () => (await rpc.getPart({ id: part.id })).physical;
  const pallet = await addStock(rpc, part.id, 10);

  await page.goto(`/stock/${part.id}`);
  const form = await openDialog(page, "Adjust stock", "Adjust pallet stock", { timeout: 30_000 });
  await form.getByLabel(`New quantity for pallet ${pallet.id}`).fill("3000");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ slipped");
  await form.getByLabel("Confirm shared stock adjustment").check();
  const save = form.getByRole("button", { name: "Save adjustment" });
  await save.click();
  const question = alertSaying(form, "Is that right?");
  await expect(question).toContainText("the 10 in stock");
  // Pressing Save again is no answer.
  await save.click();
  await expect(question).toBeVisible();
  expect(await onHand()).toBe(10);

  await press(question, "Yes, save it");
  await expect(form).toBeHidden();
  expect(await onHand()).toBe(3000);
  await rpc.adjustStock({
    confirmSharedStock: true,
    partId: part.id,
    palletId: pallet.id,
    quantityDelta: -3000,
    reasonText: "ZZ put back",
  });
});

test("an order asks once about a quantity its item never had", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Slipped");
  const specNo = await approvedItem(rpc, code, "ZZ slipped carton", {
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });

  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  const quantity = line.getByLabel("Quantity", { exact: true });
  await quantity.fill("99999999999", { timeout: 30_000 });
  await quantity.blur();
  // The reason floats under the box, outside the line.
  await expect(alertSaying(page, "too big. The most is 10,000,000.")).toBeVisible();
  await quantity.fill("40000");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(15));
  const enter = page.getByRole("button", { name: "Enter order" });
  await enter.click();
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText("40,000 is 40 times the most ever ordered");

  // Going back saves nothing and keeps the form.
  await closeWith(question, "Go back and change it");
  await expect(quantity).toHaveValue("40000");
  const orders = () => rpc.pageSalesOrders({ customerCode: code });
  expect((await orders()).rows).toHaveLength(0);
  // They know why it wasn't saved: nothing says that it failed.
  await expect(page.getByText("Not saved.")).toHaveCount(0);

  await enter.click();
  await press(question, "Yes, save it");
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
  expect((await orders()).rows).toHaveLength(1);
});

test("a quote says what its boxes take, and asks about a price nobody works out", async ({
  page,
  rpc,
}) => {
  const customerCode = await customerNamed(rpc, "ZZ Slipped");
  await openQuote(page, await newQuote(rpc, { quoteType: "partition", customerCode }));
  const quantity = pricePanel(page).getByRole("textbox", { name: "Quantity 1", exact: true });
  const was = await quantity.inputValue();
  await quantity.fill("99999999999");
  await quantity.press("Tab");
  await expect(alertSaying(page, "too big. The most is 10,000,000.")).toBeVisible();
  await quantity.fill(was);

  const price = priceOf(page, "1,000");
  await price.fill("90000");
  await price.press("Tab");
  await press(page, /^Save\b/);
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText("$90,000.00 each for 1,000");
  await press(question, "Go back and change it");
  await expect(price).toHaveValue(/90,?000/);
});

/** Types a city in an open form whose record somebody else then gives another, and chooses. */
async function choosesACity(
  page: Page,
  save: string,
  theirs: () => Promise<unknown>,
  cityNow: () => Promise<string>,
) {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("City", { exact: true }).first().fill("ZZ Mine");
  await theirs();
  const notice = alertSaying(dialog, "Someone else saved this");
  await expect(notice).toContainText("City: theirs is ZZ Theirs");
  await press(dialog, save, { exact: true });
  await expect(page.getByText(/Someone else changed the city/)).toBeVisible();
  expect(await cityNow()).toBe("ZZ Theirs");
  await press(notice, "Keep what I typed");
  await press(dialog, save, { exact: true });
  await expect(dialog).toBeHidden();
  expect(await cityNow()).toBe("ZZ Mine");
}

test("a customer or supplier changed in another tab is not saved over", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Two tabs");
  await page.goto(`/customers/${code}`);
  await press(page, "Edit", { exact: true, timeout: 30_000 });
  await choosesACity(
    page,
    "Save",
    () => rpc.updateCustomer({ code, city: "ZZ Theirs" }),
    async () => (await rpc.getCustomer({ code })).city,
  );

  const supplier = await supplierNamed(rpc, "ZZ Mill");
  await page.goto(`/suppliers/${supplier}`);
  await press(page, "Edit", { exact: true, timeout: 30_000 });
  await choosesACity(
    page,
    "Save changes",
    () => rpc.updateSupplier({ code: supplier, city: "ZZ Theirs" }),
    async () => (await rpc.getSupplier({ code: supplier })).city,
  );
});

test("a board grade changed in another tab shows both values", async ({ page, rpc }) => {
  const grade = `ZZ ${testCode()}`;
  const { id } = await rpc.createMaterial({ grade, description: "ZZ board", lbsPerMsf: 100 });
  await page.goto(`/setup/materials?q=${encodeURIComponent(grade)}`);
  const dialog = await openDialog(rowWith(page, grade), "Edit", `Edit ${grade}`, {
    timeout: 30_000,
  });
  const weight = dialog.getByLabel("Weight (lbs per 1000 ft²)");
  await weight.fill("120");
  await rpc.updateMaterial({ id, lbsPerMsf: 140 });
  const notice = alertSaying(dialog, "Someone else saved this");
  await expect(notice).toContainText("Weight: theirs is 140");
  await press(notice, "Keep what I typed");
  await closeWith(dialog, "Save grade");
  const now = await rpc.listMaterials({ search: grade });
  expect(now.find((m) => m.id === id)?.lbsPerMsf).toBe(120);
});

test("a box says what isn't a number, and a refusal goes once the form is edited", async ({
  page,
  rpc,
}) => {
  const taken = `ZZ ${testCode()}`;
  await rpc.createMaterial({ grade: taken, description: "ZZ board", lbsPerMsf: 100 });
  await page.goto("/setup/materials");
  const dialog = await openDialog(page, "New board grade", "New board grade", { timeout: 30_000 });
  const grade = dialog.getByLabel("Grade", { exact: true });
  const weight = dialog.getByLabel("Weight (lbs per 1000 ft²)");
  await weight.fill("abc");
  await weight.blur();
  await expect(dialog.getByText('"abc" isn\'t a number.')).toBeVisible();
  await expect(dialog.getByText("can't be negative")).toHaveCount(0);
  await weight.fill("120");
  await expect(dialog.getByText("isn't a number")).toHaveCount(0);

  await grade.fill(taken);
  const add = dialog.getByRole("button", { name: "Add grade" });
  await add.click();
  const refusal = alertSaying(dialog, "already exists");
  await expect(refusal).toBeVisible();
  // It was about what was there before: another box is enough for it to go.
  await weight.fill("125");
  await expect(refusal).toHaveCount(0);
  // Refused again in the same words, it is said again.
  await add.click();
  await expect(refusal).toBeVisible();
  await grade.fill(`${taken}X`);
  await expect(refusal).toHaveCount(0);
  await add.click();
  await expect(dialog).toBeHidden();
});

test("an invoice issued in another tab leaves what was typed where it can be copied", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Two tabs");
  const { invoiceNo } = await manualInvoice(rpc, code);
  await page.goto(`/invoices/${invoiceNo}`);
  const edit = await openDialog(page, "Edit", `Edit invoice ${invoiceNo}`, {
    exact: true,
    timeout: 30_000,
  });
  await edit.getByLabel("Customer PO").fill("ZZ-PO-TYPED");

  await issue(rpc, invoiceNo);
  await expect(edit.getByTestId("moved-on")).toContainText(
    `Invoice ${invoiceNo} was issued while you had it open`,
  );
  await expect(edit.getByLabel("Customer PO")).toHaveValue("ZZ-PO-TYPED");
});
