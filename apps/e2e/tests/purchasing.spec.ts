import type { Locator } from "@playwright/test";
import { newSupplier, openPurchaseOrders, openReceipt, sundryPo } from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, press, rowWith, says, shows } from "./screen.ts";
import { showEveryColumn } from "./table-helpers.ts";

/** A PO to a supplier of its own: 10 at $20, due two days ago, and 4 at $5, due in ten. */
const createOrder = (rpc: Rpc) =>
  sundryPo(rpc, [
    { description: "ZZ stretch wrap", quantity: 10, price: 20, dueOn: businessDaysFromToday(-2) },
    { description: "ZZ pallet labels", quantity: 4, price: 5, dueOn: businessDaysFromToday(10) },
  ]);

/** The quantity box of a receipt's line. */
const received = (dialog: Locator, line: number) =>
  dialog.getByLabel(`Quantity received for line ${line}`);

test("lists purchase orders and opens one", async ({ page, rpc }) => {
  const { code, poNo } = await createOrder(rpc);

  const search = await openPurchaseOrders(page);
  await expect(page.getByRole("heading", { level: 1, name: "Purchase orders" })).toBeVisible();
  const tiles = ["Open purchase orders", "Value on order", "Due this week", "Overdue lines"];
  for (const label of tiles) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }

  await search.fill(code);
  const row = rowWith(page, String(poNo));
  await says(row, "Open", "late", "$220.00");
  await row.click();

  await expect(page).toHaveURL(new RegExp(`/purchasing/${poNo}$`));
  await expect(page.getByRole("heading", { name: `PO ${poNo}` })).toBeVisible();
  await shows(page, "ZZ stretch wrap", "Nothing received yet");
});

