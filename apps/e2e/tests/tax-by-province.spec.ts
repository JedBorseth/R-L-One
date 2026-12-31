import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

// Prince Edward Island starts with no tax code in Setup, and no other test delivers there.
test.afterEach(async ({ request }) => {
  await rpc(request, "saveProvinceTaxCodes", { codes: [{ place: "PE", taxCode: null }] });
});

test("the tax code set for a province is the one goods delivered there take", async ({
  page,
  request,
}) => {
  test.slow();
  const home = testCode();
  const island = testCode();
  for (const [code, ratePct] of [
    [home, 5],
    [island, 15],
  ] as const) {
    await rpc(request, "upsertReferenceCode", {
      kind: "tax_code",
      code,
      description: `ZZ tax ${ratePct}%`,
      attributes: { ratePct },
    });
  }

  await page.goto("/setup/tax-by-province");
  await expect(page.getByRole("heading", { name: "Tax by province", level: 1 })).toBeVisible();
  const select = page.getByRole("combobox", { name: "Tax code for Prince Edward Island" });
  await expect(select).toContainText("Not set", { timeout: 30_000 });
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
  await rpc(request, "createCustomer", {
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
  const [site] = await rpc<ReadonlyArray<{ id: number; region: string; country: string }>>(
    request,
    "listDeliveryAddresses",
    { customerCode: customer },
  );
  expect([site?.region, site?.country]).toEqual(["PE", "CA"]);
  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: customer,
    deliveryAddressId: site?.id,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });
  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByRole("cell", { name: `${island} (15%)` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("note", { name: "Tax warning" })).toHaveCount(0);
});
