import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The item page's Stock panel (the old system's stock and previous versions' stock on
 * Maintain Specifications), and bringing an old version's stock to a new one: offered when the
 * new version is approved (its Transfer Stock on saving a new version) and afterwards.
 */

/** An approved, ordered item with 500 free in stock on its first version. */
async function stockedItem(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Item stock ${code}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ stocked RSC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const created = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  await rpc(request, "adjustStock", {
    partId: created.line.partId,
    quantityDelta: 500,
    reasonText: "ZZ overrun",
  });
  return { specNo, next: `${specNo}.1` };
}

type Versions = { versions: ReadonlyArray<{ stock: number; freeStock: number }> };
const stockByVersion = async (request: APIRequestContext, specNo: string) =>
  (await rpc<Versions>(request, "getSpec", { specNo })).versions.map((v) => v.stock);

test("shows an item's stock and brings it to a new version when that is approved", async ({
  page,
  request,
}) => {
  const { specNo, next } = await stockedItem(request);

  await page.goto(`/specs/${specNo}`);
  const stock = page.locator('[data-slot="panel"]', {
    has: page.getByRole("heading", { name: "Stock", exact: true }),
  });
  await expect(stock.getByTestId("item-stock")).toHaveText("500", { timeout: 15_000 });
  await expect(stock.getByRole("link", { name: "Pallets and history" })).toBeVisible();
  const versions = page.locator('[data-slot="panel"]', {
    has: page.getByRole("heading", { name: "Versions", exact: true }),
  });
  await expect(versions).toContainText("500 in stock");

  // A new version starts with none: the stock stays on the version it was made to.
  await page.getByRole("button", { name: "New version" }).click();
  const raise = page.getByRole("dialog", { name: `New version of item ${specNo}` });
  await expect(raise).toContainText(`The 500 in stock stays on ${specNo}`);
  await raise.getByLabel("Reason").fill("ZZ new print");
  await raise.getByRole("button", { name: "Raise version" }).click();
  await expect(page.getByRole("heading", { name: next })).toBeVisible({ timeout: 15_000 });
  await expect(stock.getByTestId("item-stock")).toHaveText("0");
  await expect(stock).toContainText(`Stock can move to ${next} once it is approved.`);
  await expect(stock.getByRole("button", { name: /Move the stock/ })).toHaveCount(0);

  // Approving it offers to bring the stock across.
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const approve = page.getByRole("dialog", { name: `Approve item ${next}?` });
  await approve
    .getByRole("checkbox", { name: `Move the 500 in stock on ${specNo} to ${next}` })
    .check();
  await approve.getByRole("button", { name: /^Approve( anyway)?$/ }).click();
  await expect(page.getByText(`Item ${next} is Approved`)).toBeVisible();
  await expect(stock.getByTestId("item-stock")).toHaveText("500");
  expect(await stockByVersion(request, specNo)).toEqual([0, 500]);
});

test("moves an older version's stock to the approved version from the Stock panel", async ({
  page,
  request,
}) => {
  const { specNo, next } = await stockedItem(request);
  await rpc(request, "raiseSpecVersion", { specNo, versionReason: "ZZ new print" });
  await rpc(request, "setSpecStatus", { specNo, versionNo: 2, status: "approved" });

  await page.goto(`/specs/${specNo}`);
  const stock = page.locator('[data-slot="panel"]', {
    has: page.getByRole("heading", { name: "Stock", exact: true }),
  });
  await expect(stock.getByTestId("item-stock")).toHaveText("0", { timeout: 15_000 });
  await stock.getByRole("button", { name: `Move the stock of ${specNo} to ${next}` }).click();
  const confirm = page.getByRole("alertdialog", { name: `Move 500 from ${specNo} to ${next}?` });
  await confirm.getByRole("button", { name: "Move stock" }).click();
  await expect(page.getByText(`500 moved from ${specNo} to ${next}`)).toBeVisible();
  await expect(stock.getByTestId("item-stock")).toHaveText("500");
  expect(await stockByVersion(request, specNo)).toEqual([0, 500]);
});
