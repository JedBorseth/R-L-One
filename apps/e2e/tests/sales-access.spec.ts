import { pageAs } from "./auth.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

/** An admin sets up a ZZ customer with a priced spec and a charge. */
async function pricedSpec(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Access ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: `ZZ access item ${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 900, priceEach: 1.25 }],
  });
  await rpc.setSpecCharges({
    specNo: spec.specNo,
    charges: [{ description: "ZZ cutting die", price: 345 }],
  });
  return { code, specNo: spec.specNo };
}

test("read-only staff see a customer without edit buttons or prices", async ({ browser, rpc }) => {
  const { code } = await pricedSpec(rpc);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto(`/customers/${code}`);
    await expect(page.getByRole("heading", { level: 1, name: `ZZ Access ${code}` })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Contacts/ })).toBeVisible();
    for (const name of ["Edit", "Add contact"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    // Customer prices need prices.view.
    await expect(page.getByRole("tab", { name: "Prices" })).toHaveCount(0);

    await page.getByRole("tab", { name: /Contact log/ }).click();
    await expect(page.getByText("No contacts logged")).toBeVisible();
    await expect(page.getByRole("button", { name: "Log activity" })).toHaveCount(0);
    await page.getByRole("tab", { name: /CRM tasks/ }).click();
    await expect(page.getByText("No CRM tasks")).toBeVisible();
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("read-only staff see an item's quantities but not its prices or costs", async ({
  browser,
  rpc,
}) => {
  const { specNo } = await pricedSpec(rpc);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto(`/specs/${specNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(String(specNo));
    await expect(page.getByRole("heading", { name: "Quantity breaks" })).toBeVisible();
    await expect(page.getByText("500+")).toBeVisible();
    await expect(page.getByText("Cost / 1,000")).toHaveCount(0);
    await expect(page.getByText("$1.25")).toHaveCount(0);
    await expect(page.getByText("ZZ cutting die")).toBeVisible();
    await expect(page.getByText("$345.00")).toHaveCount(0);
    await page.getByRole("tab", { name: "Samples" }).click();
    await expect(page.getByText("No samples.")).toBeVisible();
    await expect(page.getByRole("button", { name: "New sample" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("the shop floor's dashboard shows production without money or errors", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto("/");
    await expect(page.getByRole("link", { name: /^Late jobs: / })).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Shortcuts" }).getByRole("link", { name: /Machine tablet/ }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Production load" })).toBeVisible();
    // Only the jobs: the order lines behind them are the office's.
    await expect(page.getByRole("link", { name: /^Late order lines: / })).toHaveCount(0);
    for (const hidden of ["Sales this month", "Open order book", "To issue"]) {
      await expect(page.getByText(hidden, { exact: true })).toHaveCount(0);
    }
    for (const panel of ["Net sales", "Top customers", "Order intake", "Recent orders"]) {
      await expect(page.getByRole("heading", { name: panel })).toHaveCount(0);
    }
    await expect(page.getByRole("tablist", { name: "Dashboards" })).toHaveCount(0);
    await expect(page.getByText("couldn't load")).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
