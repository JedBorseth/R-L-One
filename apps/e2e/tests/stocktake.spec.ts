import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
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
    page
      .getByRole("row")
      .filter({ hasText: partNo })
      .filter({ has: page.getByRole("cell", { name: "-2", exact: true }) }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Post adjustments" }).click();
  const post = page.getByRole("dialog", { name: "Post adjustments" });
  await post.getByRole("button", { name: /^Post 1 adjustments/ }).click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");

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
    reasonText: "ZZ e2e shipped",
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

test("shows the customer's reference for finished stock on the count list", async ({
  page,
  request,
}) => {
  const location = testCode("R");
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e finished bay",
  });
  const customerCode = testCode();
  await rpc(request, "createCustomer", {
    code: customerCode,
    name: `ZZ Stocktake ${customerCode}`,
  });
  const customerRef = `ZZ-REF-${customerCode}`;
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description: "ZZ counted RSC",
    customerRef,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const order = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  await rpc(request, "adjustStock", {
    partId: order.line.partId,
    quantityDelta: 40,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });
  const take = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "finished",
    locationCode: location,
  });

  // The count list names each box as the customer does, as the old system's sheets do.
  // Wide enough for that column, which a narrower screen may leave out to fit.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.goto(`/stock/stocktakes/${take.id}`);
  await expect(page.getByRole("columnheader", { name: "Customer ref" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("row").filter({ hasText: specNo })).toContainText(customerRef);

  // The counter sees it too, once the part is scanned.
  await page.getByRole("link", { name: "Count", exact: true }).click();
  const code = page.getByLabel("Part or pallet number");
  await expect(code).toBeFocused();
  await code.fill(specNo);
  await expect(page.getByText(`${customerRef} · ${location} · book 40`)).toBeVisible();
});

test("lists on a part's page the stocktakes it was counted on", async ({ page, request }) => {
  const location = testCode("H");
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e history bay",
  });
  const partNo = testCode("HS-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e counted right widget",
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 25,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });
  // Counted and found right: posting moves no stock.
  const take = await rpc<{ id: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createStocktake",
    { scope: "material", locationCode: location },
  );
  await rpc(request, "recordStocktakeCount", {
    stocktakeId: take.id,
    lineId: take.lines[0]?.id,
    quantity: 25,
  });
  await rpc(request, "postStocktake", { id: take.id });

  await page.goto(`/stock/${part.id}`);
  const stocktakes = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Stocktakes", exact: true }),
  });
  const row = stocktakes.getByRole("row").filter({ hasText: location });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText("Posted");
  // Book and counted agree.
  await expect(row.getByRole("cell", { name: "25", exact: true })).toHaveCount(2);

  // The movements have nothing from the stocktake: this list is where the count shows.
  const movements = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Recent movements", exact: true }),
  });
  await expect(
    movements.getByRole("row").filter({ hasText: "ZZ e2e opening stock" }),
  ).toBeVisible();
  await expect(movements.getByRole("row").filter({ hasText: `Stocktake ${take.id}` })).toHaveCount(
    0,
  );

  await row.getByRole("link", { name: String(take.id), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/stock/stocktakes/${take.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");
});

test("values the stock counted by line and by count sheet, for staff who see costs", async ({
  page,
  browser,
  request,
}) => {
  const location = testCode("V", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e valued bay",
  });
  // Part numbers in order, one line to a sheet: the counted part is sheet 1, the other sheet 2.
  const stem = testCode("VL-", 12);
  const countedNo = `${stem}-A`;
  const missedNo = `${stem}-B`;
  const parts: Array<{ id: number }> = [];
  for (const [partNo, sheetCost, quantity] of [
    [countedNo, 2.5, 20],
    [missedNo, 4, 10],
  ] as const) {
    const part = await rpc<{ id: number }>(request, "createPart", {
      kind: "other",
      partNo,
      description: "ZZ e2e valued widget",
      sheetCost,
    });
    await rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: quantity,
      reasonText: "ZZ e2e opening stock",
      locationCode: location,
    });
    parts.push(part);
  }
  const take = await rpc<{
    id: number;
    sheets: number;
    lines: ReadonlyArray<{ id: number; partId: number }>;
  }>(request, "createStocktake", { scope: "material", locationCode: location, linesPerSheet: 1 });
  expect(take.sheets).toBe(2);
  // 18 of the 20 are there, at 2.50 each; nobody counts the other part.
  await rpc(request, "recordStocktakeCount", {
    stocktakeId: take.id,
    lineId: take.lines.find((l) => l.partId === parts[0]?.id)?.id,
    quantity: 18,
  });

  // Wide enough that the count list leaves no column out.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.goto(`/stock/stocktakes/${take.id}`);
  const figure = (label: string) =>
    page.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::p");
  await expect(figure("Book value")).toHaveText("$90.00", { timeout: 30_000 });
  await expect(figure("Counted value")).toHaveText("$45.00");

  // Each count sheet is valued under its lines.
  const sheet = (n: number) => page.getByRole("region", { name: `Count sheet ${n}`, exact: true });
  await expect(sheet(1).getByRole("columnheader", { name: "Counted value" })).toBeVisible();
  await expect(sheet(1).getByRole("row").filter({ hasText: countedNo })).toContainText("$45.00");
  await expect(sheet(1)).toContainText("Sheet value: book $50.00 · counted $45.00 · variance");
  // Nobody has counted sheet 2: its count has no value yet, which is not a value of zero.
  await expect(sheet(2)).toContainText("Sheet value: book $40.00 · counted — · variance $0.00");

  // A filter hides lines, but a sheet's value still covers every line on it.
  await page.getByRole("radio", { name: "Variances" }).click();
  await expect(sheet(2)).toHaveCount(0);
  await expect(sheet(1)).toContainText(
    "Sheet value (every line on the sheet): book $50.00 · counted $45.00",
  );

  // The CSV carries each line's counted value, empty where nothing is counted.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile((await (await saved).path()) ?? "", "utf8");
  const [header, ...rows] = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n")
    .map((line) => line.split(","));
  const column = header?.indexOf("Counted value") ?? -1;
  expect(column).toBeGreaterThan(0);
  const countedValueOf = (partNo: string) => rows.find((row) => row.includes(partNo))?.[column];
  expect(countedValueOf(countedNo)).toBe("45");
  expect(countedValueOf(missedNo)).toBe("");

  // Values are costs: staff without them see the count list and no values.
  const viewer = await pageAs(browser, ["readonly"]);
  try {
    await viewer.goto(`/stock/stocktakes/${take.id}`);
    await expect(viewer.getByRole("region", { name: "Count sheet 1", exact: true })).toContainText(
      countedNo,
      { timeout: 30_000 },
    );
    await expect(viewer.getByText("Counted value", { exact: true })).toHaveCount(0);
    await expect(viewer.getByText(/Sheet value/)).toHaveCount(0);
    await expect(viewer.getByText("$45.00")).toHaveCount(0);
  } finally {
    await viewer.context().close();
  }
});
