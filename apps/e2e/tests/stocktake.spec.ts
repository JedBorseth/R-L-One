import { type APIRequestContext, expect, test } from "@playwright/test";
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

test("freezes a count list, counts by scan on the count screen and posts the variance", async ({
  page,
  request,
}) => {
  // A location of its own, so no other run's stocktake overlaps this one.
  const location = testCode("L", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e bay",
  });
  const partNo = testCode("E2E-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e counted widget",
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 20,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });

  await page.goto("/stock/stocktakes");
  await expect(page.getByRole("heading", { name: "Stocktakes", level: 1 })).toBeVisible();
  // The list renders in the browser only: once it has, the page is hydrated and clickable.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "New stocktake" }).click();
  const dialog = page.getByRole("dialog", { name: "New stocktake" });
  await dialog.getByRole("radio", { name: "Material" }).click();
  await dialog.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: new RegExp(location) }).click();
  await dialog.getByRole("button", { name: "Freeze count list" }).click();

  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const row = page.getByRole("row").filter({ hasText: partNo });
  await expect(row).toContainText("20");
  await expect(page.getByText("0 of 1")).toBeVisible();

  // Count on the touch screen: a pallet number then a part number, as a scanner types them.
  await page.getByRole("link", { name: "Count", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Count · stocktake \d+/ })).toBeVisible();
  const code = page.getByLabel("Part or pallet number");
  const quantity = page.getByLabel("Quantity counted");
  await expect(code).toBeFocused();
  await code.fill(`P${pallet.id}`);
  await code.press("Enter");
  await expect(quantity).toBeFocused();
  await quantity.fill("10");
  await quantity.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Counted 10" })).toContainText(
    `${partNo} at ${location}`,
  );
  await expect(code).toBeFocused();
  await code.fill(partNo.toLowerCase());
  await expect(page.getByText(/book 20 EAC · counted so far 10/)).toBeVisible();
  await code.press("Enter");
  await quantity.fill("8");
  await quantity.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Counted 8" })).toContainText(
    "Line total 18",
  );
  await expect(page.getByRole("row").filter({ hasText: `P${pallet.id}` })).toBeVisible();

  // Back on the stocktake: the variance, then post it.
  await page
    .getByRole("link", { name: /^Stocktake \d+$/ })
    .first()
    .click();
  await page.getByRole("radio", { name: "Variances" }).click();
  await expect(
    page.getByRole("row").filter({ hasText: partNo }).filter({ hasText: "-2" }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Post adjustments" }).click();
  const post = page.getByRole("dialog", { name: "Post adjustments" });
  await post.getByRole("button", { name: /^Post 1 adjustments/ }).click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");

  const after = await rpc<{ physical: number }>(request, "getPart", { id: part.id });
  expect(after.physical).toBe(18);

  // In the list, a click anywhere on the stocktake's row opens it, not only its number.
  const stocktakePath = new URL(page.url()).pathname;
  await page.goto("/stock/stocktakes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page
    .getByRole("row")
    .filter({ hasText: location })
    .getByRole("cell", { name: location })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === stocktakePath);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");
});

test("posts against stock now, once the lines that moved during the count are confirmed", async ({
  page,
  request,
}) => {
  const location = testCode("M", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e moved bay",
  });
  const partNo = testCode("MV-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e moved widget",
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 100,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });
  const take = await rpc<{ id: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createStocktake",
    { scope: "material", locationCode: location },
  );
  // 40 go out during the count; the recount finds the 60 left.
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    palletId: pallet.id,
    quantityDelta: -40,
    reasonText: "ZZ e2e despatched",
  });
  await rpc(request, "recordStocktakeCount", {
    stocktakeId: take.id,
    lineId: take.lines[0]?.id,
    quantity: 60,
  });

  await page.goto(`/stock/stocktakes/${take.id}`);
  await expect(page.getByText(/Stock moved on 1 line since the list was frozen/)).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("radio", { name: "Moved" }).click();
  // The count list's row (the latest counts below name the part too, but not its description).
  const row = page.getByRole("row").filter({ hasText: "ZZ e2e moved widget" });
  // Book 100, now 60, counted 60: nothing to post.
  await expect(row).toContainText("100");
  await expect(row).toContainText("60");

  await page.getByRole("button", { name: "Post adjustments" }).click();
  const post = page.getByRole("dialog", { name: "Post adjustments" });
  await expect(post).toContainText(`${partNo} at ${location}`);
  const postButton = post.getByRole("button", { name: /^Post \d+ adjustments/ });
  await expect(postButton).toBeDisabled();
  await post.getByRole("checkbox", { name: /counted after the stock moved/ }).check();
  await postButton.click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");

  const after = await rpc<{ physical: number }>(request, "getPart", { id: part.id });
  expect(after.physical).toBe(60);
});

test("asks before deleting a count or cancelling the stocktake", async ({ page, request }) => {
  const location = testCode("D");
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e delete bay",
  });
  const partNo = `ZZDL-${Date.now().toString(36).toUpperCase()}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e miscounted widget",
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 30,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });
  const take = await rpc<{ id: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createStocktake",
    { scope: "material", locationCode: location },
  );
  await rpc(request, "recordStocktakeCount", {
    stocktakeId: take.id,
    lineId: take.lines[0]?.id,
    quantity: 300,
  });

  // On the handheld count page the delete button is a full-size touch target, and asks first.
  await page.goto(`/stock/stocktakes/${take.id}/count`);
  const remove = page.getByRole("button", { name: `Delete count of 300 × ${partNo}` });
  await expect(remove).toBeVisible({ timeout: 30_000 });
  const box = await remove.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await remove.click();
  const confirm = page.getByRole("alertdialog", { name: /Delete this count of 300/ });
  await confirm.getByRole("button", { name: "Keep it" }).click();
  await expect(confirm).toBeHidden();
  await expect(remove).toBeVisible();
  await remove.click();
  await confirm.getByRole("button", { name: "Delete count" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(`Count of 300 × ${partNo} deleted`)).toBeVisible();
  await expect(remove).toHaveCount(0);

  // Cancelling the stocktake asks too, and goes back to the list once it is done.
  await page.goto(`/stock/stocktakes/${take.id}`);
  await page.getByRole("button", { name: "Cancel stocktake" }).click({ timeout: 30_000 });
  const cancel = page.getByRole("alertdialog", { name: `Cancel stocktake ${take.id}?` });
  await cancel.getByRole("button", { name: "Cancel stocktake" }).click();
  await expect(page.getByText(`Stocktake ${take.id} cancelled`)).toBeVisible();
  await expect(page).toHaveURL(/\/stock\/stocktakes$/);
});
