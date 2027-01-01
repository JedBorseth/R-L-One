import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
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

/** A location and an open stocktake of its own, over parts with a pallet each of these quantities. */
async function openCount(request: APIRequestContext, quantities: ReadonlyArray<number>) {
  const location = testCode("Q", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e counted bay",
  });
  const parts: Array<{ partId: number; partNo: string; palletId: number }> = [];
  for (const quantityDelta of quantities) {
    const partNo = testCode("CQ-", 14);
    const { id: partId } = await rpc<{ id: number }>(request, "createPart", {
      kind: "other",
      partNo,
      description: "ZZ e2e counted widget",
    });
    const pallet = await rpc<{ id: number }>(request, "adjustStock", {
      confirmSharedStock: true,
      partId,
      quantityDelta,
      reasonText: "ZZ e2e opening stock",
      locationCode: location,
    });
    parts.push({ partId, partNo, palletId: pallet.id });
  }
  const { id } = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "material",
    locationCode: location,
  });
  const counts = () =>
    rpc<ReadonlyArray<{ scannedCode: string; quantity: number }>>(request, "listStocktakeCounts", {
      stocktakeId: id,
    });
  return { id, location, parts, counts };
}

/** Types a count as a scanner and a quick counter do, waiting for nothing after it. */
async function enterCount(page: Page, code: string, quantity: number) {
  await page.getByLabel("Part or pallet number").fill(code);
  await page.keyboard.press("Enter");
  await page.getByLabel("Quantity counted").fill(String(quantity));
  await page.keyboard.press("Enter");
}

async function openCountScreen(page: Page, id: number) {
  await page.goto(`/stock/stocktakes/${id}/count`);
  await expect(page.getByLabel("Part or pallet number")).toBeFocused({ timeout: 30_000 });
}

const COUNT_CALL = /\/rpc\/?(\?.*)?$/;

