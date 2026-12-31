import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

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

/** A location of its own, so no other run's stock or stocktake shares it. */
async function newLocation(request: APIRequestContext, prefix: string) {
  const code = testCode(prefix, 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code,
    description: `ZZ e2e bay ${code}`,
  });
  return code;
}

/** A ZZ "other" part; returns its id and part number. */
async function newPart(
  request: APIRequestContext,
  partNo: string,
  fields: Record<string, unknown> = {},
) {
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e parity widget",
    ...fields,
  });
  return { id: part.id, partNo };
}

/** Puts `quantity` of a part on a new pallet, at `locationCode` when given. */
async function addStock(
  request: APIRequestContext,
  partId: number,
  quantity: number,
  locationCode?: string,
) {
  return rpc<{ id: number }>(request, "adjustStock", {
    partId,
    quantityDelta: quantity,
    reasonText: "ZZ e2e opening stock",
    confirmSharedStock: true,
    ...(locationCode ? { locationCode } : {}),
  });
}

/** Wait for a client-rendered list: nothing is busy any more. */
async function settled(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

test("sums stock per part per location, and tells finished stock from material", async ({
  page,
  request,
}) => {
  const location = await newLocation(request, "LS");
  const part = await newPart(request, testCode("LOC-", 14));
  await addStock(request, part.id, 10);
  await addStock(request, part.id, 5, location);
  await addStock(request, part.id, 3, location);

  await page.goto(`/stock/locations?q=${part.partNo}`);
  await expect(
    page.getByRole("heading", { name: "Inventory by location", level: 1 }),
  ).toBeVisible();
  const bay = page.getByRole("row").filter({ hasText: location });
  await expect(bay).toBeVisible({ timeout: 30_000 });
  await expect(bay).toContainText("ZZ e2e parity widget");
  await expect(bay.getByRole("cell", { name: "8", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "WHSE" })).toContainText("10");

  // The warehouse bin view keeps the part filter and adds the warehouse and oldest pallet.
  await page.getByRole("radio", { name: "By warehouse bin" }).click();
  await expect(page).toHaveURL(/view=bin/);
  await expect(page.getByRole("combobox", { name: "Warehouse" })).toBeVisible();
  await page.getByRole("radio", { name: "By part" }).click();
  await expect(page).not.toHaveURL(/view=bin/);

  await page.getByRole("combobox", { name: "Stock" }).click();
  await page.getByRole("option", { name: "Finished" }).click();
  await expect(page.getByText("No stock matches.")).toBeVisible({ timeout: 30_000 });

  // The pallets themselves carry the part's description and kind.
  await page.goto(`/stock/pallets?part=${part.id}&stock=material`);
  await settled(page);
  await expect(page.getByRole("row").filter({ hasText: location })).toHaveCount(2);
  await expect(page.getByRole("row").filter({ hasText: location }).first()).toContainText(
    "ZZ e2e parity widget",
  );
});

test("flags parts to re-order and limits the reports to a part range", async ({
  page,
  request,
}) => {
  const due = await newPart(request, testCode("RO-", 14), { reorderLevel: 20 });
  const other = await newPart(request, testCode("RO-", 14), { minStock: 50 });
  await addStock(request, due.id, 10);
  await addStock(request, other.id, 10);

  await page.goto("/reports/minimum-stock");
  await expect(page.getByRole("heading", { name: "Minimum stock list", level: 1 })).toBeVisible();
  await settled(page);
  await page.getByLabel("From part").fill(due.partNo.toLowerCase());
  await page.getByLabel("To part").fill(due.partNo);
  const row = page.getByRole("row").filter({ hasText: due.partNo });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText("Re-order");
  await expect(page.getByRole("row").filter({ hasText: other.partNo })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`from=${due.partNo}`));
  await expect(page.getByLabel("Style")).toBeVisible();

  // The material list takes the same range.
  await page.goto(`/reports/material-stock?from=${other.partNo}&to=${other.partNo}`);
  await expect(page.getByRole("row").filter({ hasText: other.partNo })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("row").filter({ hasText: due.partNo })).toHaveCount(0);
  await expect(page.getByText(`Parts ${other.partNo} to ${other.partNo}`)).toBeVisible();
});

