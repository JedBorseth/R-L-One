import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The item's quoted price history: rows the quote-letter importer writes straight into
 * `spec_price_history`, seeded here with SQL, and the customer's increases since the latest
 * date. Made-up ZZ data only.
 */
test("the item shows its quoted price history and the increases since", async ({
  page,
  browser,
  request,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Price History ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ quoted carton",
  });
  const bare = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ never quoted",
  });

  // Quoted at 13.115 a year ago, then 14.689 (+12%) a hundred days ago, plus a USD break.
  await sql(
    `INSERT INTO spec_price_history (spec_id, priced_on, quantity, price, currency_code,
                                     increase_pct, source)
     SELECT s.id, current_date + v.offset_days, v.quantity, v.price, v.currency, v.pct,
            'ZZ quote letter.xlsx'
     FROM specs s,
          (VALUES (-365, 50, 13.115, 'CAD', NULL::numeric),
                  (-100, 50, 14.689, 'CAD', 12),
                  (-100, 100, 9.5, 'USD', 12)) AS v(offset_days, quantity, price, currency, pct)
     WHERE s.item_no = $1`,
    [spec.specNo],
  );
  // One customer increase of 5% since.
  await sql(
    `WITH pi AS (
       INSERT INTO price_increases (kind, name, status, effective_date, default_pct)
       VALUES ('customer', 'ZZ rise', 'applied', current_date - 10, 0) RETURNING id)
     INSERT INTO price_increase_customers (increase_id, customer_code, pct)
     SELECT id, $1, 5 FROM pi`,
    [code],
  );

  await page.goto(`/specs/${spec.specNo}`);
  const history = page.locator("section", {
    has: page.getByRole("heading", { name: "Price history" }),
  });
  await expect(history.getByRole("table", { name: "Price history" })).toBeVisible({
    timeout: 20_000,
  });
  // Newest first; a USD price shows its Canadian figure too.
  const rows = history.getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText(/\$9\.500 USD \(\$[\d.]+ CAD\) ea/);
  await expect(rows.nth(1)).toContainText("+12%");
  await expect(rows.nth(3)).toContainText("$13.115 ea");
  await expect(rows.nth(3)).toContainText("ZZ quote letter.xlsx");
  const note = history.getByRole("note", { name: "Last priced" });
  await expect(note).toContainText("1 increase since (+5%)");
  await expect(note).toContainText("$15.423 ea at 50");
  await expect(note).toContainText(/\$9\.975 USD \(\$[\d.]+ CAD\) ea at 100/);

  // An item never quoted has no section.
  await page.goto(`/specs/${bare.specNo}`);
  await expect(page.getByRole("heading", { name: "Price breaks" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("heading", { name: "Price history" })).toHaveCount(0);

  // Staff who don't see prices get the dates and quantities only.
  const shopfloor = await pageAs(browser, ["shopfloor"]);
  try {
    await shopfloor.goto(`/specs/${spec.specNo}`);
    const theirs = shopfloor.locator("section", {
      has: shopfloor.getByRole("heading", { name: "Price history" }),
    });
    await expect(theirs.getByRole("table", { name: "Price history" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(theirs.getByRole("columnheader", { name: "Price" })).toHaveCount(0);
    await expect(theirs.getByText("$14.689")).toHaveCount(0);
    await expect(theirs.getByRole("note", { name: "Last priced" })).not.toContainText("increase");
  } finally {
    await shopfloor.context().close();
  }
});
