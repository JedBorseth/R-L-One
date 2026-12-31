import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 900 } });
// The page loads two lists; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A made-up customer with one part priced in two bands. */
async function newPriceList(request: Parameters<typeof rpc>[0], unitCode = "EAC") {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Prices ${code}` });
  const partNo = `ZZE2E-${testCode(8)}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e shipper",
    unitCode,
  });
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId: part.id,
    customerPartNo: `CP-${code}`,
    description: "ZZ e2e shipper",
    bands: [
      { fromQty: 0, priceEach: 2 },
      { fromQty: 1000, priceEach: 1.5 },
    ],
    reason: "ZZ first prices",
  });
  return { code, partNo, partId: part.id };
}

/** The price list's row (history rows name the same part, but have no Edit prices action). */
const priceListRow = (page: Page, code: string) =>
  page
    .getByRole("row")
    .filter({ hasText: `CP-${code}` })
    .filter({ has: page.getByRole("button", { name: /^Edit prices for / }) });

/** Price history rows with this reason. */
const changes = (page: Page, reason: string) => page.getByRole("row").filter({ hasText: reason });

async function openPrices(page: Page, code: string) {
  await page.goto(`/prices?customer=${code}`);
  await expect(page.getByRole("heading", { name: "Customer prices", level: 1 })).toBeVisible();
}

test("edits a customer's price bands and records why in the history", async ({ page, request }) => {
  const { code, partNo } = await newPriceList(request);
  await openPrices(page, code);

  const row = priceListRow(page, code);
  await expect(row).toContainText("from 1,000: $1.50", { timeout: 30_000 });
  await row.getByRole("button", { name: `Edit prices for ${partNo}` }).click();

  const dialog = page.getByRole("dialog", { name: `Edit prices for ${partNo}` });
  await expect(dialog.getByLabel("From quantity, band 2")).toHaveValue("1000");

  // A reason is required before the prices can be saved.
  await dialog.getByLabel("Price each, band 2").fill("1.35");
  await dialog.getByRole("button", { name: "Add band" }).click();
  await dialog.getByLabel("From quantity, band 3").fill("5000");
  await dialog.getByLabel("Price each, band 3").fill("1.2");
  // Two bands cannot start at the same quantity.
  await dialog.getByLabel("From quantity, band 3").fill("1000");
  await expect(dialog.getByRole("alert")).toContainText(
    "Each band needs a different starting quantity",
  );
  await dialog.getByLabel("From quantity, band 3").fill("5000");
  await expect(dialog.getByRole("alert")).toBeHidden();
  await dialog.getByLabel("Reason").fill("ZZ annual review");
  await dialog.getByRole("button", { name: "Save prices" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Prices saved for ${partNo}`)).toBeVisible();

  // The list shows the new bands at once.
  await expect(row).toContainText("from 1,000: $1.35");
  await expect(row).toContainText("from 5,000: $1.20");

  // Each changed band is in the history with the reason.
  const changed = changes(page, "ZZ annual review");
  await expect(changed).toHaveCount(2);
  await expect(changed.filter({ hasText: "1,000" })).toContainText("1.50");
  await expect(changed.filter({ hasText: "1,000" })).toContainText("1.35");
  await expect(changed.filter({ hasText: "5,000" })).toContainText("1.20");
  await expect(changes(page, "ZZ first prices")).toHaveCount(2);
});

test("finds a price list by what the customer calls the part, with the customer's name", async ({
  page,
  request,
}) => {
  const { code } = await newPriceList(request);
  await page.goto("/prices");
  await page.getByLabel("Search", { exact: true }).fill(`cp-${code.toLowerCase()}`);
  const row = priceListRow(page, code);
  await expect(row).toContainText("from 1,000: $1.50", { timeout: 30_000 });
  await expect(row.getByRole("link", { name: new RegExp(`^${code} ZZ `) })).toHaveAttribute(
    "href",
    `/customers/${code}`,
  );
});

test("edits prices from the customer's record", async ({ page, request }) => {
  const { code, partNo } = await newPriceList(request);
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: "Prices" }).click({ timeout: 30_000 });

  const row = priceListRow(page, code);
  await expect(row).toContainText("from 0: $2.00");
  await row.getByRole("button", { name: `Edit prices for ${partNo}` }).click();

  const dialog = page.getByRole("dialog", { name: `Edit prices for ${partNo}` });
  await dialog.getByRole("button", { name: "Remove band 2" }).click();
  await dialog.getByLabel("Live").uncheck();
  await dialog.getByLabel("Reason").fill("ZZ single price");
  await dialog.getByRole("button", { name: "Save prices" }).click();
  await expect(dialog).toBeHidden();

  // The tab lists inactive lists too.
  await expect(row).not.toContainText("from 1,000");
  await expect(row).toContainText("Inactive");
  await expect(changes(page, "ZZ single price")).toHaveCount(1);
});

test("on a phone a price list's buttons fit on the screen", async ({ page, request }) => {
  const { code, partNo } = await newPriceList(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/customers/${code}?tab=prices`);
  const edit = page.getByRole("button", { name: `Edit prices for ${partNo}` });
  await edit.scrollIntoViewIfNeeded({ timeout: 30_000 });
  await expect(edit).toBeInViewport({ ratio: 1 });
});

test("on a phone the prices fit the screen, and the exported file keeps every column", async ({
  page,
  request,
}) => {
  const { code, partNo } = await newPriceList(request);
  // A price that waits, with its date, is the longest a band gets.
  const { id } = await rpc<{ id: number }>(request, "savePriceIncrease", {
    kind: "customer",
    name: `ZZ phone ${code}`,
    effectiveDate: "2098-06-01",
    defaultPct: 10,
    customers: [{ customerCode: code, pct: 10, reason: "" }],
  });
  await rpc(request, "applyPriceIncrease", { id });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPrices(page, code);
    const row = priceListRow(page, code);
    await expect(row).toContainText(/from 1,000: \$1\.50+ \(\$1\.650* from 06\/01\/98\)/, {
      timeout: 30_000,
    });
    await expect(row).toContainText(`ZZ Prices ${code}`);
    await expect(changes(page, "ZZ first prices").first()).toBeVisible();
    // Neither list has anything off to the side.
    for (const table of await page.getByRole("table").all()) {
      expect(
        await table.evaluate((it) => it.scrollWidth - (it.parentElement?.clientWidth ?? 0)),
      ).toBeLessThanOrEqual(0);
    }

    const saving = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).first().click();
    const file = await readFile(await (await saving).path(), "utf8");
    expect(file).toContain("Customer code,Customer,Part,Customer part,Deliver to");
    expect(file).toContain(partNo);
  } finally {
    await rpc(request, "undoPriceIncrease", { id });
  }
});