test("saves every count typed while the last one is still saving, each on its own pallet", async ({
  page,
  request,
}) => {
  const { id, location, parts, counts } = await openCount(
    request,
    Array.from({ length: 11 }, () => 50),
  );
  // Each save takes far longer than typing the next count.
  await page.route(COUNT_CALL, async (route) => {
    if (route.request().postData()?.includes('"recordStocktakeCount"')) {
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    await route.continue();
  });
  await openCountScreen(page, id);
  for (const [i, { palletId }] of parts.entries()) await enterCount(page, `P${palletId}`, 101 + i);

  // The green box names what was saved, down to the last one typed.
  await expect(page.getByRole("status").filter({ hasText: "Counted 111 ×" })).toContainText(
    `${parts.at(-1)?.partNo} at ${location}`,
    { timeout: 30_000 },
  );
  await expect(page.getByText(/^Saving /)).toHaveCount(0);
  const saved = await counts();
  expect(new Map(saved.map((c) => [c.scannedCode, c.quantity]))).toEqual(
    new Map(parts.map(({ palletId }, i) => [`P${palletId}`, 101 + i])),
  );
  expect(saved).toHaveLength(11);
  await rpc(request, "cancelStocktake", { id });
});

test("asks before counting an item a second time, whoever counted it first", async ({
  page,
  browser,
  request,
}) => {
  const { id, parts, counts } = await openCount(request, [140, 140]);
  const [typed, both] = parts.map((part) => part.partNo) as [string, string];
  await openCountScreen(page, id);
  const status = page.getByRole("status");

  // Typed again to correct it: replaced, not added.
  await enterCount(page, typed, 140);
  await expect(status.filter({ hasText: "Counted 140 ×" })).toBeVisible();
  await enterCount(page, typed, 104);
  const again = page.getByRole("region", { name: `${typed} at` });
  await expect(again).toContainText("140 by");
  await expect(again).toContainText("Your count of 104 is NOT saved yet.");
  await again.getByRole("button", { name: "Replace 140 with 104" }).click();
  await expect(status.filter({ hasText: "Counted 104 ×" })).toContainText("Line total 104");
  await enterCount(page, typed, 6);
  await again.getByRole("button", { name: "Add 6 more (another place)" }).click();
  await expect(status.filter({ hasText: "Counted 6 ×" })).toContainText("Line total 110");

  // Two people at the same moment: one is saved, and the other is asked.
  const other = await pageAs(browser, ["warehouse"]);
  try {
    await openCountScreen(other, id);
    await Promise.all([enterCount(page, both, 139), enterCount(other, both, 138)]);
    const asked = (p: Page) => p.getByRole("region", { name: `${both} at` });
    await expect
      .poll(async () => (await asked(page).count()) + (await asked(other).count()))
      .toBe(1);
    expect(await counts()).toHaveLength(3);
  } finally {
    await other.context().close();
  }
  await rpc(request, "cancelStocktake", { id });
});

/** On the screen, whole, and not under the page's own bar. */
async function inSight(page: Page, what: Locator) {
  await expect(what).toBeInViewport({ ratio: 1 });
  const bar = await page.locator("header.sticky").boundingBox();
  await expect
    .poll(async () => (await what.boundingBox())?.y ?? 0)
    .toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
}

test("shows a question and what was saved above a phone's keyboard, and takes no count until it is answered", async ({
  page,
  request,
}) => {
  const { id, parts, counts } = await openCount(request, [140, 20, 30, 40, 50, 60]);
  const [first, next] = parts.map((part) => part.partNo) as [string, string];
  // A phone with its keyboard up. The save is slow enough to start the next count meanwhile.
  await page.setViewportSize({ width: 390, height: 420 });
  await openCountScreen(page, id);
  const status = page.getByRole("status");
  await enterCount(page, first, 140);
  await inSight(page, status.filter({ hasText: "Counted 140 ×" }));

  await page.route(COUNT_CALL, async (route) => {
    if (route.request().postData()?.includes('"recordStocktakeCount"')) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    await route.continue();
  });
  await enterCount(page, first, 104);
  await page.getByLabel("Part or pallet number").fill(next);
  await page.getByLabel("Quantity counted").fill("1");
  const again = page.getByRole("region", { name: `${first} at` });
  await inSight(page, again.getByText("Your count of 104 is NOT saved yet."));
  await inSight(page, again.getByRole("button", { name: "Replace 140 with 104" }));
  await expect(again).toContainText("The next count you had started is cleared");
  // Nothing else can be counted: no boxes, no list to tap, and a scan is refused out loud.
  await expect(page.getByLabel("Part or pallet number")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Still to count/ })).toHaveCount(0);
  await page.keyboard.type(next);
  await page.keyboard.press("Enter");
  await expect(again.getByRole("alert")).toContainText("Answer this first");
  expect((await counts()).map((c) => c.quantity)).toEqual([140]);

  await again.getByRole("button", { name: "Replace 140 with 104" }).click();
  await expect(page.getByLabel("Part or pallet number")).toBeFocused();
  await expect(page.getByLabel("Part or pallet number")).toHaveValue("");
  await inSight(page, status.filter({ hasText: "Counted 104 ×" }));
  expect((await counts()).map((c) => c.quantity)).toEqual([104]);

  // Down the list: tapped and counted, it goes on from the line after.
  const toCount = page.getByRole("listitem").filter({ hasText: "book " });
  await expect(toCount).toHaveCount(5);
  const listed = await toCount.allInnerTexts();
  await toCount.nth(2).getByRole("button").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await inSight(page, status.filter({ hasText: "Counted 7 ×" }));
  await expect(toCount).toContainText(
    [3, 4, 0, 1].map((n) => (listed[n] ?? "").split("\n")[0] ?? ""),
  );
  await rpc(request, "cancelStocktake", { id });
});

