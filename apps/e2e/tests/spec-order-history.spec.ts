import { pageAs } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./print-helpers.ts";

// Wide enough for every column of the history: a narrower screen leaves some out.
const WIDE = { width: 1920, height: 900 };
test.use({ viewport: WIDE });

/**
 * Customer Order History By Spec (PCKe010): the item's order history shows each line's cost
 * beside its sell value, with the price and the cost of one under them, for staff who may see
 * costs. Made-up ZZ data only. A stock item's history names each line's customer:
 * house-account.spec.ts, since only one account is the house account.
 */
async function itemWithOrder(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ History ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ history carton",
  });
  // 1,000 cost 1,200 per thousand, sold at 1.50 each.
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, totalCostPer1000: 1200, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return spec.specNo;
}

test("the item's order history shows cost beside value, only to staff who may see costs", async ({
  page,
  browser,
  rpc,
}) => {
  const specNo = await itemWithOrder(rpc);

  await page.goto(`/specs/${specNo}?tab=orders`);
  const history = page
    .locator("section", {
      has: page.getByRole("heading", { name: "Order history" }),
    })
    .last();
  await expect(history.getByRole("columnheader", { name: "Cost", exact: true })).toBeVisible();
  const line = history.getByRole("row").filter({ hasText: "1,500.00" });
  await expect(line).toContainText("1,200.00");
  // What one sold for and cost, beside the totals.
  await expect(line).toContainText("$1.500 ea");
  await expect(line).toContainText("$1.200 ea");
  await expect(history.getByText(/1,200 cost ·/)).toBeVisible();
  // Only the item's own customer has ordered it: no need to say who.
  await expect(history.getByRole("columnheader", { name: "Customer", exact: true })).toHaveCount(0);

  // Sales staff see the value and the price each, but not the cost.
  const sales = await pageAs(browser, ["sales"]);
  try {
    await sales.setViewportSize(WIDE);
    await sales.goto(`/specs/${specNo}?tab=orders`);
    const theirs = sales
      .locator("section", {
        has: sales.getByRole("heading", { name: "Order history" }),
      })
      .last();
    await expect(theirs.getByRole("columnheader", { name: "Value", exact: true })).toBeVisible();
    await expect(theirs.getByRole("columnheader", { name: "Cost", exact: true })).toHaveCount(0);
    await expect(theirs.getByRole("row").filter({ hasText: "1,500.00" })).toContainText(
      "$1.500 ea",
    );
    await expect(theirs.getByText("$1.200 ea")).toHaveCount(0);
  } finally {
    await sales.context().close();
  }
});