test("shows a lot's price per piece to 5 decimals and keeps it exact when another band changes", async ({
  page,
  request,
}) => {
  const { code, partNo, partId } = await newPriceList(request, "LOT");
  // $1,000.00 for a lot of 7,500, as a first order at that price leaves it.
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId,
    customerPartNo: `CP-${code}`,
    bands: [
      { fromQty: 0, priceEach: 0.13333333 },
      { fromQty: 10_000, priceEach: 0.12 },
    ],
    reason: "ZZ lot price",
  });
  await openPrices(page, code);
  const row = priceListRow(page, code);
  await expect(row).toContainText("from 0: $0.13333 ·", { timeout: 30_000 });
  await row.getByRole("button", { name: `Edit prices for ${partNo}` }).click();

  const dialog = page.getByRole("dialog", { name: `Edit prices for ${partNo}` });
  await expect(dialog.getByLabel("Price each, band 1")).toHaveValue("0.13333");
  await dialog.getByLabel("Price each, band 2").fill("0.11");
  await dialog.getByLabel("Reason").fill("ZZ larger lots");
  await dialog.getByRole("button", { name: "Save prices" }).click();
  await expect(dialog).toBeHidden();

  // Only the band typed over changed.
  await expect(changes(page, "ZZ larger lots")).toHaveCount(1);
  const [list] = await rpc<
    ReadonlyArray<{ bands: ReadonlyArray<{ fromQty: number; priceEach: number }> }>
  >(request, "listCustomerPrices", { customerCode: code });
  expect(list?.bands).toMatchObject([
    { fromQty: 0, priceEach: 0.13333333 },
    { fromQty: 10_000, priceEach: 0.11 },
  ]);
});
