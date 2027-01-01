import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Careless use: a slip in a quantity is asked about, one customer or supplier open in two tabs is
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
