import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

/**
 * Dies needing repair (Trello card 105): a die flagged Needs repair on Tooling › Dies warns on
 * the order and the job of an item that uses it, shows on Tooling to order › Repairs and on the
 * dashboard, and Repaired clears all of them. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

interface Created {
  readonly order: { readonly orderNo: number };
  readonly line: { readonly worksOrderNo: number | null };
}

test("a die flagged Needs repair warns on its order and job until it is repaired", async ({
  page,
  request,
}) => {
  const code = testCode();
  const dieNumber = `ZZ-${testCode("", 6)}`;
  await rpc(request, "createCustomer", { code, name: `ZZ Repair ${code}` });
  await rpc(request, "createTooling", {
    kind: "die",
    number: dieNumber,
    description: "ZZ tray die",
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ die-cut tray",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    dieCut: true,
    dieRef: dieNumber,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { order, line } = await rpc<Created>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });

  // Flag it on Tooling › Dies.
  await page.goto("/tooling/dies");
  await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible();
  await page.getByLabel("Search").fill(dieNumber);
  const row = page.getByRole("row").filter({ hasText: dieNumber });
  // Needs repair is in the die's Edit dialog, so the list keeps its width.
  await row.getByRole("button", { name: "Edit" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: `${dieNumber} needs repair` }).click();
  const flag = page.getByRole("dialog", { name: `Die ${dieNumber} needs repair` });
  await flag.getByLabel("What needs repairing").fill("Rule broken on the back panel");
  await flag.getByRole("button", { name: "Flag for repair" }).click();
  await expect(flag).toBeHidden();
  await expect(row.getByTestId("tooling-needs-repair")).toContainText(
    "Rule broken on the back panel",
  );
  await expect(row.getByRole("button", { name: `${dieNumber} repaired` })).toBeVisible();
  await page.getByRole("checkbox", { name: "Needs repair" }).click();
  await expect(page).toHaveURL(/repair=true/);
  await expect(row).toBeVisible();

  // The order warns about it.
  const warning = `Die ${dieNumber} needs repair: Rule broken on the back panel`;
  await page.goto(`/orders/${order.orderNo}`);
  await expect(page.getByTestId("tooling-repair-notice")).toContainText(warning, {
    timeout: 30_000,
  });

  // So does its job, on its page and its badges.
  if (line.worksOrderNo !== null) {
    await page.goto(`/production/${line.worksOrderNo}`);
    await expect(page.getByTestId("tooling-repair-notice")).toContainText(warning, {
      timeout: 30_000,
    });
  }

  // The dashboard counts it, and opens Tooling to order › Repairs.
  await rpc(request, "setMyDashboard", { dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  await page
    .getByRole("list", { name: "Waiting on you" })
    .getByRole("link", { name: /^Tooling to repair: [1-9]/ })
    .click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/tooling\/to-order\?state=repairs/);
  const repair = page.getByRole("row").filter({ hasText: dieNumber });
  await expect(repair).toContainText("Rule broken on the back panel", { timeout: 30_000 });
  await expect(repair).toContainText(String(order.orderNo));
  await expect(
    repair.getByRole("button", { name: `Create repair PO for Die ${dieNumber}` }),
  ).toBeVisible();

  // Repaired clears it everywhere.
  await repair.getByRole("button", { name: `${dieNumber} repaired` }).click();
  const done = page.getByRole("dialog", { name: `Die ${dieNumber} repaired?` });
  await done.getByLabel("What was done").fill("Rule replaced in-house");
  await done.getByRole("button", { name: "Repaired" }).click();
  await expect(done).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: dieNumber })).toHaveCount(0);

  await page.goto(`/orders/${order.orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("tooling-repair-notice")).toHaveCount(0);

  await page.goto("/tooling/dies");
  await page.getByLabel("Search").fill(dieNumber);
  const after = page.getByRole("row").filter({ hasText: dieNumber });
  await expect(after).toContainText("Good", { timeout: 30_000 });
  await expect(after.getByTestId("tooling-needs-repair")).toHaveCount(0);
  await expect(after.getByRole("button", { name: `${dieNumber} repaired` })).toHaveCount(0);
});
