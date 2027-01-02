import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { newQuote, newTaxCode, openQuote, testCode } from "./quotes-helpers.ts";
import { addCode, CARTON, closeWith, priceAndApprove } from "./records.ts";
import { choose, fillIn, openDialog, pickAction, rowWith, says } from "./screen.ts";

async function approvedSpec(rpc: Rpc, customerCode: string, description: string) {
  const { specNo } = await rpc.createSpec({ customerCode, description, ...CARTON });
  await priceAndApprove(rpc, specNo, [{ quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 }]);
  return specNo;
}

test("adds a customer with its tax code and currency, and makes its PO required", async ({
  page,
  rpc,
}) => {
  const tax = await newTaxCode(rpc, 13);
  const code = testCode();
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  const dialog = await openDialog(page, "New customer", "New customer");
  await fillIn(dialog, { Code: code, Name: "ZZ Taxed Co" }, { exact: true });
  // A customer account can't be added without its tax code.
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(dialog.getByText("Pick the customer's tax code")).toBeVisible();
  await choose(dialog, "Tax code", tax.label, { exact: true });
  await choose(dialog, "Currency", "USD · US dollar", { exact: true });
  await dialog.getByRole("button", { name: "Add customer" }).click();

  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  await page.getByRole("tab", { name: "Details" }).click();
  const details = page.getByRole("tabpanel", { name: "Details" });
  await says(details, tax.code, "USD", "Optional");
  // No ship-to was given, so goods go to the billing address.
  await expect(page.getByRole("region", { name: "Default ship to" })).toContainText(
    "Same as billing address",
  );

  const sheet = await openDialog(page, "Edit", /Edit ZZ Taxed Co/);
  await expect(sheet.getByRole("combobox", { name: "Tax code" })).toContainText(tax.code);
  await sheet.getByLabel("PO number required").check();
  await closeWith(sheet, "Save");
  await expect(details).toContainText("Required on every order");

  const saved = await rpc.getCustomer({ code });
  expect([saved.taxCode, saved.currencyCode, saved.poRequired]).toEqual([tax.code, "USD", true]);
});

test("adds a customer with its buyer, who is then the contact on their quotes", async ({
  page,
  rpc,
}) => {
  // It opens the customer, then a quote and its customer's copy, each on a page of its own.
  test.slow();
  const tax = await newTaxCode(rpc, 13);
  const code = testCode();
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  const dialog = await openDialog(page, "New customer", "New customer");
  await fillIn(dialog, { Code: code, Name: "ZZ Buying Co" }, { exact: true });
  await choose(dialog, "Tax code", tax.label, { exact: true });
  await fillIn(dialog, { "Company phone": "555-0100", "Company email": "office@zz-test.example" });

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
  await says(details, "555-0100", "office@zz-test.example");
  await page.getByRole("tab", { name: /Contacts/ }).click();
  const row = rowWith(page, "ZZ Bea Buyerson");
  await says(row, "Buyer", "555-0123", "bea@zz-test.example");

  // Their only contact, so a new quote is to them, and its customer's copy for their attention.
  const quote = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: code,
    title: "ZZ for the buyer",
  });
  await openQuote(page, quote);
  await expect(page.getByRole("combobox", { name: "Contact", exact: true })).toContainText(
    "ZZ Bea Buyerson",
  );
  await page.goto(`/quotes/${quote.quoteNo}/print`);
  expect((await downloadPdf(page)).text).toContain("Attn: ZZ Bea Buyerson");
});