test("counts once when the connection drops during a save, and says what it knows", async ({
  page,
  context,
  request,
}) => {
  const { id, parts, counts } = await openCount(request, [183, 20]);
  const [first, second] = parts.map((part) => part.partNo) as [string, string];
  await openCountScreen(page, id);
  // The count reaches the server and is saved; its answer never comes back.
  let lost = false;
  await page.route(COUNT_CALL, async (route) => {
    if (lost || !route.request().postData()?.includes('"recordStocktakeCount"')) {
      return route.continue();
    }
    lost = true;
    await route.fetch();
    await context.setOffline(true);
    return route.abort("connectionreset");
  });
  await enterCount(page, first, 183);
  const waiting = page.getByRole("region", { name: "Waiting for the connection" });
  await expect(waiting).toContainText(`No answer yet for 183 × ${first}`);
  // The screen stays, and the next count can be typed.
  await enterCount(page, second, 19);
  await expect(waiting).toContainText(`Waiting behind it: 19 × ${second}`);
  expect(await counts()).toHaveLength(1);

  await context.setOffline(false);
  await expect(page.getByRole("status").filter({ hasText: "Counted 19 ×" })).toContainText(
    `Before that: Counted 183 × ${first}`,
    { timeout: 30_000 },
  );
  await expect(waiting).toHaveCount(0);
  expect((await counts()).map((c) => c.quantity)).toEqual([19, 183]);
  await rpc(request, "cancelStocktake", { id });
});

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
  await expect(page.getByText(/book 20 pcs · counted so far 10/)).toBeVisible();
  await code.press("Enter");
  await quantity.fill("8");
  await quantity.press("Enter");
  // Its pallet is counted: is this the same stock, or the rest of it?
  await page
    .getByRole("region", { name: `${partNo} at` })
    .getByRole("button", { name: "Add 8 more (another pallet)" })
    .click();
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

test("posts a line whose stock moved after it was counted only once it is ticked", async ({
  page,
  request,
}) => {
  const { id, location, parts } = await openCount(request, [100, 50, 30]);
  const [shipped, still, fixed] = parts as [
    (typeof parts)[number],
    (typeof parts)[number],
    (typeof parts)[number],
  ];
  const ship = (part: typeof shipped, quantity: number) =>
    rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.partId,
      palletId: part.palletId,
      quantityDelta: -quantity,
      reasonText: "ZZ e2e shipped",
    });
  const count = (part: typeof shipped, quantity: number) =>
    rpc(request, "recordStocktakeCount", { stocktakeId: id, code: part.partNo, quantity });
  // One moves before it is counted: nothing to ask. Two move after it.
  await ship(still, 5);
  for (const [part, quantity] of [
    [shipped, 100],
    [still, 45],
    [fixed, 300],
  ] as const) {
    await count(part, quantity);
  }
  await ship(shipped, 40);
  await ship(fixed, 10);

  await page.goto(`/stock/stocktakes/${id}`);
  await expect(page.getByText(/Stock moved on 2 lines after they were counted/)).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("radio", { name: "Moved" }).click();
  const sheet = page.getByRole("region", { name: "Count sheet 1", exact: true });
  await expect(sheet.getByRole("row").filter({ hasText: shipped.partNo })).toBeVisible();
  await expect(sheet.getByRole("row").filter({ hasText: still.partNo })).toHaveCount(0);

  await page.getByRole("button", { name: "Post adjustments" }).click();
  const post = page.getByRole("dialog", { name: "Post adjustments" });
  const postButton = post.getByRole("button", { name: /^Post \d+ adjustments/ });
  await expect(post.getByRole("checkbox", { name: `${still.partNo} at` })).toHaveCount(0);
  const tick = post.getByRole("checkbox", { name: `${shipped.partNo} at ${location}` });
  // The warning about parts with no cost lists the part too, without its location.
  await expect(
    post.getByRole("listitem").filter({ hasText: `${shipped.partNo} at ${location}` }),
  ).toContainText("Stock went from 100 to 60 (-40)");
  await expect(postButton).toBeDisabled();
  await tick.check();
  // Each line has its own.
  await expect(postButton).toBeDisabled();
  await post.getByRole("button", { name: "Keep counting" }).click();

  // The other was miscounted as well: its counts are a click on its Counted figure away.
  await sheet.getByRole("button", { name: `counts of ${fixed.partNo}` }).click();
  const lineCounts = page.getByRole("dialog", { name: `Counts of ${fixed.partNo}` });
  await lineCounts.getByRole("button", { name: /^Change count of 300/ }).click();
  const change = page.getByRole("dialog", { name: "Change count" });
  await change.getByLabel("Quantity counted").fill("20");
  await change.getByRole("button", { name: "Save count" }).click();
  await expect(change).toBeHidden();
  await expect(lineCounts).toContainText("Counted 20 ");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Post adjustments" }).click();
  await post.getByRole("checkbox", { name: `${shipped.partNo} at ${location}` }).check();
  await post.getByRole("checkbox", { name: `${fixed.partNo} at ${location}` }).check();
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

  // The customer's own number is no part number, and finds the line all the same.
  await code.fill(customerRef);
  await page.getByRole("button", { name: new RegExp(customerRef) }).click();
  await expect(code).toHaveValue(new RegExp(specNo));
  await expect(page.getByLabel("Quantity counted")).toBeFocused();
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

