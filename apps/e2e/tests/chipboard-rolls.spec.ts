import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** Chipboard rolls: bought by the ton, received by weight, stocked for any job. ZZ data only. */

async function newSupplier(request: Parameters<typeof rpc>[0]) {
  const code = testCode(8);
  const name = `ZZ Rolls ${code}`;
  await rpc(request, "createSupplier", { code, name });
  return { code, name };
}

/** Picks an option in a shadcn select found by its label. */
async function choose(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

test("orders a won partition's rolls in one action and receives them by weight", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const customer = await newCustomer(request);
  const supplier = await newSupplier(request);
  // The partition engine starts as chipboard sheeted off the roll.
  const quote = await rpc<{ quoteNo: number; reference: string }>(request, "createQuote", {
    quoteType: "partition",
    customerCode: customer.code,
    title: `ZZ rolls ${testCode()}`,
  });
  await rpc(request, "setQuoteStatus", { quoteNo: quote.quoteNo, status: "won" });

  await page.goto(`/quotes/${quote.quoteNo}?tab=costing`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Rolls to order" }),
  });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  // Each roll shows what the job takes (MSF, lin ft) and what to order (tons, lb).
  await expect(panel.getByText(/MSF/).first()).toBeVisible();
  await expect(panel.getByText(/lin ft/).first()).toBeVisible();
  await expect(panel.getByText(/ t$/).first()).toBeVisible();

  await choose(page, "Roll supplier", `${supplier.name} (${supplier.code})`);
  await panel.getByLabel("Price per ton").fill("900");
  await panel.getByRole("button", { name: "Raise roll PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(page.url().split("/").pop());
  await expect(page.getByRole("heading", { name: `PO ${poNo}` })).toBeVisible();
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText(`quote ${quote.reference}`)).toBeVisible();
  await page.getByRole("tab", { name: "Details" }).click();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const firstLine = page.getByRole("row").filter({ hasText: "roll" }).first();
  await expect(firstLine).toContainText(/lin ft/);
  await expect(firstLine).toContainText("/ t");

  // The quote needs part of a roll and the PO orders just that weight, but rolls arrive
  // whole: two rolls (2,950 lb) land more than 10% over, which rolls may once confirmed.
  const raised = await rpc<{ lines: ReadonlyArray<{ quantity: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  const ordered = raised.lines[0]!.quantity;
  expect(ordered * 1.1).toBeLessThan(2950);

  await page.getByRole("button", { name: "Receive goods" }).click();
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await dialog.getByLabel("Roll weights for line 1").fill("1,480 1470");
  await expect(dialog.getByText(/2 rolls: 1\.475 t · 2,950 lb/)).toBeVisible();
  // Beyond the tolerance is a warning to confirm, never a refusal.
  await expect(
    dialog.getByText(/t over the order, more than 10%\. Whole rolls are taken in/),
  ).toBeVisible();
  await expect(dialog.getByText(/will be refused/)).toBeHidden();
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  const warning = dialog.getByRole("alert").filter({ hasText: "More than ordered" });
  await expect(warning).toContainText(/Line 1: [\d.]+ t over the order, more than 10%/);
  await warning.getByRole("button", { name: "Receive the extra" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();

  // The extra stays on the PO line as a follow-up, in tons.
  const followUps = page.getByRole("table", { name: "Supplier follow-ups" });
  await expect(
    followUps.getByRole("row").filter({ hasText: /Over-received\s*[\d.]+ t/ }),
  ).toContainText("more than the 10% tolerance (whole rolls)");

  // The rolls are in general stock, shown in tons, MSF and linear feet.
  const order = await rpc<{ lines: ReadonlyArray<{ partId: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  await page.goto(`/stock/${order.lines[0]!.partId}`);
  await expect(page.getByText("Roll width")).toBeVisible({ timeout: 30_000 });
  // Each roll weighed in is its own pallet; every quantity shows tons, lb, MSF and lin ft.
  await expect(page.getByRole("row").filter({ hasText: "1,480 lb" }).first()).toContainText(
    "0.740 t",
  );
  await expect(page.getByRole("row").filter({ hasText: "1,470 lb" }).first()).toContainText(
    /0\.735 t.*MSF.*lin ft/,
  );
  await expect(
    page.getByText(/[\d.]+ t · [\d,]+ lb · [\d.,]+ MSF · [\d,]+ lin ft/).first(),
  ).toBeVisible();
});

test("raises a roll PO for stock from purchasing", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const grade = `ZZ chip ${testCode(6)}`;
  const roll = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "roll",
    grade,
    rollWidthIn: 42,
    lbPerMsf: 100,
  });

  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "New roll PO" }).click();
  const dialog = page.getByRole("dialog", { name: "New roll PO" });
  await expect(dialog).toBeVisible();
  await choose(page, "Supplier", `${supplier.name} (${supplier.code})`);
  await choose(
    page,
    "Roll on line 1",
    new RegExp(roll.partNo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await dialog.getByLabel("Quantity on line 1").fill("2");
  await dialog.getByLabel("Price per ton on line 1").fill("800");
  // 2 t = 4,000 lb = 40 MSF at 100 lb/MSF; 40,000 ft² off a 42" (3.5 ft) roll = 11,429 lin ft.
  await expect(
    dialog.getByText("2.000 t · 4,000 lb · 40 MSF · 11,429 lin ft", { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByText("Order value $1,600.00")).toBeVisible();
  await dialog.getByRole("button", { name: "Raise roll PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page.getByRole("row").filter({ hasText: roll.partNo });
  await expect(line).toContainText("2.000 t");
  await expect(line).toContainText("11,429 lin ft");
  await expect(line).toContainText("$1,600.00");
});
