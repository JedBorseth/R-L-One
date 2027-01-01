import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { showEveryColumn } from "./table-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up supplier code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZP${Date.now().toString(36).slice(-3)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

/** A made-up supplier with a two-line sundry purchase order. */
async function createOrder(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Sundries ${code}` });
  const order = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: code,
    lines: [
      {
        description: "ZZ stretch wrap",
        quantity: 10,
        unitCode: "EAC",
        price: 20,
        dueOn: businessDaysFromToday(-2),
      },
      {
        description: "ZZ pallet labels",
        quantity: 4,
        unitCode: "EAC",
        price: 5,
        dueOn: businessDaysFromToday(10),
      },
    ],
  });
  return { code, poNo: order.poNo };
}

test("lists purchase orders and opens one", async ({ page, request }) => {
  const { code, poNo } = await createOrder(request);

  await page.goto("/purchasing");
  await expect(page.getByRole("heading", { name: "Purchase orders", level: 1 })).toBeVisible();
  const search = page.getByPlaceholder("Search PO, supplier, job, grade, size…");
  await expect(search).toBeVisible({ timeout: 30_000 });
  for (const label of [
    "Open purchase orders",
    "Value on order",
    "Due this week",
    "Overdue lines",
  ]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }

  await search.fill(code);
  const row = page.getByRole("row").filter({ hasText: String(poNo) });
  await expect(row).toContainText("Open");
  await expect(row).toContainText("late");
  await expect(row).toContainText("$220.00");
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/purchasing/${poNo}$`));
  await expect(page.getByRole("heading", { name: `PO ${poNo}` })).toBeVisible();
  await expect(page.getByText("ZZ stretch wrap")).toBeVisible();
  await expect(page.getByText("Nothing received yet")).toBeVisible();
});

test("the overdue tile counts the lines its link opens", async ({ page, request }) => {
  test.slow();
  await createOrder(request);
  // Other tests order and receive too: try again when one did between the two readings.
  await expect(async () => {
    await page.goto("/purchasing");
    const tile = page.locator("section").filter({
      has: page.getByText("Overdue lines", { exact: true }),
    });
    const link = tile.getByRole("link", { name: /chase suppliers/ });
    await expect(link).toBeVisible({ timeout: 30_000 });
    const shown = /Overdue lines\s*([\d,]+)/
      .exec((await tile.textContent()) ?? "")?.[1]
      ?.replace(",", "");
    await link.click();
    await expect(page.getByTestId("chase-totals")).toHaveText(
      new RegExp(`^${shown} lines? · ${shown} overdue$`),
      { timeout: 10_000 },
    );
  }).toPass({ timeout: 120_000 });
});

