import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { choose, isRefused, openDialog, press, rowWith } from "./screen.ts";
import { readyToShip } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

const paymentNotice = (page: Page) => page.getByRole("region", { name: "Payment before shipping" });

async function openPayment(page: Page, orderNo: number) {
  const title = `Record a payment on order ${orderNo}`;
  const pay = await openDialog(paymentNotice(page), "Record payment", title, { timeout: 30_000 });
  return { pay, amount: pay.getByLabel("Amount (CAD)") };
}

/** A pro forma customer's order can't ship until its payment is recorded (docs/sales.md). */
test("holds a pro forma customer's first order until the payment is recorded", async ({
  page,
  rpc,
}) => {
  const { code, orderNo } = await readyToShip(rpc);

  // Set on the customer: its first order only.
  await page.goto(`/customers/${code}`);
  const edit = await openDialog(page, "Edit", undefined, { exact: true, timeout: 30_000 });
  await choose(edit, "Credit status", "Pro forma");
  const firstOrders = edit.getByLabel("First orders paid for before shipping");
  await expect(firstOrders).toHaveValue("2");
  await firstOrders.fill("1");
  await closeWith(edit, /^Save/);

  // The next order is on account; this one waits.
  await page.goto(`/orders/new?customer=${code}`);
  await expect(page.getByTestId("account-facts")).toContainText("new orders ship on account");
  await page.goto(`/orders/${orderNo}`);
  const notice = paymentNotice(page);
  await expect(notice).toContainText("Waiting for payment");
  await page.goto(`/despatch?order=${orderNo}`);
  await expect(rowWith(page, code)).toContainText("To be paid");

  await page.goto(`/orders/${orderNo}`);
  const { pay, amount } = await openPayment(page, orderNo);
  // What is due is filled in. Part of it leaves the order held, and says what is short.
  await expect(amount).toHaveValue("1500.00");
  await amount.fill("10");
  await expect(pay).toContainText("$1,490.00 is still short");
  await pay.getByLabel("Reference (optional)").fill("ZZ-CHQ-1");
  await closeWith(pay, "Record payment");
  await expect(notice).toContainText("Part paid: $10.00 of $1,500.00, so $1,490.00 is short");
  await page.goto(`/despatch?order=${orderNo}`);
  await expect(rowWith(page, code)).toContainText("Part paid");

  // The rest: it can ship.
  await page.goto(`/orders/${orderNo}`);
  await press(notice, "Record payment", { timeout: 30_000 });
  await expect(amount).toHaveValue("1490.00");
  await pay.getByLabel("Reference (optional)").fill("ZZ-CHQ-2");
  await closeWith(pay, "Record payment");
  await expect(notice).toBeHidden();
  await expect(rowWith(page, "ZZ-CHQ-2")).toContainText("1,490.00");
  await expect(page.getByRole("link", { name: "Ship this order" })).toBeVisible();
});

test("lets a part paid order ship with a reason, kept with who let it go", async ({
  page,
  rpc,
}) => {
  const { code, orderNo } = await readyToShip(rpc);
  await rpc.updateCustomer({ code, creditStatus: "pro_forma", prepayOrders: null });

  await page.goto(`/orders/${orderNo}`);
  const notice = paymentNotice(page);
  const { pay, amount } = await openPayment(page, orderNo);
  await amount.fill("10");
  await pay.getByRole("checkbox", { name: "Let it ship anyway" }).click();
  await isRefused(pay, "Record and let it ship", "Say in the note why");
  await pay.getByLabel("Note").fill("ZZ rest is on its way by courier");
  await closeWith(pay, "Record and let it ship");
  await expect(notice).toBeHidden();
  await expect(rowWith(page, "ZZ rest is on its way by courier")).toContainText("10.00");
  await expect(page.getByRole("link", { name: "Ship this order" })).toBeVisible();
});