test("leaves nothing of a refused count behind, and asks about the wrong location and a second count", async ({
  page,
  request,
}) => {
  // Two locations of its own, and a customer's stock, so the list has several and only its own.
  const [first, second] = [testCode("CA", 10), testCode("CB", 10)];
  for (const code of [first, second]) {
    await rpc(request, "upsertReferenceCode", {
      kind: "location",
      code,
      description: "ZZ e2e count bay",
    });
  }
  const customerCode = testCode();
  await rpc(request, "createCustomer", { code: customerCode, name: `ZZ Counts ${customerCode}` });
  const stocked = async (locationCode: string) => {
    const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
      customerCode,
      description: "ZZ counted RSC",
      length16ths: 293,
      width16ths: 200,
      depth16ths: 168,
    });
    await rpc(request, "setSpecQtyBreaks", {
      specNo,
      breaks: [{ quantity: 1000, priceEach: 1.5 }],
    });
    await rpc(request, "setSpecStatus", { specNo, status: "approved" });
    const order = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
      specNo,
      quantity: 1000,
      price: 1.5,
      dueOn: businessDaysFromToday(10),
    });
    const pallet = await rpc<{ id: number }>(request, "adjustStock", {
      partId: order.line.partId,
      quantityDelta: 200,
      reasonText: "ZZ e2e opening stock",
      locationCode,
    });
    return { partId: order.line.partId, palletId: pallet.id };
  };
  const a = await stocked(first);
  const b = await stocked(second);
  const take = await rpc<{
    id: number;
    lines: ReadonlyArray<{ partId: number; partNo: string }>;
  }>(request, "createStocktake", { scope: "finished", customerCode });
  const partNo = (partId: number) => take.lines.find((l) => l.partId === partId)?.partNo ?? "";

  await page.goto(`/stock/stocktakes/${take.id}/count`);
  const code = page.getByLabel("Part or pallet number");
  const quantity = page.getByLabel("Quantity counted");
  await expect(code).toBeFocused({ timeout: 30_000 });
  // No location is chosen for the counter.
  await expect(page.getByRole("button", { name: first, exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // Found by the customer's name, as well as by number and size.
  await code.fill(`counts ${customerCode}`);
  await expect(page.getByRole("heading", { name: /^Lines like/ })).toContainText("(2)");

  // Refused: the 10 goes, so the 0 typed next is 0 and not 100.
  await code.fill("P999999999");
  await code.press("Enter");
  await quantity.pressSequentially("10");
  await quantity.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Not saved: 10 × P999999999");
  await expect(code).toHaveValue("");
  await expect(quantity).toHaveValue("");
  await code.pressSequentially(`P${a.palletId}`);
  await code.press("Enter");
  await quantity.pressSequentially("0");
  await quantity.press("Enter");
  const saved = page.getByRole("status");
  await expect(saved.filter({ hasText: "Counted 0" })).toContainText("Line total 0");

  // The same pallet again: nothing is added until it is said which count is right.
  await code.fill(`P${a.palletId}`);
  await code.press("Enter");
  await quantity.pressSequentially("1,190");
  await quantity.press("Enter");
  const again = page.getByRole("region", { name: /is already counted/ });
  await expect(again).toContainText("Your count of 1,190 is NOT saved yet");
  await again.getByRole("button", { name: "Replace 0 with 1,190" }).click();
  await expect(saved.filter({ hasText: "Counted 1,190" })).toContainText("Line total 1,190");

  // A part counted with the other location chosen: it asks, and counts it where the books have it.
  await page.getByRole("button", { name: first, exact: true }).click();
  await code.fill(partNo(b.partId));
  await code.press("Enter");
  await quantity.pressSequentially("7");
  await quantity.press("Enter");
  const where = page.getByRole("region", { name: /^Where did you count 7/ });
  await where.getByRole("button", { name: new RegExp(`^${second} · book 200`) }).click();
  await expect(saved.filter({ hasText: "Counted 7" })).toContainText(`at ${second}`);
  const after = await rpc<{ lineCount: number }>(request, "getStocktake", { id: take.id });
  expect(after.lineCount).toBe(2);
  await rpc(request, "cancelStocktake", { id: take.id });
});

test("says which open count is in the way of a new one, and counts the rest without it", async ({
  page,
  request,
}) => {
  const location = testCode("OV", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e overlap bay",
  });
  const stocked = async () => {
    const partNo = testCode("OV-", 14);
    const part = await rpc<{ id: number }>(request, "createPart", { kind: "other", partNo });
    await rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: 10,
      reasonText: "ZZ e2e opening stock",
      locationCode: location,
    });
    return partNo;
  };
  await stocked();
  const old = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "material",
    locationCode: location,
  });
  const added = await stocked();

  await page.goto("/stock/stocktakes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "New stocktake" }).click();
  const dialog = page.getByRole("dialog", { name: "New stocktake" });
  await dialog.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: new RegExp(location) }).click();
  await dialog.getByRole("button", { name: "Freeze count list" }).click();
  const blocked = dialog.getByRole("alert");
  await expect(blocked).toContainText("has 1 of the 2 lines");
  await expect(blocked.getByRole("link", { name: `Stocktake ${old.id}` })).toHaveAttribute(
    "href",
    `/stock/stocktakes/${old.id}`,
  );
  await blocked.getByRole("button", { name: "Freeze the other 1 line" }).click();
  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("0 of 1")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: added })).toBeVisible();
  // Nobody has given it a cost, which the count says before it is posted at $0.00.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await expect(page.getByRole("row").filter({ hasText: added })).toContainText("No cost");
  for (const id of [Number(/(\d+)$/.exec(new URL(page.url()).pathname)?.[1]), old.id]) {
    await rpc(request, "cancelStocktake", { id });
  }
});