test("splits a count list into numbered count sheets", async ({ page, request }) => {
  const location = await newLocation(request, "SH");
  // Part numbers that sort A, B, C, so the sheets are known.
  for (const prefix of ["SA-", "SB-", "SC-"]) {
    const part = await newPart(request, testCode(prefix, 14));
    await addStock(request, part.id, 4, location);
  }

  await page.goto("/stock/stocktakes");
  await settled(page);
  await page.getByRole("button", { name: "New stocktake" }).click();
  const dialog = page.getByRole("dialog", { name: "New stocktake" });
  await dialog.getByRole("radio", { name: "Material" }).click();
  await dialog.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: new RegExp(location) }).click();
  await dialog.getByLabel("Lines per count sheet").fill("2");
  await dialog.getByRole("button", { name: "Freeze count list" }).click();

  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const first = page.getByRole("region", { name: "Count sheet 1" });
  const second = page.getByRole("region", { name: "Count sheet 2" });
  await expect(first.getByRole("heading", { name: /Count sheet 1 of 2/ })).toBeVisible();
  await expect(first.getByRole("row").filter({ hasText: "ZZSA-" })).toHaveCount(1);
  await expect(first.getByRole("row").filter({ hasText: "ZZSB-" })).toHaveCount(1);
  await expect(second.getByRole("row").filter({ hasText: "ZZSC-" })).toHaveCount(1);

  // One sheet at a time, to hand to a counter.
  await page.getByRole("combobox", { name: "Count sheet" }).click();
  await page.getByRole("option", { name: "Sheet 2" }).click();
  await expect(first).toHaveCount(0);
  await expect(second.getByRole("row").filter({ hasText: "ZZSC-" })).toHaveCount(1);

  const id = Number(/\/stock\/stocktakes\/(\d+)/.exec(page.url())?.[1]);
  await rpc(request, "cancelStocktake", { id });
});

test("imports counts from a scanner file and says why a row was refused", async ({
  page,
  request,
}) => {
  const location = await newLocation(request, "IM");
  const part = await newPart(request, testCode("IM-", 14));
  await addStock(request, part.id, 20, location);
  const take = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "material",
    locationCode: location,
  });

  await page.goto(`/stock/stocktakes/${take.id}`);
  await expect(page.getByRole("heading", { name: `Stocktake ${take.id}`, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Import counts" }).click();
  const dialog = page.getByRole("dialog", { name: "Import counts" });
  await dialog
    .getByLabel("Counts", { exact: true })
    .fill(`${part.partNo},15,${location}\nZZNOPART,3\nZZBUNDLES,433 sheets`);
  // Said before importing: every row it can't read, and why.
  await expect(dialog.getByText("2 of 3 rows read.")).toBeVisible();
  await expect(dialog.getByRole("row").filter({ hasText: "ZZBUNDLES" })).toContainText(
    "“433 sheets” isn't a plain number",
  );
  await dialog.getByRole("button", { name: "Import 2 counts" }).click();
  // And after: that one, and the one the server refused.
  await expect(dialog.getByRole("alert")).toContainText("1 of 3 rows imported");
  await expect(dialog.getByRole("row").filter({ hasText: "ZZBUNDLES" })).toBeVisible();
  await expect(dialog.getByRole("row").filter({ hasText: "ZZNOPART" })).toContainText(
    "No part or pallet ZZNOPART",
  );
  await dialog.getByRole("button", { name: "Close" }).first().click();

  // The count list (one location: one sheet), not the latest counts below it.
  const row = page
    .getByRole("region", { name: "Count sheet 1" })
    .getByRole("row")
    .filter({ hasText: part.partNo });
  await expect(row).toContainText("15");
  await expect(row).toContainText("-5");

  // The same file again: it says so, and counts nothing twice.
  await page.getByRole("button", { name: "Import counts" }).click();
  await dialog.getByLabel("Counts", { exact: true }).fill(`${part.partNo},15,${location}`);
  await dialog.getByRole("button", { name: "Import 1 count" }).click();
  const counted = dialog.getByRole("region", { name: "Already counted" });
  await expect(counted).toContainText("this file was most likely imported before");
  await counted.getByRole("button", { name: "Leave it out" }).click();
  await expect(dialog).toBeHidden();
  const { lines } = await rpc<{ lines: ReadonlyArray<{ countedQty: number | null }> }>(
    request,
    "getStocktake",
    { id: take.id },
  );
  expect(lines.map((l) => l.countedQty)).toEqual([15]);
  await rpc(request, "cancelStocktake", { id: take.id });
});

test("transfers stock onto a pallet at another location", async ({ page, request }) => {
  const location = await newLocation(request, "TR");
  const from = await newPart(request, testCode("TF-", 14));
  const to = await newPart(request, testCode("TT-", 14));
  await addStock(request, from.id, 20);

  await page.goto(`/stock/${from.id}`);
  await expect(page.getByRole("heading", { name: from.partNo, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Transfer" }).click();
  const form = page.getByRole("dialog", { name: "Transfer stock" });
  await form.getByLabel("Quantity").fill("8");
  await form.getByRole("combobox", { name: "To part" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(to.partNo);
  await page.getByRole("option", { name: new RegExp(to.partNo) }).click();
  await form.getByRole("combobox", { name: "To location" }).click();
  await page.getByRole("option", { name: new RegExp(location) }).click();
  await form.getByRole("button", { name: "Transfer" }).click();
  await expect(form).toBeHidden();

  const pallets = await rpc<ReadonlyArray<{ locationCode: string; quantity: number }>>(
    request,
    "listPallets",
    { partId: to.id },
  );
  expect(pallets.map((p) => [p.locationCode, p.quantity])).toEqual([[location, 8]]);
});