test("receives goods against a purchase order", async ({ page, request }) => {
  const { poNo } = await createOrder(request);

  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog).toBeVisible();

  // Nothing is taken as arrived until somebody says so.
  await dialog.getByLabel("Supplier advice note").fill("ZZ-ADV-E2E");
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("");
  await expect(dialog.getByText("Nothing to receive yet")).toBeVisible();

  // All of line 1, none of line 2.
  await dialog.getByRole("button", { name: "Receive all" }).click();
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("10");
  await dialog.getByLabel("Quantity received for line 2").fill("");
  await expect(dialog.getByText("1 of 2 lines on this receipt")).toBeVisible();
  await dialog.getByRole("button", { name: "Book receipt" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();
  await showEveryColumn(page);
  await expect(page.getByRole("table", { name: "Receipts" })).toContainText("ZZ-ADV-E2E");
  // What came in waits for the supplier's invoice.
  await expect(page.getByRole("status", { name: "Next step" })).toContainText(
    "aren't matched to the supplier's invoice yet",
  );
  await expect(page.getByText("Part received").first()).toBeVisible();
  const line1 = page.getByRole("row").filter({ hasText: "ZZ stretch wrap" });
  await expect(line1).toContainText("Complete");
});

test("warns about over-receipts, refuses beyond 10% and flags follow-ups", async ({
  page,
  request,
}) => {
  const { poNo } = await createOrder(request);

  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog).toBeVisible();
  const line1 = dialog.getByLabel("Quantity received for line 1");
  const line2 = dialog.getByLabel("Quantity received for line 2");
  const book = dialog.getByRole("button", { name: "Book receipt" });

  // 12 against 10 ordered is beyond the 10% tolerance: the server refuses it.
  await line1.fill("12");
  await line2.fill("");
  await expect(dialog.getByText(/More than 10% over .* this will be refused/)).toBeVisible();
  await book.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Refused: Line 1: 12 in total is more than 10% over the 10 ordered",
  );

  // 11 is within it: a warning first, then it books once confirmed.
  await line1.fill("11");
  await expect(dialog.getByText(/1 pcs over the order\. Allowed up to 10% over/)).toBeVisible();
  await book.click();
  const warning = dialog.getByRole("alert").filter({ hasText: "More than ordered" });
  await expect(warning).toContainText("Line 1: 1 pcs over the order");
  await warning.getByRole("button", { name: "Receive the extra" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();

  const followUps = page.getByRole("table", { name: "Supplier follow-ups" });
  const credit = followUps.getByRole("row").filter({ hasText: /Over-received\s*1 pcs/ });
  await expect(credit).toContainText("Ask supplier for credit");

  // Line 2 closed half short with some damage: two more flags.
  await page.getByRole("button", { name: "Receive goods" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Quantity received for line 2").fill("2");
  await dialog.getByLabel("Close line 2").click();
  await dialog.getByLabel("Damaged quantity on line 2").fill("1");
  await dialog.getByLabel("Damage note for line 2").fill("ZZ torn labels");
  await expect(dialog.getByText(/Closing 2 pcs short/)).toBeVisible();
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog).toBeHidden();

  const sendRest = followUps.getByRole("row").filter({ hasText: /Short\s*2 pcs/ });
  await expect(sendRest).toContainText("Ask supplier to send the rest");
  await expect(followUps.getByRole("row").filter({ hasText: "ZZ torn labels" })).toContainText(
    /Damaged\s*1 pcs/,
  );
  await expect(page.getByText("3 follow-ups")).toBeVisible();

  // Clearing it records who cleared it.
  await sendRest.getByRole("button", { name: /^Clear/ }).click();
  const clear = page.getByRole("dialog", { name: "Clear follow-up" });
  await clear.getByLabel("How it was resolved").fill("ZZ rest arriving Friday");
  await clear.getByRole("button", { name: "Clear follow-up" }).click();
  await expect(clear).toBeHidden();
  await expect(sendRest).toContainText(/\w on \d\d\/\d\d\/\d\d/);
  await expect(sendRest.getByRole("button", { name: /^Clear/ })).toHaveCount(0);
  await expect(sendRest).toContainText("ZZ rest arriving Friday");
  await expect(page.getByText("2 follow-ups")).toBeVisible();
});

test("holds goods-in to the supplier's own shipping tolerance", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", {
    code,
    name: `ZZ Tight ${code}`,
    boardTolerancePct: 5,
  });
  const order = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: code,
    lines: [{ description: "ZZ corner boards", quantity: 100, unitCode: "EAC", price: 1 }],
  });

  await page.goto(`/purchasing/${order.poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog).toContainText("Up to 5% over");
  const line = dialog.getByLabel("Quantity received for line 1");
  // 106 is within the default 10% but beyond this supplier's 5%.
  await line.fill("106");
  await expect(dialog.getByText(/More than 5% over .* this will be refused/)).toBeVisible();
  await line.fill("105");
  await expect(dialog.getByText(/Allowed up to 5% over/)).toBeVisible();
});

test("explains an unknown purchase order", async ({ page }) => {
  await page.goto("/purchasing/9999999");
  await expect(page.getByText("Purchase order 9999999 not found")).toBeVisible({
    timeout: 30_000,
  });
});

test("a PO and a line nobody has priced say No price, not $0.00", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Sundries ${code}` });
  const raise = async (prices: ReadonlyArray<number>) => {
    const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
      type: "sundry",
      supplierCode: code,
      lines: prices.map((price, i) => ({
        description: `ZZ tape ${i + 1}`,
        quantity: 10,
        unitCode: "EAC",
        price,
        dueOn: businessDaysFromToday(5),
      })),
    });
    return poNo;
  };
  const none = await raise([0]);
  const some = await raise([20, 0]);
  const row = (text: string | number) => page.getByRole("row").filter({ hasText: String(text) });

  await page.goto("/purchasing");
  await page.getByPlaceholder("Search PO, supplier, job, grade, size…").fill(code);
  await expect(row(none)).toContainText("No price", { timeout: 30_000 });
  await expect(row(none)).not.toContainText("$0.00");
  await expect(row(some)).toContainText("$200.00 + 1 with no price");

  await page.goto(`/po-lines?supplier=${code}`);
  await expect(row(none)).toContainText("ZZ tape 1", { timeout: 30_000 });
  await showEveryColumn(page);
  // Nothing has come yet, which is $0.00 whatever the price.
  await expect(row(none).getByText("No price")).toHaveCount(2);
  await expect(row("ZZ tape 1").filter({ hasText: String(some) })).toContainText("$200.00");

  // The PO's own page says the same.
  await page.goto(`/purchasing/${some}`);
  await expect(row("ZZ tape 2")).toContainText("No price", { timeout: 30_000 });
  await expect(row("ZZ tape 1")).toContainText("20.00 / each");
  await expect(page.getByText("1 line with no price left out")).toBeVisible();
  await page.goto(`/purchasing/${none}`);
  await expect(row("ZZ tape 1")).toContainText("No price", { timeout: 30_000 });
  await expect(page.getByText("No price for what is to come")).toBeVisible();
});