test("imports the count list it exports", async ({ page, request }) => {
  const location = testCode("X", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: "ZZ e2e export bay",
  });
  const partNo = testCode("XP-", 14);
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: 'ZZ e2e pad; 12" x 9", white',
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 20,
    reasonText: "ZZ e2e opening stock",
    locationCode: location,
  });
  const take = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "material",
    locationCode: location,
  });
  await page.goto(`/stock/stocktakes/${take.id}`);
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click({ timeout: 30_000 });
  const csv = await readFile((await (await saved).path()) ?? "", "utf8");
  // Counted is the first empty cell after Unit, Book and Now.
  const filled = csv.replace("EAC,20,20,,", "EAC,20,20,18,");
  expect(filled).not.toBe(csv);

  await page.getByRole("button", { name: "Import counts" }).click();
  const dialog = page.getByRole("dialog", { name: "Import counts" });
  await dialog.getByLabel("Count file").setInputFiles({
    name: "counted.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(filled),
  });
  await expect(dialog.getByText("1 of 1 row read.")).toBeVisible();
  await dialog.getByRole("button", { name: "Import 1 count" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();

  // The same file again adds nothing: the line is counted.
  await page.getByRole("button", { name: "Import counts" }).click();
  await dialog.getByLabel("Counts", { exact: true }).fill(filled);
  await expect(dialog.getByText("0 of 1 row read.")).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("Already counted");
  await rpc(request, "cancelStocktake", { id: take.id });
});
