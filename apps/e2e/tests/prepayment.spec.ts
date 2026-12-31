import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A pro forma customer's order can't ship until its payment is recorded (docs/sales.md). */
test("holds a pro forma customer's first order until the payment is recorded", async ({
  page,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });

  // Set on the customer: its first order only.
  await page.goto(`/customers/${code}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const edit = page.getByRole("dialog");
  await edit.getByRole("combobox", { name: "Credit status" }).click();
  await page.getByRole("option", { name: "Pro forma" }).click();
  const firstOrders = edit.getByLabel("First orders paid for before shipping");
  await expect(firstOrders).toHaveValue("2");
  await firstOrders.fill("1");
  await edit.getByRole("button", { name: /^Save/ }).click();
  await expect(edit).toBeHidden();

  // The next order is on account; this one waits.
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toContainText("new orders ship on account", {
    timeout: 30_000,
  });
  await page.goto(`/orders/${orderNo}`);
  const notice = page.getByRole("region", { name: "Payment before shipping" });
  await expect(notice).toContainText("Waiting for payment", { timeout: 30_000 });
  await page.goto(`/despatch?order=${orderNo}`);
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText("To be paid", {
    timeout: 30_000,
  });

  await page.goto(`/orders/${orderNo}`);
  await notice.getByRole("button", { name: "Record payment" }).click({ timeout: 30_000 });
  const pay = page.getByRole("dialog", { name: `Record a payment on order ${orderNo}` });
  // What is due is filled in. Part of it leaves the order held, and says what is short.
  await expect(pay.getByLabel("Amount (CAD)")).toHaveValue("1500.00");
  await pay.getByLabel("Amount (CAD)").fill("10");
  await expect(pay).toContainText("$1,490.00 is still short");
  await pay.getByLabel("Reference (optional)").fill("ZZ-CHQ-1");
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(pay).toBeHidden();
  await expect(notice).toContainText("Part paid: $10.00 of $1,500.00, so $1,490.00 is short");
  await page.goto(`/despatch?order=${orderNo}`);
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText("Part paid", {
    timeout: 30_000,
  });

  // The rest: it can ship.
  await page.goto(`/orders/${orderNo}`);
  await notice.getByRole("button", { name: "Record payment" }).click({ timeout: 30_000 });
  await expect(pay.getByLabel("Amount (CAD)")).toHaveValue("1490.00");
  await pay.getByLabel("Reference (optional)").fill("ZZ-CHQ-2");
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(pay).toBeHidden();
  await expect(notice).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "ZZ-CHQ-2" })).toContainText("1,490.00");
  await expect(page.getByRole("link", { name: "Ship this order" })).toBeVisible();
});

test("lets a part paid order ship with a reason, kept with who let it go", async ({
  page,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  await rpc(request, "updateCustomer", { code, creditStatus: "pro_forma", prepayOrders: null });

  await page.goto(`/orders/${orderNo}`);
  const notice = page.getByRole("region", { name: "Payment before shipping" });
  await notice.getByRole("button", { name: "Record payment" }).click({ timeout: 30_000 });
  const pay = page.getByRole("dialog", { name: `Record a payment on order ${orderNo}` });
  await pay.getByLabel("Amount (CAD)").fill("10");
  await pay.getByRole("checkbox", { name: "Let it ship anyway" }).click();
  await pay.getByRole("button", { name: "Record and let it ship" }).click();
  await expect(pay.getByRole("alert")).toContainText("Say in the note why");
  await pay.getByLabel("Note").fill("ZZ rest is on its way by courier");
  await pay.getByRole("button", { name: "Record and let it ship" }).click();
  await expect(pay).toBeHidden();
  await expect(notice).toBeHidden();
  await expect(
    page.getByRole("row").filter({ hasText: "ZZ rest is on its way by courier" }),
  ).toContainText("10.00");
  await expect(page.getByRole("link", { name: "Ship this order" })).toBeVisible();
});
