import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import {
  newCustomer,
  newQuote,
  newTaxCode,
  openQuote,
  priceOf,
  pricePanel,
  rpc,
  testCode,
} from "./quotes-helpers.ts";

/**
 * Careless use: a slip in a quantity is asked about, one record open in two tabs is
 * never saved over without a word, and a box stays open when its record moves on. The other tab is
 * the same user over the API. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.setTimeout(90_000);

test("adjusting stock asks about a quantity the stock doesn't explain", async ({
  page,
  request,
}) => {
  const partNo = `ZZ-R${testCode()}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ tape",
  });
  const onHand = async () =>
    (await rpc<{ physical: number }>(request, "getPart", { id: part.id })).physical;
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 10,
    reasonText: "ZZ opening stock",
  });

  await page.goto(`/stock/${part.id}`);
  await page.getByRole("button", { name: "Adjust stock" }).click({ timeout: 30_000 });
  const form = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await form.getByLabel(`New quantity for pallet ${pallet.id}`).fill("3000");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ slipped");
  await form.getByLabel("Confirm shared stock adjustment").check();
  const save = form.getByRole("button", { name: "Save adjustment" });
  await save.click();
  const question = form.getByRole("alert").filter({ hasText: "Is that right?" });
  await expect(question).toContainText("the 10 in stock");
  // Pressing Save again is no answer.
  await save.click();
  await expect(question).toBeVisible();
  expect(await onHand()).toBe(10);

  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(form).toBeHidden();
  expect(await onHand()).toBe(3000);
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    palletId: pallet.id,
    quantityDelta: -3000,
    reasonText: "ZZ put back",
  });
});

test("an order asks once about a quantity its item never had", async ({ page, request }) => {
  const { code } = await newCustomer(request);
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ slipped carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/orders/new?customer=${code}&spec=${specNo}`);
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  const quantity = line.getByLabel("Quantity", { exact: true });
  await quantity.fill("99999999999", { timeout: 30_000 });
  await quantity.blur();
  // The reason floats under the box, outside the line.
  await expect(
    page.getByRole("alert").filter({ hasText: "too big. The most is 10,000,000." }),
  ).toBeVisible();
  await quantity.fill("40000");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(15));
  const enter = page.getByRole("button", { name: "Enter order" });
  await enter.click();
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText("40,000 is 40 times the most ever ordered", {
    timeout: 15_000,
  });

  // Going back saves nothing and keeps the form.
  await question.getByRole("button", { name: "Go back and change it" }).click();
  await expect(question).toBeHidden();
  await expect(quantity).toHaveValue("40000");
  const orders = () =>
    rpc<{ rows: ReadonlyArray<unknown> }>(request, "pageSalesOrders", { customerCode: code });
  expect((await orders()).rows).toHaveLength(0);
  // They know why it wasn't saved: nothing says that it failed.
  await expect(page.getByText("Not saved.")).toHaveCount(0);

  await enter.click();
  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
  expect((await orders()).rows).toHaveLength(1);
});

test("a quote says what its boxes take, and asks about a price nobody works out", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  await openQuote(page, await newQuote(request, { quoteType: "partition", customerCode: code }));
  const quantity = pricePanel(page).getByRole("textbox", { name: "Quantity 1", exact: true });
  const was = await quantity.inputValue();
  await quantity.fill("99999999999");
  await quantity.press("Tab");
  await expect(
    page.getByRole("alert").filter({ hasText: "too big. The most is 10,000,000." }),
  ).toBeVisible();
  await quantity.fill(was);

  const price = priceOf(page, "1,000");
  await price.fill("90000");
  await price.press("Tab");
  await page.getByRole("button", { name: /^Save\b/ }).click();
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  await expect(question).toContainText("$90,000.00 each for 1,000");
  await question.getByRole("button", { name: "Go back and change it" }).click();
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
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(notice).toContainText("City: theirs is ZZ Theirs", { timeout: 30_000 });
  await dialog.getByRole("button", { name: save, exact: true }).click();
  await expect(page.getByText(/Someone else changed the city/)).toBeVisible();
  expect(await cityNow()).toBe("ZZ Theirs");
  await notice.getByRole("button", { name: "Keep what I typed" }).click();
  await dialog.getByRole("button", { name: save, exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await cityNow()).toBe("ZZ Mine");
}

test("a customer or supplier changed in another tab is not saved over", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  await page.goto(`/customers/${code}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  await choosesACity(
    page,
    "Save",
    () => rpc(request, "updateCustomer", { code, city: "ZZ Theirs" }),
    async () => (await rpc<{ city: string }>(request, "getCustomer", { code })).city,
  );

  const supplier = testCode();
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Mill ${supplier}` });
  await page.goto(`/suppliers/${supplier}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  await choosesACity(
    page,
    "Save changes",
    () => rpc(request, "updateSupplier", { code: supplier, city: "ZZ Theirs" }),
    async () => (await rpc<{ city: string }>(request, "getSupplier", { code: supplier })).city,
  );
});

test("a board grade changed in another tab shows both values", async ({ page, request }) => {
  const grade = `ZZ ${testCode()}`;
  const { id } = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ board",
    lbsPerMsf: 100,
  });
  await page.goto(`/setup/materials?q=${encodeURIComponent(grade)}`);
  await page
    .getByRole("row")
    .filter({ hasText: grade })
    .getByRole("button", { name: "Edit" })
    .click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Edit ${grade}` });
  const weight = dialog.getByLabel("Weight (lbs per 1000 ft²)");
  await weight.fill("120");
  await rpc(request, "updateMaterial", { id, lbsPerMsf: 140 });
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(notice).toContainText("Weight: theirs is 140", { timeout: 30_000 });
  await notice.getByRole("button", { name: "Keep what I typed" }).click();
  await dialog.getByRole("button", { name: "Save grade" }).click();
  await expect(dialog).toBeHidden();
  const now = await rpc<ReadonlyArray<{ id: number; lbsPerMsf: number }>>(
    request,
    "listMaterials",
    { search: grade },
  );
  expect(now.find((m) => m.id === id)?.lbsPerMsf).toBe(120);
});

test("a box says what isn't a number, and a refusal goes once the form is edited", async ({
  page,
  request,
}) => {
  const taken = `ZZ ${testCode()}`;
  await rpc(request, "createMaterial", { grade: taken, description: "ZZ board", lbsPerMsf: 100 });
  await page.goto("/setup/materials");
  await page.getByRole("button", { name: "New board grade" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "New board grade" });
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
  const refusal = dialog.getByRole("alert").filter({ hasText: "already exists" });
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
  request,
}) => {
  const code = testCode();
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Two tabs ${code}`, taxCode: tax.code });
  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ boxes", quantity: 100, price: 2, costPrice: 1 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const edit = page.getByRole("dialog", { name: `Edit invoice ${invoiceNo}` });
  await edit.getByLabel("Customer PO").fill("ZZ-PO-TYPED");

  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });
  await expect(edit.getByTestId("moved-on")).toContainText(
    `Invoice ${invoiceNo} was issued while you had it open`,
    { timeout: 30_000 },
  );
  await expect(edit.getByLabel("Customer PO")).toHaveValue("ZZ-PO-TYPED");
});
