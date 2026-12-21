import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The order, job and shipping screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A record says what usually comes next, with a button that goes there (docs/ui.md). */
test("ships an order from its job, with its lines already picked", async ({ page, request }) => {
  const { code, orderNo, woNo } = await newJob(request);
  const next = page.getByRole("status", { name: "Next step" });

  // Just entered: the acknowledgement comes first.
  await page.goto(`/orders/${orderNo}`);
  await expect(next).toContainText("hasn't been sent an acknowledgement", { timeout: 30_000 });
  await expect(next.getByRole("link", { name: "Send acknowledgement" })).toBeVisible();

  // With stock on a pallet, shipping does, on the order and on its job.
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  await page.reload();
  await expect(next).toContainText("1,000 ready to ship", { timeout: 30_000 });
  await page.goto(`/production/${woNo}`);
  await expect(next).toContainText("1,000 ready to ship", { timeout: 30_000 });
  await next.getByRole("link", { name: "Ship this order" }).click();

  // Shipping lists only this order, already ticked.
  await expect(page).toHaveURL(new RegExp(`/despatch\\?order=${orderNo}$`));
  await expect(page.getByRole("checkbox", { name: `Select line ${orderNo}/1` })).toBeChecked({
    timeout: 30_000,
  });
  await expect(page.getByRole("checkbox", { name: /^Select line/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const confirm = page.getByRole("dialog", { name: "Create BOL" });
  await expect(confirm).toContainText(code);
  await confirm.getByRole("button", { name: "Ship and invoice" }).click();

  // The BOL links to its invoice, and "Ship another" goes back to everything.
  const note = page.getByRole("dialog", { name: /^BOL \d+$/ });
  await expect(note.getByRole("link", { name: /^\d+$/ })).toHaveAttribute(
    "href",
    /\/invoices\/\d+$/,
  );
  await note.getByRole("button", { name: "Ship another" }).click();
  await expect(note).toBeHidden();
  await expect(page).toHaveURL(/\/despatch$/);

  // Nothing is left to ship, so the order's next step is its invoice.
  await page.goto(`/orders/${orderNo}`);
  await expect(next).toContainText("is waiting to be issued", { timeout: 30_000 });
  await next.getByRole("link", { name: "Open invoice" }).click();
  await expect(page).toHaveURL(/\/invoices\/\d+$/);
});
