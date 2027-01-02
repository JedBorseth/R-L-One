import { expect, test } from "./fixtures.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { testCode } from "./quotes-helpers.ts";

// Prince Edward Island starts with no tax code in Setup, and no other test delivers there.
test.afterEach(async ({ rpc }) => {
  await rpc.saveProvinceTaxCodes({ codes: [{ place: "PE", taxCode: null }] });
});

test("the tax code set for a province is the one goods delivered there take", async ({
  page,
  rpc,
}) => {
  test.slow();
  const home = testCode();
  const island = testCode();
  for (const [code, ratePct] of [
    [home, 5],
    [island, 15],
  ] as const) {
    await rpc.upsertReferenceCode({
      kind: "tax_code",
      code,
      description: `ZZ tax ${ratePct}%`,
      attributes: { ratePct },
    });
  }

  await page.goto("/setup/tax-by-province");
  await expect(page.getByRole("heading", { name: "Tax by province", level: 1 })).toBeVisible();
  const select = page.getByRole("combobox", { name: "Tax code for Prince Edward Island" });
  await expect(select).toContainText("Not set");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await select.click();
  await page.getByRole("option", { name: new RegExp(island) }).click();
  await save.click();
  await expect(page.getByText("Tax codes saved")).toBeVisible();

  // A new customer there starts with it.
  await page.goto("/customers");
  await page.getByRole("button", { name: "New customer" }).click();
  const newCustomer = page.getByRole("dialog", { name: "New customer" });
  const taxCode = newCustomer.getByRole("combobox", { name: "Tax code" });
  const province = newCustomer.getByLabel("Province / state");
  await province.fill("pe");
  await expect(taxCode).toContainText(island);
  // Typed by its name, a key at a time: "Alberta" starts with Alabama's two letters.
  const country = newCustomer.getByRole("combobox", { name: "Country" });
  await province.fill("");
  await province.pressSequentially("Alberta");
  await province.blur();
  await expect(province).toHaveValue("AB");
  await expect(newCustomer.getByText("Alberta, Canada", { exact: true })).toBeVisible();
  await expect(country).toContainText("Canada (CA)");
  // Two letters that are Alabama's say so, and a Canadian postcode doubts them.
  await province.fill("al");
  await expect(newCustomer.getByText("Alabama, United States", { exact: true })).toBeVisible();
  await newCustomer.getByLabel("Billing postcode").fill("T0Z 2B2");
  await expect(newCustomer.getByText("T0Z 2B2 is a Canadian postcode")).toBeVisible();
  // A name cut short is no province.
  await province.fill("br");
  await province.blur();
  await expect(newCustomer.getByText('"br" isn\'t a province or state')).toBeVisible();
  await province.fill("Prince Edward Island");
  await province.blur();
  await expect(province).toHaveValue("PE");
  await expect(country).toContainText("Canada (CA)");
  await expect(taxCode).toContainText(island);
  await taxCode.click();
  await page.getByRole("option", { name: new RegExp(home) }).click();
  await expect(newCustomer).toContainText(
    `Setup > Tax by province has ${island} · ZZ tax 15% for Prince Edward Island.`,
  );

  // A new address there takes it with nothing chosen, and says so.
  const customer = testCode();
  await rpc.createCustomer({
    code: customer,
    name: `ZZ Provinces ${customer}`,
    region: "AB",
    taxCode: home,
  });
  await page.goto(`/customers/${customer}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  await page.getByRole("button", { name: "Add address" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New delivery address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Island Yard");
  await dialog.getByLabel("Province").fill("prince edward island");
  await expect(dialog).toContainText(
    `Taxed at ${island} · ZZ tax 15%, the code for Prince Edward Island.`,
  );
  await dialog.getByRole("button", { name: "Add address" }).click();
  await expect(dialog).toBeHidden();

  // An invoice for goods sent there is raised at it, with nothing to warn about.
  const [site] = await rpc.listDeliveryAddresses({ customerCode: customer });
  expect([site?.region, site?.country]).toEqual(["PE", "CA"]);
  const { invoiceNo } = await rpc.createManualInvoice({
    customerCode: customer,
    deliveryAddressId: site?.id,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("cell", { name: `${island} (15%)` })).toBeVisible();
  await expect(page.getByRole("note", { name: "Tax warning" })).toHaveCount(0);
});

test("an invoice says why each tax is charged, and what it will print without", async ({
  page,
  rpc,
}) => {
  test.slow();
  const code = testCode();
  await rpc.createCustomer({
    code,
    name: `ZZ Border ${code}`,
    region: "WA",
    country: "US",
    taxCode: "GE",
  });
  const site = await rpc.createDeliveryAddress({
    customerCode: code,
    name: "ZZ BC Yard",
    region: "BC",
  });

  await page.goto("/invoices");
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await expect(dialog.getByRole("list", { name: "Why this tax" })).toContainText(
    "the customer's tax code",
  );
  await dialog.getByRole("combobox", { name: "Delivered to" }).click();
  await page.getByRole("option", { name: /ZZ BC Yard/ }).click();
  await expect(dialog.getByRole("list", { name: "Why this tax" })).toContainText(
    "the tax code for British Columbia, where the goods go, in place of the customer's, GE",
  );
  await expect(dialog.getByRole("note", { name: "Tax warning" })).toContainText("PST is charged");

  const { invoiceNo } = await rpc.createManualInvoice({
    customerCode: code,
    deliveryAddressId: site.id,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("note", { name: "Tax warning" })).toContainText(
    "Check that PST is due",
  );
  await expect(page.getByRole("list", { name: "Why this tax" })).toContainText(
    "in place of the customer's, GE",
  );
  await expect(page.getByText("No payment terms, so this prints no terms")).toBeVisible();

  await page.goto(`/invoices?q=${code}`);
  await page
    .getByRole("row")
    .filter({ hasText: String(invoiceNo) })
    .click();
  await page.getByRole("button", { name: "Issue", exact: true }).click();
  const issue = page.getByRole("dialog", { name: "Issue 1 document?" });
  await expect(issue).toContainText("Check that PST is due");
  await expect(issue).toContainText("No payment terms, so this prints no terms and no due date");
});

test("a delivery address whose own tax code is retired says so wherever goods go to it", async ({
  page,
  rpc,
}) => {
  test.slow();
  const code = testCode();
  const taxCode = testCode();
  // Another tax than British Columbia's, which an address's own code may be.
  await rpc.upsertReferenceCode({
    kind: "tax_code",
    code: taxCode,
    description: "ZZ tax 5%",
    attributes: { ratePct: 5 },
  });
  await rpc.createCustomer({
    code,
    name: `ZZ Retired tax ${code}`,
    region: "BC",
    taxCode: "GP",
  });
  const site = await rpc.createDeliveryAddress({
    customerCode: code,
    name: "ZZ Old Yard",
    region: "BC",
    taxCode,
  });
  const warning = page.getByRole("note", { name: "Tax warning" });
  const openCard = async () => {
    await page.goto(`/customers/${code}`);
    await page.getByRole("tab", { name: /Delivery addresses/ }).click({ timeout: 30_000 });
    const card = page.getByRole("region", { name: "Address 1" });
    await expect(card).toContainText(`Tax ${taxCode}`);
    return card;
  };
  await openCard();
  await expect(warning).toHaveCount(0);

  await rpc.setReferenceCodeActive({ kind: "tax_code", code: taxCode, active: false });
  const retired = `Tax code ${taxCode} is retired`;
  const card = await openCard();
  await expect(card.getByRole("note", { name: "Tax warning" })).toContainText(retired);
  await card.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("note", { name: "Tax warning" })).toContainText(retired);
  // Another code clears it, before anything is saved.
  await dialog.getByRole("combobox", { name: "Tax code" }).click();
  await page.getByRole("option", { name: "By province" }).click();
  await expect(dialog.getByRole("note", { name: "Tax warning" })).toHaveCount(0);

  // On an order going there, and not on one to the account's own address.
  await page.goto(`/orders/new?customer=${code}`);
  const deliverTo = page.getByRole("combobox", { name: "Deliver to" });
  await deliverTo.click({ timeout: 30_000 });
  await page.getByRole("option", { name: /ZZ Old Yard/ }).click();
  await expect(warning).toContainText(retired);
  await deliverTo.click();
  await page.getByRole("option", { name: /^Account address/ }).click();
  await expect(warning).toHaveCount(0);

  const { invoiceNo } = await rpc.createManualInvoice({
    customerCode: code,
    deliveryAddressId: site.id,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(warning).toContainText(retired);
  await expect(warning).toContainText("correct the one on delivery address 1 or the customer");
});

test("a customer's tax code that isn't its province's warns wherever it would be charged", async ({
  page,
  rpc,
}) => {
  test.slow();
  const code = testCode();
  await rpc.createCustomer({
    code,
    name: `ZZ Ontario ${code}`,
    region: "ON",
    taxCode: "G",
  });
  const warning = page.getByRole("note", { name: "Tax warning" });
  await page.goto(`/customers/${code}`);
  await expect(warning).toContainText("HST 13% ON for Ontario");

  // On an order for it, and before an invoice is made.
  await page.goto(`/orders/new?customer=${code}`);
  await expect(warning).toContainText("HST 13% ON for Ontario");
  await page.goto("/invoices");
  await openManualInvoice(page);
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await expect(dialog.getByRole("note", { name: "Tax warning" })).toContainText("for Ontario");
  await dialog.getByRole("combobox", { name: "Tax code, line 1" }).click();
  await page.getByRole("option", { name: /^H · / }).click();
  await expect(dialog.getByRole("note", { name: "Tax warning" })).toHaveCount(0);

  // On the invoice, until accounting puts the right code on the customer.
  const { invoiceNo } = await rpc.createManualInvoice({
    customerCode: code,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(warning).toContainText("This invoice is taxed at G");
  await page.goto(`/customers?q=${code}&f=taxProblem:wrong_tax`);
  await expect(page.getByRole("table")).toContainText(code);
  await page.goto(`/customers?q=${code}&f=taxProblem:no_rate`);
  await expect(page.getByText("No matching customers")).toBeVisible();
});
