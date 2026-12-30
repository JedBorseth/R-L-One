import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { newQuote, newTaxCode, openQuote, rpc, testCode } from "./quotes-helpers.ts";

/**
 * Setting a new customer up on screen so it can be shipped to and taxed (quote-to-invoice
 * gaps 2.2, 2.3 and 2.7): tax code and currency, delivery addresses on the record and from
 * order entry, the PO-required warning, and no invoice issued without a tax code.
 */
test.use({ storageState: STAFF_STATE });

interface SavedOrder {
  readonly deliveryAddressId: number | null;
  readonly customerPo: string;
}

interface DeliveryAddressRow {
  readonly id: number;
  readonly name: string;
  readonly city: string;
  readonly isDefault: boolean;
  readonly active: boolean;
  readonly taxCode: string | null;
}

/** Picks `option` in the select labelled `label` within `scope`. */
async function choose(
  page: Page,
  scope: ReturnType<Page["getByRole"]>,
  label: string,
  option: string,
) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function approvedSpec(request: APIRequestContext, customerCode: string, description: string) {
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  return specNo;
}

test("adds a customer with its tax code and currency, and makes its PO required", async ({
  page,
  request,
}) => {
  const tax = await newTaxCode(request, 13);
  const code = testCode();
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Taxed Co");
  // A customer account can't be added without its tax code.
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(dialog.getByText("Pick the customer's tax code")).toBeVisible();
  await choose(page, dialog, "Tax code", tax.label);
  await choose(page, dialog, "Currency", "USD · US dollar");
  await dialog.getByRole("button", { name: "Add customer" }).click();

  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  await page.getByRole("tab", { name: "Details" }).click();
  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText(tax.code);
  await expect(details).toContainText("USD");
  await expect(details).toContainText("Optional");
  // No ship-to was given, so goods go to the billing address.
  await expect(page.getByRole("region", { name: "Default ship to" })).toContainText(
    "Same as billing address",
  );

  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Taxed Co/ });
  await expect(sheet.getByRole("combobox", { name: "Tax code" })).toContainText(tax.code);
  await sheet.getByLabel("PO number required").check();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(details).toContainText("Required on every order");

  const saved = await rpc<{ taxCode: string; currencyCode: string; poRequired: boolean }>(
    request,
    "getCustomer",
    { code },
  );
  expect([saved.taxCode, saved.currencyCode, saved.poRequired]).toEqual([tax.code, "USD", true]);
});