test("the overdue tile counts the lines its link opens", async ({ page, rpc }) => {
  test.slow();
  await createOrder(rpc);
  // Other tests order and receive too: try again when one did between the two readings.
  await expect(async () => {
    await page.goto("/purchasing");
    const tile = page.locator("section").filter({
      has: page.getByText("Overdue lines", { exact: true }),
    });
    const link = tile.getByRole("link", { name: /chase suppliers/ });
    await expect(link).toBeVisible();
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

test("receives goods against a purchase order", async ({ page, rpc }) => {
  const { poNo } = await createOrder(rpc);

  const dialog = await openReceipt(page, poNo);

  // Nothing is taken as arrived until somebody says so.
  await dialog.getByLabel("Supplier advice note").fill("ZZ-ADV-E2E");
  await expect(received(dialog, 1)).toHaveValue("");
  await expect(dialog.getByText("Nothing to receive yet")).toBeVisible();

  // All of line 1, none of line 2.
  await press(dialog, "Receive all");
  await expect(received(dialog, 1)).toHaveValue("10");
  await received(dialog, 2).fill("");
  await expect(dialog.getByText("1 of 2 lines on this receipt")).toBeVisible();
  await closeWith(dialog, "Book receipt");
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();
  await showEveryColumn(page);
  await expect(page.getByRole("table", { name: "Receipts" })).toContainText("ZZ-ADV-E2E");
  // What came in waits for the supplier's invoice.
  await expect(page.getByRole("status", { name: "Next step" })).toContainText(
    "aren't matched to the supplier's invoice yet",
  );
  await expect(page.getByText("Part received").first()).toBeVisible();
  await expect(rowWith(page, "ZZ stretch wrap")).toContainText("Complete");
});

test("warns about over-receipts, refuses beyond 10% and flags follow-ups", async ({
  page,
  rpc,
}) => {
  const { poNo } = await createOrder(rpc);

  const dialog = await openReceipt(page, poNo);
  const line1 = received(dialog, 1);
  const line2 = received(dialog, 2);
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
  await press(warning, "Receive the extra");
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();

  const followUps = page.getByRole("table", { name: "Supplier follow-ups" });
  await says(rowWith(followUps, /Over-received\s*1 pcs/), "Ask supplier for credit");

  // Line 2 closed half short with some damage: two more flags.
  await press(page, "Receive goods");
  await expect(dialog).toBeVisible();
  await line2.fill("2");
  await dialog.getByLabel("Close line 2").click();
  await fillIn(dialog, {
    "Damaged quantity on line 2": "1",
    "Damage note for line 2": "ZZ torn labels",
  });
  await expect(dialog.getByText(/Closing 2 pcs short/)).toBeVisible();
  await closeWith(dialog, "Book receipt");

  const sendRest = rowWith(followUps, /Short\s*2 pcs/);
  await expect(sendRest).toContainText("Ask supplier to send the rest");
  await says(rowWith(followUps, "ZZ torn labels"), /Damaged\s*1 pcs/);
  await expect(page.getByText("3 follow-ups")).toBeVisible();

  // Clearing it records who cleared it.
  const clear = await openDialog(sendRest, /^Clear/, "Clear follow-up");
  await clear.getByLabel("How it was resolved").fill("ZZ rest arriving Friday");
  await closeWith(clear, "Clear follow-up");
  await expect(sendRest).toContainText(/\w on \d\d\/\d\d\/\d\d/);
  await expect(sendRest.getByRole("button", { name: /^Clear/ })).toHaveCount(0);
  await expect(sendRest).toContainText("ZZ rest arriving Friday");
  await expect(page.getByText("2 follow-ups")).toBeVisible();
});

test("holds goods-in to the supplier's own shipping tolerance", async ({ page, rpc }) => {
  const { poNo } = await sundryPo(
    rpc,
    [{ description: "ZZ corner boards", quantity: 100, price: 1 }],
    { boardTolerancePct: 5 },
  );

  const dialog = await openReceipt(page, poNo);
  await expect(dialog).toContainText("Up to 5% over");
  const line = received(dialog, 1);
  // 106 is within the default 10% but beyond this supplier's 5%.
  await line.fill("106");
  await expect(dialog.getByText(/More than 5% over .* this will be refused/)).toBeVisible();
  await line.fill("105");
  await expect(dialog.getByText(/Allowed up to 5% over/)).toBeVisible();
});

test("explains an unknown purchase order", async ({ page }) => {
  await page.goto("/purchasing/9999999");
  await expect(page.getByText("Purchase order 9999999 not found")).toBeVisible();
});

test("a PO and a line nobody has priced say No price, not $0.00", async ({ page, rpc }) => {
  const { code } = await newSupplier(rpc);
  const raise = async (prices: ReadonlyArray<number>) => {
    const { poNo } = await rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode: code,
      lines: prices.map((price, i) => ({
        description: `ZZ tape ${i + 1}`,
        quantity: 10,
        price,
        dueOn: businessDaysFromToday(5),
      })),
    });
    return poNo;
  };
  const none = await raise([0]);
  const some = await raise([20, 0]);
  const row = (text: string | number) => rowWith(page, String(text));

  await (await openPurchaseOrders(page)).fill(code);
  await expect(row(none)).toContainText("No price");
  await expect(row(none)).not.toContainText("$0.00");
  await expect(row(some)).toContainText("$200.00 + 1 with no price");

  await page.goto(`/po-lines?supplier=${code}`);
  await expect(row(none)).toContainText("ZZ tape 1");
  await showEveryColumn(page);
  // Nothing has come yet, which is $0.00 whatever the price.
  await expect(row(none).getByText("No price")).toHaveCount(2);
  await expect(row("ZZ tape 1").filter({ hasText: String(some) })).toContainText("$200.00");

  // The PO's own page says the same.
  await page.goto(`/purchasing/${some}`);
  await expect(row("ZZ tape 2")).toContainText("No price");
  await expect(row("ZZ tape 1")).toContainText("20.00 / each");
  await expect(page.getByText("1 line with no price left out")).toBeVisible();
  await page.goto(`/purchasing/${none}`);
  await expect(row("ZZ tape 1")).toContainText("No price");
  await expect(page.getByText("No price for what is to come")).toBeVisible();
});