test("opens a customer with a separate ship-to and keeps its standing instructions", async ({
  page,
  rpc,
}) => {
  const tax = await newTaxCode(rpc, 5);
  const code = testCode();
  const name = `ZZ Two Sites ${code}`;
  await page.goto("/customers");
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  const dialog = await openDialog(page, "New customer", "New customer");
  await fillIn(dialog, { Code: code, Name: name }, { exact: true });
  await choose(dialog, "Tax code", tax.label, { exact: true });

  const billing = dialog.getByRole("group", { name: "Billing address (bill-to)" });
  await fillIn(billing, { "Billing street address": "1 ZZ Office Row", City: "Billzed" });
  await fillIn(billing, { Province: "bc", "Billing postcode": "v0z 1a1" });
  await billing.getByLabel("Ships to the billing address").uncheck();

  // A separate ship-to needs somewhere to ship to.
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(dialog.getByText("Enter where the goods ship to")).toBeVisible();
  const shipTo = dialog.getByRole("group", { name: "Ship-to address" });
  await shipTo.getByLabel("Site or consignee name").fill("ZZ Warehouse");
  await fillIn(shipTo, { "Ship-to street address": "9 ZZ Dock Lane", City: "Shipzed" });
  await fillIn(shipTo, { Province: "AB", "Ship-to postcode": "T0Z 2B2" });
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));

  // Bill-to and the default ship-to side by side.
  const billTo = page.getByRole("region", { name: "Bill to" });
  await says(billTo, "1 ZZ Office Row", "Billzed BC V0Z 1A1");
  const defaultShipTo = page.getByRole("region", { name: "Default ship to" });
  await says(defaultShipTo, "ZZ Warehouse", "Shipzed AB T0Z 2B2");
  await page.getByRole("button", { name: "Delivery addresses" }).click();
  await expect(page.getByRole("tab", { name: /Delivery addresses/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("region", { name: "Address 1" })).toContainText("Default");

  // Standing instructions, edited in place on the record.
  const edit = await openDialog(page, "Add", "Standing instructions", { exact: true });
  await edit.getByLabel("Standing instructions").fill("ZZ no overhang on the pallet");
  await closeWith(edit, "Save");
  await expect(page.getByText("ZZ no overhang on the pallet")).toBeVisible();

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
  rpc,
}) => {
  const tax = await newTaxCode(rpc, 5);
  const code = testCode();
  await rpc.createCustomer({ code, name: "ZZ Sites Ltd", taxCode: tax.code });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText("No delivery addresses")).toBeVisible();

  const dialog = await openDialog(panel, "Add address", "New delivery address");
  // A blind despatch note needs the name, so it is asked for.
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog.getByText("Enter the site's name")).toBeVisible();
  await fillIn(dialog, { Name: "ZZ East Yard", Address: "1 ZZ Dock Road" }, { exact: true });
  await fillIn(dialog, { City: "Zedton", Province: "bc" });
  await dialog.getByLabel("Tail lift").check();
  // The site's own person, apart from the customer's contacts.
  await fillIn(dialog, { "Contact name": "ZZ Dana Dock", "Contact email": "dana@" });
  await expect(dialog.getByText("Enter a valid email")).toBeVisible();
  await fillIn(dialog, { "Contact email": "dana@zz-test.example", Phone: "555-0142" });
  await closeWith(dialog, "Add address");

  const card = panel.getByRole("region", { name: "Address 1" });
  await says(card, "ZZ East Yard", "Zedton BC", "Tail lift", "ZZ Dana Dock", "555-0142");
  await expect(card.getByRole("link", { name: "dana@zz-test.example" })).toHaveAttribute(
    "href",
    "mailto:dana@zz-test.example",
  );

  await pickAction(card, "Actions for ZZ East Yard", "Edit");
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await edit.getByLabel("Name", { exact: true }).fill("ZZ East Depot");
  await edit.getByLabel("Short name").fill("ZZ East");
  await expect(edit.getByLabel("Contact email")).toHaveValue("dana@zz-test.example");
  await edit.getByLabel("Contact name").fill("ZZ Drew Dock");
  await choose(edit, "Tax code", tax.label, { exact: true });
  await closeWith(edit, "Save");
  await says(card, "ZZ East Depot", `Tax ${tax.code}`);

  await pickAction(card, "Actions for ZZ East Depot", "Make default");
  await expect(card).toContainText("Default");

  await pickAction(card, "Actions for ZZ East Depot", "Deactivate");
  await expect(card).toContainText("Inactive");
  await expect(card).not.toContainText("Default");

  const [row] = await rpc.listDeliveryAddresses({ customerCode: code, includeInactive: true });
  expect(row).toMatchObject({
    shortName: "ZZ East",
    city: "Zedton",
    contactName: "ZZ Drew Dock",
    contactEmail: "dana@zz-test.example",
  });

  await pickAction(card, "Actions for ZZ East Depot", "Reactivate");
  await expect(card).not.toContainText("Inactive");
});

