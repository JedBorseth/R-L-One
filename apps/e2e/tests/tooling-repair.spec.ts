import { expect, test } from "./fixtures.ts";
import { testCode } from "./print-helpers.ts";
import { CARTON, closeWith, orderItem, priceAndApprove } from "./records.ts";
import { openDialog, openPage, press, rowWith, says } from "./screen.ts";

/**
 * Dies needing repair (Trello card 105): a die flagged Needs repair on Tooling › Dies warns on
 * the order and the job of an item that uses it, shows on Tooling to order › Repairs and on the
 * dashboard, and Repaired clears all of them. Made-up ZZ data only.
 */

test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

test("a die flagged Needs repair warns on its order and job until it is repaired", async ({
  page,
  rpc,
}) => {
  const code = testCode();
  const dieNumber = `ZZ-${testCode("", 6)}`;
  await rpc.createCustomer({ code, name: `ZZ Repair ${code}` });
  await rpc.createTooling({ kind: "die", number: dieNumber, description: "ZZ tray die" });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ die-cut tray",
    ...CARTON,
    dieCut: true,
    dieRef: dieNumber,
  });
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  const { order, line } = await orderItem(rpc, spec.specNo, 1000, { price: 1.5, dueIn: 10 });

  // Flag it on Tooling › Dies.
  await openPage(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(dieNumber);
  const row = rowWith(page, dieNumber);
  // Needs repair is in the die's Edit dialog, so the list keeps its width.
  await press(row, "Edit", { timeout: 30_000 });
  const flag = await openDialog(page, `${dieNumber} needs repair`, `Die ${dieNumber} needs repair`);
  await flag.getByLabel("What needs repairing").fill("Rule broken on the back panel");
  await closeWith(flag, "Flag for repair");
  await says(row.getByTestId("tooling-needs-repair"), "Rule broken on the back panel");
  await expect(row.getByRole("button", { name: `${dieNumber} repaired` })).toBeVisible();
  await page.getByRole("checkbox", { name: "Needs repair" }).click();
  await expect(page).toHaveURL(/repair=true/);
  await expect(row).toBeVisible();

  // The order warns about it.
  const warning = `Die ${dieNumber} needs repair: Rule broken on the back panel`;
  await page.goto(`/orders/${order.orderNo}`);
  await expect(page.getByTestId("tooling-repair-notice")).toContainText(warning);

  // So does its job, on its page and its badges.
  if (line.worksOrderNo !== null) {
    await page.goto(`/production/${line.worksOrderNo}`);
    await expect(page.getByTestId("tooling-repair-notice")).toContainText(warning);
  }

  // The dashboard counts it, and opens Tooling to order › Repairs.
  await rpc.setMyDashboard({ dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  await page
    .getByRole("list", { name: "Waiting on you" })
    .getByRole("link", { name: /^Tooling to repair: [1-9]/ })
    .click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/tooling\/to-order\?state=repairs/);
  const repair = rowWith(page, dieNumber);
  await says(repair, "Rule broken on the back panel", String(order.orderNo));
  await expect(
    repair.getByRole("button", { name: `Create repair PO for Die ${dieNumber}` }),
  ).toBeVisible();

  // Repaired clears it.
  const done = await openDialog(repair, `${dieNumber} repaired`, `Die ${dieNumber} repaired?`);
  await done.getByLabel("What was done").fill("Rule replaced in-house");
  await closeWith(done, "Repaired");
  await expect(rowWith(page, dieNumber)).toHaveCount(0);

  await page.goto("/tooling/dies");
  await page.getByLabel("Search").fill(dieNumber);
  const after = rowWith(page, dieNumber);
  await expect(after).toContainText("Good");
  await expect(after.getByTestId("tooling-needs-repair")).toHaveCount(0);
  await expect(after.getByRole("button", { name: `${dieNumber} repaired` })).toHaveCount(0);
});