test("adds a customer with its buyer, who is then the contact to pick on a quote", async ({
  page,
  request,
}) => {
  // It opens the customer, then a quote and its customer's copy, each on a page of its own.
  test.slow();
  const tax = await newTaxCode(request, 13);
  const code = testCode();
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Buying Co");
  await choose(page, dialog, "Tax code", tax.label);
  await dialog.getByLabel("Company phone").fill("555-0100");
  await dialog.getByLabel("Company email").fill("office@zz-test.example");

  // An email is someone's: the name is asked for.
  const buyer = dialog.getByRole("group", { name: "Buyer" });
  await buyer.getByLabel("Buyer's email").fill("bea@zz-test.example");
  await buyer.getByLabel("Buyer's email").blur();
  await expect(buyer.getByText("Enter the buyer's name")).toBeVisible();
  await buyer.getByLabel("Buyer's name").fill("ZZ Bea Buyerson");
  await expect(buyer.getByText("Enter the buyer's name")).toBeHidden();
  await buyer.getByLabel("Buyer's phone").fill("555-0123");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  // The company keeps its own phone and email; the buyer is its first contact.
  await page.getByRole("tab", { name: "Details" }).click();
  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText("555-0100");
  await expect(details).toContainText("office@zz-test.example");
  await page.getByRole("tab", { name: /Contacts/ }).click();
  const row = page.getByRole("row").filter({ hasText: "ZZ Bea Buyerson" });
  await expect(row).toContainText("Buyer");
  await expect(row).toContainText("555-0123");
  await expect(row).toContainText("bea@zz-test.example");

  // Picked on a quote, they are who the customer's copy is for the attention of.
  const quote = await newQuote(request, {
    quoteType: "partition",
    customerCode: code,
    title: "ZZ for the buyer",
  });
  await openQuote(page, quote);
  await page.getByRole("combobox", { name: "Contact", exact: true }).click();
  await page.getByRole("option", { name: "ZZ Bea Buyerson · Buyer" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  expect((await downloadPdf(page)).text).toContain("Attn: ZZ Bea Buyerson");
});

test("opens a customer with a separate ship-to and keeps its standing instructions", async ({
  page,
  request,
}) => {
  const tax = await newTaxCode(request, 5);
  const code = testCode();
  const name = `ZZ Two Sites ${code}`;
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  const dialog = page.getByRole("dialog", { name: "New customer" });
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, dialog, "Tax code", tax.label);

  const billing = dialog.getByRole("group", { name: "Billing address (bill-to)" });
  await billing.getByLabel("Billing street address").fill("1 ZZ Office Row");
  await billing.getByLabel("City").fill("Billzed");
  await billing.getByLabel("Province").fill("bc");
  await billing.getByLabel("Billing postcode").fill("v0z 1a1");
  await billing.getByLabel("Ships to the billing address").uncheck();

  // A separate ship-to needs somewhere to ship to.
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(dialog.getByText("Enter where the goods ship to")).toBeVisible();
  const shipTo = dialog.getByRole("group", { name: "Ship-to address" });
  await shipTo.getByLabel("Site or consignee name").fill("ZZ Warehouse");
  await shipTo.getByLabel("Ship-to street address").fill("9 ZZ Dock Lane");
  await shipTo.getByLabel("City").fill("Shipzed");
  await shipTo.getByLabel("Province").fill("AB");
  await shipTo.getByLabel("Ship-to postcode").fill("T0Z 2B2");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  // Bill-to and the default ship-to side by side.
  const billTo = page.getByRole("region", { name: "Bill to" });
  await expect(billTo).toContainText("1 ZZ Office Row");
  await expect(billTo).toContainText("Billzed BC V0Z 1A1");
  const defaultShipTo = page.getByRole("region", { name: "Default ship to" });
  await expect(defaultShipTo).toContainText("ZZ Warehouse");
  await expect(defaultShipTo).toContainText("Shipzed AB T0Z 2B2");
  await page.getByRole("button", { name: "Delivery addresses" }).click();
  await expect(page.getByRole("tab", { name: /Delivery addresses/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("region", { name: "Address 1" })).toContainText("Default");

  // Standing instructions, edited in place on the record.
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Standing instructions" });
  await edit.getByLabel("Standing instructions").fill("ZZ no overhang on the pallet");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("ZZ no overhang on the pallet")).toBeVisible();

  const saved = await rpc<{ postcode: string; deliveryInstructions: string }>(
    request,
    "getCustomer",
    { code },
  );
  expect(saved).toMatchObject({
    postcode: "V0Z 1A1",
    deliveryInstructions: "ZZ no overhang on the pallet",
  });
  const addresses = await rpc<ReadonlyArray<DeliveryAddressRow>>(request, "listDeliveryAddresses", {
    customerCode: code,
  });
  expect(addresses.map((a) => [a.name, a.city, a.isDefault])).toEqual([
    ["ZZ Warehouse", "Shipzed", true],
  ]);

  // Order entry ships to the default address and shows the standing instructions.
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("standing-instructions")).toContainText(
    "ZZ no overhang on the pallet",
  );
  await expect(page.getByRole("combobox", { name: "Deliver to" })).toContainText("ZZ Warehouse");

  // Customer requests says where standing instructions go instead.
  await page.goto("/customer-requests");
  await expect(page.getByRole("note")).toContainText("no overhang on the pallet");
  await page.getByRole("note").getByRole("link", { name: "Customers", exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
});

test("adds, edits, defaults and deactivates a delivery address on the customer", async ({
  page,
  request,
}) => {
  const tax = await newTaxCode(request, 5);
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: "ZZ Sites Ltd", taxCode: tax.code });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText("No delivery addresses")).toBeVisible();

  await panel.getByRole("button", { name: "Add address" }).click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  // A blind despatch note needs the name, so it is asked for.
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog.getByText("Enter the site's name")).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ East Yard");
  await dialog.getByLabel("Address", { exact: true }).fill("1 ZZ Dock Road");
  await dialog.getByLabel("City").fill("Zedton");
  await dialog.getByLabel("Province").fill("bc");
  await dialog.getByLabel("Tail lift").check();
  // The site's own person, apart from the customer's contacts.
  await dialog.getByLabel("Contact name").fill("ZZ Dana Dock");
  await dialog.getByLabel("Contact email").fill("dana@");
  await expect(dialog.getByText("Enter a valid email")).toBeVisible();
  await dialog.getByLabel("Contact email").fill("dana@zz-test.example");
  await dialog.getByLabel("Phone").fill("555-0142");
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();

  const card = panel.getByRole("region", { name: "Address 1" });
  await expect(card).toContainText("ZZ East Yard");
  await expect(card).toContainText("Zedton BC");
  await expect(card).toContainText("Tail lift");
  await expect(card).toContainText("ZZ Dana Dock");
  await expect(card).toContainText("555-0142");
  await expect(card.getByRole("link", { name: "dana@zz-test.example" })).toHaveAttribute(
    "href",
    "mailto:dana@zz-test.example",
  );

  await card.getByRole("button", { name: "Actions for ZZ East Yard" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await edit.getByLabel("Name", { exact: true }).fill("ZZ East Depot");
  await edit.getByLabel("Short name").fill("ZZ East");
  await expect(edit.getByLabel("Contact email")).toHaveValue("dana@zz-test.example");
  await edit.getByLabel("Contact name").fill("ZZ Drew Dock");
  await choose(page, edit, "Tax code", tax.label);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(card).toContainText("ZZ East Depot");
  // OrderlineBOX's short name shows beside the name.
  await expect(card).toContainText("ZZ East");
  await expect(card).toContainText(`Tax ${tax.code}`);

  await card.getByRole("button", { name: "Actions for ZZ East Depot" }).click();
  await page.getByRole("menuitem", { name: "Make default" }).click();
  await expect(card).toContainText("Default");

  await card.getByRole("button", { name: "Actions for ZZ East Depot" }).click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await expect(card).toContainText("Inactive");
  await expect(card).not.toContainText("Default");

  const [row] = await rpc<ReadonlyArray<DeliveryAddressRow>>(request, "listDeliveryAddresses", {
    customerCode: code,
    includeInactive: true,
  });
  expect(row).toMatchObject({
    name: "ZZ East Depot",
    shortName: "ZZ East",
    city: "Zedton",
    contactName: "ZZ Drew Dock",
    contactEmail: "dana@zz-test.example",
    taxCode: tax.code,
    isDefault: false,
    active: false,
  });

  await card.getByRole("button", { name: "Actions for ZZ East Depot" }).click();
  await page.getByRole("menuitem", { name: "Reactivate" }).click();
  await expect(card).not.toContainText("Inactive");
});

test("warns that goods to a province with no tax code take the customer's until the address has one", async ({
  page,
  request,
}) => {
  // It opens the customer, its address and two invoices, each on a page of its own.
  test.slow();
  const gst = await newTaxCode(request, 5);
  const hst = await newTaxCode(request, 13);
  const code = testCode();
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Provinces ${code}`,
    city: "Zedton",
    region: "AB",
    taxCode: gst.code,
  });

  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await page.getByRole("button", { name: "Add address" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Far Yard");
  await dialog.getByLabel("City").fill("Othertown");
  const warning = dialog.getByRole("note", { name: "Tax warning" });
  // Nothing to say while the province is blank, half typed or the customer's own.
  await dialog.getByLabel("Province").fill("a");
  await expect(warning).toHaveCount(0);
  await dialog.getByLabel("Province").fill("ab");
  await expect(warning).toHaveCount(0);
  // Setup > Tax by province starts with no code for Nova Scotia: accounting has none for 15%.
  await dialog.getByLabel("Province").fill("ns");
  await expect(warning).toContainText("no tax code for Nova Scotia");
  await expect(warning).toContainText("the customer is billed in Alberta");
  await expect(warning).toContainText(gst.label);
  // It warns and does not block.
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole("region", { name: "Address 1" });
  await expect(card.getByRole("note", { name: "Tax warning" })).toContainText(gst.code);

  const [site] = await rpc<ReadonlyArray<DeliveryAddressRow>>(request, "listDeliveryAddresses", {
    customerCode: code,
  });
  const raise = () =>
    rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
      customerCode: code,
      deliveryAddressId: site?.id,
      lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
    });
  const before = await raise();

  // The invoice says so before it is issued, on its page and in the Issue box.
  await page.goto(`/invoices/${before.invoiceNo}`);
  const onInvoice = page.getByRole("note", { name: "Tax warning" });
  await expect(onInvoice).toContainText(`taxed at the customer's, ${gst.code}`, {
    timeout: 30_000,
  });
  await page.goto(`/invoices?invoice=${before.invoiceNo}`);
  const sheet = page.getByRole("dialog").filter({ hasText: String(before.invoiceNo) });
  await expect(sheet.getByRole("note", { name: "Tax warning" })).toBeVisible({ timeout: 30_000 });
  await sheet.getByRole("button", { name: "Issue", exact: true }).click();
  const issue = page.getByRole("dialog", { name: "Issue 1 document?" });
  await expect(issue.getByRole("note", { name: "Tax warning" })).toContainText("Nova Scotia");
  await issue.getByRole("button", { name: "Cancel" }).click();

  // Choosing a code clears it in the form at once, and on the card once saved.
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await card.getByRole("button", { name: "Actions for ZZ Far Yard" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await expect(edit.getByRole("note", { name: "Tax warning" })).toBeVisible();
  await choose(page, edit, "Tax code", hst.label);
  await expect(edit.getByRole("note", { name: "Tax warning" })).toHaveCount(0);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(card).toContainText(`Tax ${hst.code}`);
  await expect(card.getByRole("note", { name: "Tax warning" })).toHaveCount(0);

  // A new invoice takes the address's code and says nothing; the one already raised still has
  // the customer's, so it says that instead, until its line is changed.
  const after = await raise();
  await page.goto(`/invoices/${after.invoiceNo}`);
  await expect(page.getByRole("cell", { name: `${hst.code} (13%)` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(onInvoice).toHaveCount(0);
  await page.goto(`/invoices/${before.invoiceNo}`);
  await expect(onInvoice).toContainText(
    "An invoice already raised keeps the code it was raised with",
    {
      timeout: 30_000,
    },
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const lines = page.getByRole("dialog").filter({ hasText: String(before.invoiceNo) });
  await lines.getByRole("combobox", { name: /Tax code/ }).click();
  await page.getByRole("option", { name: new RegExp(hst.code) }).click();
  await lines.getByRole("button", { name: "Save invoice" }).click();
  await expect(lines).toBeHidden();
  await expect(onInvoice).toHaveCount(0);
});

test("gives a delivery address its own delivery code and zone", async ({ page, request }) => {
  const tax = await newTaxCode(request, 5);
  const code = testCode();
  const delivery = testCode();
  const zone = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "delivery_code",
    code: delivery,
    description: "ZZ North run",
  });
  await rpc(request, "upsertReferenceCode", { kind: "zone", code: zone, description: "ZZ Far" });
  await rpc(request, "createCustomer", { code, name: "ZZ Zoned Ltd", taxCode: tax.code });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  await panel.getByRole("button", { name: "Add address" }).click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ North Yard");
  await dialog.getByLabel("City").fill("Zedton");
  await choose(page, dialog, "Delivery code", `${delivery} · ZZ North run`);
  await choose(page, dialog, "Zone", `${zone} · ZZ Far`);
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();
  const card = panel.getByRole("region", { name: "Address 1" });
  await expect(card).toContainText(`Delivery ${delivery}`);
  await expect(card).toContainText(`Zone ${zone}`);

  // The dialog opens on what was saved, and a code goes back to the customer's.
  const openEdit = async () => {
    await card.getByRole("button", { name: "Actions for ZZ North Yard" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
  };
  await openEdit();
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await expect(edit.getByRole("combobox", { name: "Delivery code" })).toContainText(delivery);
  await choose(page, edit, "Zone", "The customer's zone");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(card).toContainText(`Delivery ${delivery}`);
  await expect(card).not.toContainText(`Zone ${zone}`);

  // A code retired in Setup stays on the address, and the address still takes other changes.
  await rpc(request, "setReferenceCodeActive", {
    kind: "delivery_code",
    code: delivery,
    active: false,
  });
  await page.reload();
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await openEdit();
  await expect(edit.getByRole("combobox", { name: "Delivery code" })).toContainText(delivery);
  await edit.getByLabel("Phone").fill("555-0177");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(card).toContainText("555-0177");
  await expect(card).toContainText(`Delivery ${delivery}`);
});

test("puts a delivery address in a US state in the US, and its BOL prints the country", async ({
  page,
  request,
}) => {
  // A made-up ZZ customer's job, to ship to the new address.
  const { code, woNo } = await newJob(request);
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  await panel.getByRole("button", { name: "Add address" }).click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Stateside Yard");
  await dialog.getByLabel("Address", { exact: true }).fill("5 ZZ Border Road");
  await dialog.getByLabel("City").fill("Zedattle");
  // The state says which country the address is in.
  const country = dialog.getByRole("combobox", { name: "Country" });
  await expect(country).toContainText("Canada (CA)");
  await dialog.getByLabel("Province / state", { exact: true }).fill("wa");
  await expect(country).toContainText("United States (US)");
  // A state with the other country is refused.
  await choose(page, dialog, "Country", "Canada (CA)");
  const mismatch = dialog.getByText("WA is a US state: the country is US");
  await expect(mismatch).toBeVisible();
  await choose(page, dialog, "Country", "United States (US)");
  await expect(mismatch).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();

  const card = panel.getByRole("region", { name: "Address 1" });
  await expect(card).toContainText("Zedattle WA");
  await expect(card.getByText("US", { exact: true })).toBeVisible();
  const [site] = await rpc<ReadonlyArray<{ readonly id: number; readonly country: string }>>(
    request,
    "listDeliveryAddresses",
    { customerCode: code },
  );
  expect(site?.country).toBe("US");

  // The BOL for goods shipped there prints the country under the address.
  await rpc(request, "bookToStock", { woNo, quantity: 300 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo: no } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    deliveryAddressId: site?.id,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 300 }],
  });
  await page.goto(`/despatches/${no}/print`);
  const shipTo = between((await downloadPdf(page)).text, "SHIP TO", "Delivery");
  expect(shipTo).toContain("5 ZZ Border Road");
  expect(shipTo).toMatch(/Zedattle WA[^A-Z]* US( |$)/);
});

test("adds a delivery address from order entry, warns about the missing PO, and orders to it", async ({
  page,
  request,
}) => {
  const tax = await newTaxCode(request, 5);
  const code = testCode();
  const name = `ZZ New Site ${code}`;
  await rpc(request, "createCustomer", { code, name, taxCode: tax.code, poRequired: true });
  await approvedSpec(request, code, "ZZ site carton");

  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByText(`${name} needs a PO number on every order.`)).toBeVisible();
  await page.getByRole("button", { name: "New address" }).click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ West Site");
  await dialog.getByLabel("City").fill("Westzed");
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Deliver to" })).toContainText(
    "1 · ZZ West Site: Westzed",
  );

  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByPlaceholder("Item, part number, their reference or description…").fill("ZZ site");
  await page.getByRole("option").filter({ hasText: "ZZ site carton" }).first().click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("1000");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(15));

  // The first save stops to ask for the PO; a second one would go ahead without it.
  await page.getByRole("button", { name: "Enter order" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No PO number" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toHaveCount(0);
  await page.getByLabel("Customer PO").fill("ZZPO-SITE");
  await page.getByRole("button", { name: "Enter order" }).click();

  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);
  const order = await rpc<SavedOrder>(request, "getSalesOrder", { orderNo });
  const [address] = await rpc<ReadonlyArray<DeliveryAddressRow>>(request, "listDeliveryAddresses", {
    customerCode: code,
  });
  expect(address?.name).toBe("ZZ West Site");
  expect(order).toMatchObject({ deliveryAddressId: address?.id, customerPo: "ZZPO-SITE" });
});

test("won't issue an invoice with no tax code", async ({ page, request }) => {
  const tax = await newTaxCode(request, 5);
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: "ZZ Untaxed Ltd" });
  const invoice = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ print plates", quantity: 2, price: 150 }],
  });
  const no = invoice.invoiceNo;

  await page.goto(`/customers/${code}?tab=details`);
  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText("Not set: invoices can't be issued");

  // The register opens the invoice in its side sheet, which has Issue.
  await page.goto(`/invoices?invoice=${no}`);
  await page.getByRole("button", { name: "Issue", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Issue 1 document?" });
  await confirm.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(confirm.getByRole("alert")).toContainText(
    `customer ${code} has none set. Set the customer's tax code`,
  );
  await confirm.getByRole("button", { name: "Cancel" }).click();
  expect((await rpc<{ status: string }>(request, "getInvoice", { invoiceNo: no })).status).toBe(
    "pending",
  );

  await page.goto(`/customers/${code}?tab=details`);
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: /Edit ZZ Untaxed Ltd/ });
  await choose(page, sheet, "Tax code", tax.label);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(details).toContainText(tax.code);
});