test("warns that goods to a province with no tax code take the customer's until the address has one", async ({
  page,
  rpc,
}) => {
  // It opens the customer, its address and two invoices, each on a page of its own.
  test.slow();
  const gst = await newTaxCode(rpc, 5);
  const hst = await newTaxCode(rpc, 13);
  const code = testCode();
  await rpc.createCustomer({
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
  await says(warning, "no tax code for Nova Scotia", "the customer is billed in Alberta");
  await expect(warning).toContainText(gst.label);
  // It warns and does not block.
  await closeWith(dialog, "Add address");
  const card = page.getByRole("region", { name: "Address 1" });
  await expect(card.getByRole("note", { name: "Tax warning" })).toContainText(gst.code);

  const [site] = await rpc.listDeliveryAddresses({ customerCode: code });
  const raise = () =>
    rpc.createManualInvoice({
      customerCode: code,
      deliveryAddressId: site?.id,
      lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
    });
  const before = await raise();

  // The invoice says so before it is issued, on its page and in the Issue box.
  await page.goto(`/invoices/${before.invoiceNo}`);
  const onInvoice = page.getByRole("note", { name: "Tax warning" });
  await expect(onInvoice).toContainText(`taxed at the customer's, ${gst.code}`);
  await page.goto(`/invoices?invoice=${before.invoiceNo}`);
  const sheet = page.getByRole("dialog").filter({ hasText: String(before.invoiceNo) });
  await expect(sheet.getByRole("note", { name: "Tax warning" })).toBeVisible();
  const issue = await openDialog(sheet, "Issue", "Issue 1 document?", { exact: true });
  await expect(issue.getByRole("note", { name: "Tax warning" })).toContainText("Nova Scotia");
  await issue.getByRole("button", { name: "Cancel" }).click();

  // Choosing a code clears it in the form at once, and on the card once saved.
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await pickAction(card, "Actions for ZZ Far Yard", "Edit");
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await expect(edit.getByRole("note", { name: "Tax warning" })).toBeVisible();
  await choose(edit, "Tax code", hst.label, { exact: true });
  await expect(edit.getByRole("note", { name: "Tax warning" })).toHaveCount(0);
  await closeWith(edit, "Save");
  await expect(card).toContainText(`Tax ${hst.code}`);
  await expect(card.getByRole("note", { name: "Tax warning" })).toHaveCount(0);

  // A new invoice takes the address's code and says nothing; the one already raised still has
  // the customer's, so it says that instead, until its line is changed.
  const after = await raise();
  await page.goto(`/invoices/${after.invoiceNo}`);
  await expect(page.getByRole("cell", { name: `${hst.code} (13%)` })).toBeVisible();
  await expect(onInvoice).toHaveCount(0);
  await page.goto(`/invoices/${before.invoiceNo}`);
  await expect(onInvoice).toContainText(
    "An invoice already raised keeps the code it was raised with",
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const lines = page.getByRole("dialog").filter({ hasText: String(before.invoiceNo) });
  await choose(lines, /Tax code/, new RegExp(hst.code));
  await closeWith(lines, "Save invoice");
  await expect(onInvoice).toHaveCount(0);
});

test("gives a delivery address its own delivery code and zone", async ({ page, rpc }) => {
  const tax = await newTaxCode(rpc, 5);
  const code = testCode();
  const delivery = testCode();
  const zone = testCode();
  await addCode(rpc, "delivery_code", delivery, "ZZ North run");
  await addCode(rpc, "zone", zone, "ZZ Far");
  await rpc.createCustomer({ code, name: "ZZ Zoned Ltd", taxCode: tax.code });
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  const dialog = await openDialog(panel, "Add address", "New delivery address");
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ North Yard");
  await dialog.getByLabel("City").fill("Zedton");
  await choose(dialog, "Delivery code", `${delivery} · ZZ North run`, { exact: true });
  await choose(dialog, "Zone", `${zone} · ZZ Far`, { exact: true });
  await closeWith(dialog, "Add address");
  const card = panel.getByRole("region", { name: "Address 1" });
  await says(card, `Delivery ${delivery}`, `Zone ${zone}`);

  // The dialog opens on what was saved, and a code goes back to the customer's.
  const openEdit = async () => {
    await pickAction(card, "Actions for ZZ North Yard", "Edit");
  };
  await openEdit();
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await expect(edit.getByRole("combobox", { name: "Delivery code" })).toContainText(delivery);
  await choose(edit, "Zone", "The customer's zone", { exact: true });
  await closeWith(edit, "Save");
  await expect(card).toContainText(`Delivery ${delivery}`);
  await expect(card).not.toContainText(`Zone ${zone}`);

  // A code retired in Setup stays on the address, and the address still takes other changes.
  await rpc.setReferenceCodeActive({ kind: "delivery_code", code: delivery, active: false });
  await page.reload();
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await openEdit();
  await expect(edit.getByRole("combobox", { name: "Delivery code" })).toContainText(delivery);
  await edit.getByLabel("Phone").fill("555-0177");
  await closeWith(edit, "Save");
  await says(card, "555-0177", `Delivery ${delivery}`);
});

test("puts a delivery address in a US state in the US, and its BOL prints the country", async ({
  page,
  rpc,
}) => {
  // A made-up ZZ customer's job, to ship to the new address.
  const { code, woNo } = await newJob(rpc);
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const panel = page.getByRole("tabpanel");
  const dialog = await openDialog(panel, "Add address", "New delivery address");
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Stateside Yard");
  await dialog.getByLabel("Address", { exact: true }).fill("5 ZZ Border Road");
  await dialog.getByLabel("City").fill("Zedattle");
  // The state says which country the address is in.
  const country = dialog.getByRole("combobox", { name: "Country" });
  await expect(country).toContainText("Canada (CA)");
  await dialog.getByLabel("Province / state", { exact: true }).fill("wa");
  await expect(country).toContainText("United States (US)");
  // A state with the other country is refused.
  await choose(dialog, "Country", "Canada (CA)", { exact: true });
  const mismatch = dialog.getByText("WA is a US state: the country is US");
  await expect(mismatch).toBeVisible();
  await choose(dialog, "Country", "United States (US)", { exact: true });
  await expect(mismatch).toHaveCount(0);
  await closeWith(dialog, "Add address");

  const card = panel.getByRole("region", { name: "Address 1" });
  await expect(card).toContainText("Zedattle WA");
  await expect(card.getByText("US", { exact: true })).toBeVisible();
  const [site] = await rpc.listDeliveryAddresses({ customerCode: code });
  expect(site?.country).toBe("US");

  // The BOL for goods shipped there prints the country under the address.
  await rpc.bookToStock({ woNo, quantity: 300 });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo: no } = await rpc.createDespatch({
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
  rpc,
}) => {
  const tax = await newTaxCode(rpc, 5);
  const code = testCode();
  const name = `ZZ New Site ${code}`;
  await rpc.createCustomer({ code, name, taxCode: tax.code, poRequired: true });
  await approvedSpec(rpc, code, "ZZ site carton");

  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByText(`${name} needs a PO number on every order.`)).toBeVisible();
  const dialog = await openDialog(page, "New address", "New delivery address");
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ West Site");
  await dialog.getByLabel("City").fill("Westzed");
  await closeWith(dialog, "Add address");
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
  const order = await rpc.getSalesOrder({ orderNo });
  const [address] = await rpc.listDeliveryAddresses({ customerCode: code });
  expect(address?.name).toBe("ZZ West Site");
  expect(order).toMatchObject({ deliveryAddressId: address?.id, customerPo: "ZZPO-SITE" });
});

test("won't issue an invoice with no tax code", async ({ page, rpc }) => {
  const tax = await newTaxCode(rpc, 5);
  const code = testCode();
  await rpc.createCustomer({ code, name: "ZZ Untaxed Ltd" });
  const invoice = await rpc.createManualInvoice({
    customerCode: code,
    lines: [{ description: "ZZ print plates", quantity: 2, price: 150 }],
  });
  const no = invoice.invoiceNo;

  await page.goto(`/customers/${code}?tab=details`);
  const details = page.getByRole("tabpanel", { name: "Details" });
  await expect(details).toContainText("Not set: invoices can't be issued");

  // The register opens the invoice in its side sheet, which has Issue.
  await page.goto(`/invoices?invoice=${no}`);
  const confirm = await openDialog(page, "Issue", "Issue 1 document?", { exact: true });
  await confirm.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(confirm.getByRole("alert")).toContainText(
    `customer ${code} has none set. Set the customer's tax code`,
  );
  await confirm.getByRole("button", { name: "Cancel" }).click();

  await page.goto(`/customers/${code}?tab=details`);
  const sheet = await openDialog(page, "Edit", /Edit ZZ Untaxed Ltd/);
  await choose(sheet, "Tax code", tax.label, { exact: true });
  await closeWith(sheet, "Save");
  await expect(details).toContainText(tax.code);
});
