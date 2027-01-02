import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/** A ZZ customer with one finished part (from an order of an approved spec), 30 in stock. */
async function customerWithStock(rpc: Rpc) {
  const code = testCode("CL");
  await rpc.createCustomer({ code, name: `ZZ Site ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ customer site carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 500,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const { partId, partNo } = created.line;
  for (const quantity of [10, 20]) {
    await rpc.adjustStock({
      partId,
      quantityDelta: quantity,
      reasonText: "ZZ e2e opening stock",
    });
  }
  return { code, partId, partNo };
}

/** Wait for a client-rendered list: nothing is busy any more. */
async function settled(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("sets up a customer site, moves the customer's stock there and lists it by bin", async ({
  page,
  rpc,
}) => {
  const { code, partNo } = await customerWithStock(rpc);
  const site = testCode("ST", 10);

  // Setup: a location at the customer's own site.
  await page.goto("/setup/codes?kind=location");
  await settled(page);
  await page.getByLabel("Code", { exact: true }).fill(site);
  await page.getByLabel("Description").fill("ZZ e2e customer site");
  await page.getByLabel("Customer site of").fill(code);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row").filter({ hasText: site })).toContainText(
    `At customer ${code}`,
  );

  // Transfer 25 of the 30 to the site.
  await page.goto(`/stock/customer-locations?customer=${code}`);
  await expect(
    page.getByRole("heading", { name: "Customer location inventory", level: 1 }),
  ).toBeVisible();
  const warehouseRow = page.getByRole("row").filter({ hasText: "WHSE" });
  await expect(warehouseRow).toContainText(partNo);
  const to = page.getByRole("combobox", { name: `Transfer ${partNo} from WHSE to` });
  await expect(to).toBeEnabled();
  await to.click();
  await page.getByRole("option", { name: new RegExp(`^${site}`) }).click();
  await page.getByLabel(`Quantity of ${partNo} to transfer from WHSE`).fill("25");
  await page.getByRole("button", { name: "Transfer", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Transfer stock?" });
  await expect(confirm).toContainText(`25 of ${partNo} from WHSE to ${site}`);
  await confirm.getByRole("button", { name: "Transfer" }).click();
  await expect(confirm).toBeHidden();

  const siteRow = page.getByRole("row").filter({ hasText: site });
  await expect(siteRow).toContainText("At customer");
  await expect(siteRow.getByRole("cell", { name: "25", exact: true }).first()).toBeVisible();
  await expect(warehouseRow.getByRole("cell", { name: "5", exact: true }).first()).toBeVisible();

  // Only the customer's sites.
  await page.getByLabel("Only at customers' sites").check();
  await expect(page.getByRole("row").filter({ hasText: "WHSE" })).toHaveCount(0);
  await expect(siteRow).toBeVisible();

  // Stock by location's warehouse bin view lists the bin and marks it as the customer's. The
  // old Located stock address lands there, its filters kept.
  await page.goto(`/stock/located?location=${site}`);
  await expect(page.getByRole("radio", { name: "By warehouse bin" })).toBeChecked();
  const bin = page.getByRole("row").filter({ hasText: partNo });
  await expect(bin).toContainText(`At customer ${code}`);
  await expect(bin.getByRole("cell", { name: "25", exact: true }).first()).toBeVisible();
});
