import type { Locator, Page } from "@playwright/test";
import { newLocation, startStocktake, stockAt, stockedPart } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { approvedItem, closeWith, customerNamed, orderedItem, orderItem } from "./records.ts";
import { scan } from "./scanner.ts";
import { linksTo, openDialog, panelNamed, press, rowWith, savedFile, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/** A location and an open stocktake of its own, over parts with a pallet each of these quantities. */
async function openCount(rpc: Rpc, quantities: ReadonlyArray<number>, part = {}) {
  const location = await newLocation(rpc);
  const parts: Array<Awaited<ReturnType<typeof stockedPart>>> = [];
  for (const quantity of quantities) {
    parts.push(await stockedPart(rpc, { quantity, locationCode: location, ...part }));
  }
  const take = await rpc.createStocktake({ scope: "material", locationCode: location });
  const counts = () => rpc.listStocktakeCounts({ stocktakeId: take.id });
  return { id: take.id, take, location, parts, counts };
}

const codeBox = (page: Page) => page.getByLabel("Part or pallet number");
const quantityBox = (page: Page) => page.getByLabel("Quantity counted");

/** The green box that says what was counted: `of` is the quantity, and more. */
const counted = (page: Page, of: string) =>
  page.getByRole("status").filter({ hasText: `Counted ${of}` });

/** What asks about an item counted before. */
const askedAgain = (page: Page, partNo: string) =>
  page.getByRole("region", { name: `${partNo} at` });

/** Types a count as a scanner and a quick counter do, waiting for nothing after it. */
async function enterCount(page: Page, code: string, quantity: number | string) {
  await codeBox(page).fill(code);
  await page.keyboard.press("Enter");
  await quantityBox(page).fill(String(quantity));
  await page.keyboard.press("Enter");
}

async function openCountScreen(page: Page, id: number) {
  await page.goto(`/stock/stocktakes/${id}/count`);
  await expect(codeBox(page)).toBeFocused();
}

const COUNT_CALL = /\/rpc\/?(\?.*)?$/;

/** Each count takes this long to save from now on. */
const slowSaves = (page: Page, ms: number) =>
  page.route(COUNT_CALL, async (route) => {
    if (route.request().postData()?.includes('"recordStocktakeCount"')) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
    await route.continue();
  });

test("saves every count typed while the last one is still saving, each on its own pallet", async ({
  page,
  rpc,
}) => {
  const { id, location, parts, counts } = await openCount(
    rpc,
    Array.from({ length: 11 }, () => 50),
  );
  // Each save takes far longer than typing the next count.
  await slowSaves(page, 700);
  await openCountScreen(page, id);
  for (const [i, { palletId }] of parts.entries()) await enterCount(page, `P${palletId}`, 101 + i);

  // The green box names what was saved, down to the last one typed.
  await says(counted(page, "111 ×"), `${parts.at(-1)?.partNo} at ${location}`);
  await expect(page.getByText(/^Saving /)).toHaveCount(0);
  const saved = await counts();
  expect(new Map(saved.map((c) => [c.scannedCode, c.quantity]))).toEqual(
    new Map(parts.map(({ palletId }, i) => [`P${palletId}`, 101 + i])),
  );
  expect(saved).toHaveLength(11);
  await rpc.cancelStocktake({ id });
});

test("asks before counting an item a second time, whoever counted it first", async ({
  page,
  rpc,
  pageAs,
}) => {
  const { id, parts, counts } = await openCount(rpc, [140, 140]);
  const [typed, both] = parts.map((part) => part.partNo) as [string, string];
  await openCountScreen(page, id);

  // Typed again to correct it: replaced, not added.
  await enterCount(page, typed, 140);
  await expect(counted(page, "140 ×")).toBeVisible();
  await enterCount(page, typed, 104);
  const again = askedAgain(page, typed);
  await says(again, "140 by", "Your count of 104 is NOT saved yet.");
  await press(again, "Replace 140 with 104");
  await expect(counted(page, "104 ×")).toContainText("Line total 104");
  await enterCount(page, typed, 6);
  await press(again, "Add 6 more (another place)");
  await expect(counted(page, "6 ×")).toContainText("Line total 110");

  // Two people at the same moment: one is saved, and the other is asked.
  const other = await pageAs(["warehouse"]);

  await openCountScreen(other, id);
  await Promise.all([enterCount(page, both, 139), enterCount(other, both, 138)]);
  await expect
    .poll(
      async () => (await askedAgain(page, both).count()) + (await askedAgain(other, both).count()),
    )
    .toBe(1);
  expect(await counts()).toHaveLength(3);

  await rpc.cancelStocktake({ id });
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
  rpc,
}) => {
  const { id, parts, counts } = await openCount(rpc, [140, 20, 30, 40, 50, 60]);
  const [first, next] = parts.map((part) => part.partNo) as [string, string];
  // A phone with its keyboard up. The save is slow enough to start the next count meanwhile.
  await page.setViewportSize({ width: 390, height: 420 });
  await openCountScreen(page, id);
  await enterCount(page, first, 140);
  await inSight(page, counted(page, "140 ×"));

  await slowSaves(page, 1500);
  await enterCount(page, first, 104);
  await codeBox(page).fill(next);
  await quantityBox(page).fill("1");
  const again = askedAgain(page, first);
  await inSight(page, again.getByText("Your count of 104 is NOT saved yet."));
  await inSight(page, again.getByRole("button", { name: "Replace 140 with 104" }));
  await expect(again).toContainText("The next count you had started is cleared");
  // Nothing else can be counted: no boxes, no list to tap, and a scan is refused out loud.
  await expect(codeBox(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Still to count/ })).toHaveCount(0);
  await scan(page, next);
  await expect(again.getByRole("alert")).toContainText("Answer this first");
  expect((await counts()).map((c) => c.quantity)).toEqual([140]);

  await press(again, "Replace 140 with 104");
  await expect(codeBox(page)).toBeFocused();
  await expect(codeBox(page)).toHaveValue("");
  await inSight(page, counted(page, "104 ×"));
  expect((await counts()).map((c) => c.quantity)).toEqual([104]);

  // Down the list: tapped and counted, it goes on from the line after.
  const toCount = page.getByRole("listitem").filter({ hasText: "book " });
  await expect(toCount).toHaveCount(5);
  const listed = await toCount.allInnerTexts();
  await toCount.nth(2).getByRole("button").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await inSight(page, counted(page, "7 ×"));
  await expect(toCount).toContainText(
    [3, 4, 0, 1].map((n) => (listed[n] ?? "").split("\n")[0] ?? ""),
  );
  await rpc.cancelStocktake({ id });
});

test("counts once when the connection drops during a save, and says what it knows", async ({
  page,
  context,
  rpc,
}) => {
  const { id, parts, counts } = await openCount(rpc, [183, 20]);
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
  await says(counted(page, "19 ×"), `Before that: Counted 183 × ${first}`);
  await expect(waiting).toHaveCount(0);
  expect((await counts()).map((c) => c.quantity)).toEqual([19, 183]);
  await rpc.cancelStocktake({ id });
});

test("freezes a count list, counts by scan on the count screen and posts the variance", async ({
  page,
  rpc,
}) => {
  const location = await newLocation(rpc);
  const { partNo, palletId } = await stockedPart(rpc, { quantity: 20, locationCode: location });

  const dialog = await startStocktake(page, location);
  await expect(page.getByRole("heading", { level: 1, name: "Stocktakes" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Material" }).click();
  await press(dialog, "Freeze count list");

  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible();
  const row = rowWith(page, partNo);
  await expect(row).toContainText("20");
  await expect(page.getByText("0 of 1")).toBeVisible();

  // Count on the touch screen: a pallet number then a part number, as a scanner types them.
  await page.getByRole("link", { name: "Count", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Count · stocktake \d+/ })).toBeVisible();
  const [code, quantity] = [codeBox(page), quantityBox(page)];
  await expect(code).toBeFocused();
  await code.fill(`P${palletId}`);
  await code.press("Enter");
  await expect(quantity).toBeFocused();
  await quantity.fill("10");
  await quantity.press("Enter");
  await says(counted(page, "10"), `${partNo} at ${location}`);
  await expect(code).toBeFocused();
  await code.fill(partNo.toLowerCase());
  await expect(page.getByText(/book 20 pcs · counted so far 10/)).toBeVisible();
  await code.press("Enter");
  await quantity.fill("8");
  await quantity.press("Enter");
  // Its pallet is counted: is this the same stock, or the rest of it?
  await press(askedAgain(page, partNo), "Add 8 more (another pallet)");
  await says(counted(page, "8"), "Line total 18");
  await expect(rowWith(page, `P${palletId}`)).toBeVisible();

  // Back on the stocktake: the variance, then post it.
  await page
    .getByRole("link", { name: /^Stocktake \d+$/ })
    .first()
    .click();
  await page.getByRole("radio", { name: "Variances" }).click();
  await expect(
    rowWith(page, partNo).filter({ has: page.getByRole("cell", { name: "-2", exact: true }) }),
  ).toHaveCount(1);
  const post = await openDialog(page, "Post adjustments", "Post adjustments");
  await closeWith(post, /^Post 1 adjustments/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");

  // In the list, a click anywhere on the stocktake's row opens it, not only its number.
  const stocktakePath = new URL(page.url()).pathname;
  await page.goto("/stock/stocktakes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await rowWith(page, location).getByRole("cell", { name: location }).click();
  await expect(page).toHaveURL((url) => url.pathname === stocktakePath);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");
});

test("posts a line whose stock moved after it was counted only once it is ticked", async ({
  page,
  rpc,
}) => {
  const { id, location, parts } = await openCount(rpc, [100, 50, 30]);
  type Part = (typeof parts)[number];
  const [shipped, still, fixed] = parts as [Part, Part, Part];
  const ship = (part: Part, quantity: number) =>
    rpc.adjustStock({
      confirmSharedStock: true,
      partId: part.partId,
      palletId: part.palletId,
      quantityDelta: -quantity,
      reasonText: "ZZ e2e shipped",
    });
  const count = (part: Part, quantity: number) =>
    rpc.recordStocktakeCount({ stocktakeId: id, code: part.partNo, quantity });
  // One moves before it is counted: nothing to ask. Two move after it.
  await ship(still, 5);
  await count(shipped, 100);
  await count(still, 45);
  await count(fixed, 300);
  await ship(shipped, 40);
  await ship(fixed, 10);

  await page.goto(`/stock/stocktakes/${id}`);
  await expect(page.getByText(/Stock moved on 2 lines after they were counted/)).toBeVisible();
  await page.getByRole("radio", { name: "Moved" }).click();
  const sheet = page.getByRole("region", { name: "Count sheet 1", exact: true });
  await expect(rowWith(sheet, shipped.partNo)).toBeVisible();
  await expect(rowWith(sheet, still.partNo)).toHaveCount(0);

  const post = await openDialog(page, "Post adjustments", "Post adjustments");
  const postButton = post.getByRole("button", { name: /^Post \d+ adjustments/ });
  await expect(post.getByRole("checkbox", { name: `${still.partNo} at` })).toHaveCount(0);
  const tick = (part: Part) =>
    post.getByRole("checkbox", { name: `${part.partNo} at ${location}` });
  // The warning about parts with no cost lists the part too, without its location.
  await says(
    post.getByRole("listitem").filter({ hasText: `${shipped.partNo} at ${location}` }),
    "Stock went from 100 to 60 (-40)",
  );
  await expect(postButton).toBeDisabled();
  await tick(shipped).check();
  // Each line has its own.
  await expect(postButton).toBeDisabled();
  await press(post, "Keep counting");

  // The other was miscounted as well: its counts are a click on its Counted figure away.
  const lineCounts = await openDialog(
    sheet,
    `counts of ${fixed.partNo}`,
    `Counts of ${fixed.partNo}`,
  );
  const change = await openDialog(lineCounts, /^Change count of 300/, "Change count");
  await change.getByLabel("Quantity counted").fill("20");
  await closeWith(change, "Save count");
  await expect(lineCounts).toContainText("Counted 20 ");
  await page.keyboard.press("Escape");

  await press(page, "Post adjustments");
  await tick(shipped).check();
  await tick(fixed).check();
  await postButton.click();
  await expect(post).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");
});

test("asks before deleting a count or cancelling the stocktake", async ({ page, rpc }) => {
  const { id, take, parts } = await openCount(rpc, [30]);
  const partNo = parts[0]?.partNo;
  await rpc.recordStocktakeCount({ stocktakeId: id, lineId: take.lines[0]?.id, quantity: 300 });

  // On the handheld count page the delete button is a full-size touch target, and asks first.
  await page.goto(`/stock/stocktakes/${id}/count`);
  const remove = page.getByRole("button", { name: `Delete count of 300 × ${partNo}` });
  await expect(remove).toBeVisible();
  const box = await remove.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await remove.click();
  const confirm = page.getByRole("alertdialog", { name: /Delete this count of 300/ });
  await closeWith(confirm, "Keep it");
  await expect(remove).toBeVisible();
  await remove.click();
  await closeWith(confirm, "Delete count");
  await expect(page.getByText(`Count of 300 × ${partNo} deleted`)).toBeVisible();
  await expect(remove).toHaveCount(0);

  // Cancelling the stocktake asks too, and goes back to the list once it is done.
  await page.goto(`/stock/stocktakes/${id}`);
  await press(page, "Cancel stocktake", { timeout: 30_000 });
  const cancel = page.getByRole("alertdialog", { name: `Cancel stocktake ${id}?` });
  await press(cancel, "Cancel stocktake");
  await expect(page.getByText(`Stocktake ${id} cancelled`)).toBeVisible();
  await expect(page).toHaveURL(/\/stock\/stocktakes$/);
});

test("shows the customer's reference for finished stock on the count list", async ({
  page,
  rpc,
}) => {
  const location = await newLocation(rpc);
  const customerRef = `ZZ-REF-${testCode()}`;
  const { specNo, partId } = await orderedItem(rpc, "ZZ Stocktake", { customerRef });
  await stockAt(rpc, partId, 40, location);
  const take = await rpc.createStocktake({ scope: "finished", locationCode: location });

  // The count list names each box as the customer does, as the old system's sheets do.
  // Wide enough for that column, which a narrower screen may leave out to fit.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.goto(`/stock/stocktakes/${take.id}`);
  await expect(page.getByRole("columnheader", { name: "Customer ref" })).toBeVisible();
  await expect(rowWith(page, specNo)).toContainText(customerRef);

  // The counter sees it too, once the part is scanned.
  await page.getByRole("link", { name: "Count", exact: true }).click();
  const code = codeBox(page);
  await expect(code).toBeFocused();
  await code.fill(specNo);
  await expect(page.getByText(`${customerRef} · ${location} · book 40`)).toBeVisible();

  // The customer's own number is no part number, and finds the line all the same.
  await code.fill(customerRef);
  await press(page, new RegExp(customerRef));
  await expect(code).toHaveValue(new RegExp(specNo));
  await expect(quantityBox(page)).toBeFocused();
});

test("lists on a part's page the stocktakes it was counted on", async ({ page, rpc }) => {
  const { id, take, location, parts } = await openCount(rpc, [25]);
  // Counted and found right: posting moves no stock.
  await rpc.recordStocktakeCount({ stocktakeId: id, lineId: take.lines[0]?.id, quantity: 25 });
  await rpc.postStocktake({ id });

  await page.goto(`/stock/${parts[0]?.partId}`);
  const stocktakes = panelNamed(page, "Stocktakes", { exact: true });
  const row = rowWith(stocktakes, location);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Posted");
  // Book and counted agree.
  await expect(row.getByRole("cell", { name: "25", exact: true })).toHaveCount(2);

  await row.getByRole("link", { name: String(id), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/stock/stocktakes/${id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Posted");
});

test("values the stock counted by line and by count sheet, for staff who see costs", async ({
  page,
  rpc,
  pageAs,
}) => {
  const location = await newLocation(rpc);
  // Part numbers in order, one line to a sheet: the counted part is sheet 1, the other sheet 2.
  const stem = testCode("VL-", 12);
  const [countedNo, missedNo] = [`${stem}-A`, `${stem}-B`];
  const at = { locationCode: location };
  const { partId } = await stockedPart(rpc, {
    ...at,
    partNo: countedNo,
    sheetCost: 2.5,
    quantity: 20,
  });
  await stockedPart(rpc, { ...at, partNo: missedNo, sheetCost: 4, quantity: 10 });
  const take = await rpc.createStocktake({
    scope: "material",
    locationCode: location,
    linesPerSheet: 1,
  });
  expect(take.sheets).toBe(2);
  // 18 of the 20 are there, at 2.50 each; nobody counts the other part.
  await rpc.recordStocktakeCount({
    stocktakeId: take.id,
    lineId: take.lines.find((l) => l.partId === partId)?.id,
    quantity: 18,
  });

  // Wide enough that the count list leaves no column out.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.goto(`/stock/stocktakes/${take.id}`);
  const figure = (label: string) =>
    page.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::p");
  await expect(figure("Book value")).toHaveText("$90.00");
  await expect(figure("Counted value")).toHaveText("$45.00");

  // Each count sheet is valued under its lines.
  const sheet = (n: number) => page.getByRole("region", { name: `Count sheet ${n}`, exact: true });
  await expect(sheet(1).getByRole("columnheader", { name: "Counted value" })).toBeVisible();
  await expect(rowWith(sheet(1), countedNo)).toContainText("$45.00");
  await expect(sheet(1)).toContainText("Sheet value: book $50.00 · counted $45.00 · variance");
  // Nobody has counted sheet 2: its count has no value yet, which is not a value of zero.
  await expect(sheet(2)).toContainText("Sheet value: book $40.00 · counted — · variance $0.00");

  // A filter hides lines, but a sheet's value still covers every line on it.
  await page.getByRole("radio", { name: "Variances" }).click();
  await expect(sheet(2)).toHaveCount(0);
  await says(sheet(1), "Sheet value (every line on the sheet): book $50.00 · counted $45.00");

  // The CSV carries each line's counted value, empty where nothing is counted.
  const { lines } = await savedFile(page, "Export CSV");
  const [header, ...rows] = lines.map((line) => line.split(","));
  const column = header?.indexOf("Counted value") ?? -1;
  expect(column).toBeGreaterThan(0);
  const countedValueOf = (partNo: string) => rows.find((row) => row.includes(partNo))?.[column];
  expect(countedValueOf(countedNo)).toBe("45");
  expect(countedValueOf(missedNo)).toBe("");

  // Values are costs: staff without them see the count list and no values.
  const viewer = await pageAs(["readonly"]);

  await viewer.goto(`/stock/stocktakes/${take.id}`);
  await says(viewer.getByRole("region", { name: "Count sheet 1", exact: true }), countedNo);
  await expect(viewer.getByText("Counted value", { exact: true })).toHaveCount(0);
  await expect(viewer.getByText(/Sheet value/)).toHaveCount(0);
  await expect(viewer.getByText("$45.00")).toHaveCount(0);
});

test("leaves nothing of a refused count behind, and asks about the wrong location and a second count", async ({
  page,
  rpc,
}) => {
  // Two locations of its own, and a customer's stock, so the list has several and only its own.
  const [first, second] = [await newLocation(rpc), await newLocation(rpc)];
  const customerCode = await customerNamed(rpc, "ZZ Counts");
  const stocked = async (location: string) => {
    const specNo = await approvedItem(rpc, customerCode, "ZZ counted RSC");
    const { partId } = (await orderItem(rpc, specNo, 1000)).line;
    return { partId, palletId: (await stockAt(rpc, partId, 200, location)).id };
  };
  const a = await stocked(first);
  const b = await stocked(second);
  const take = await rpc.createStocktake({ scope: "finished", customerCode });
  const partNo = (partId: number) => take.lines.find((l) => l.partId === partId)?.partNo ?? "";

  await openCountScreen(page, take.id);
  const [code, quantity] = [codeBox(page), quantityBox(page)];
  // No location is chosen for the counter.
  await expect(page.getByRole("button", { name: first, exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // Found by the customer's name, as well as by number and size.
  await code.fill(`counts ${customerCode}`);
  await expect(page.getByRole("heading", { name: /^Lines like/ })).toContainText("(2)");

  // Refused: the 10 goes, so the 0 typed next is 0 and not 100.
  await enterCount(page, "P999999999", "10");
  await expect(page.getByRole("alert")).toContainText("Not saved: 10 × P999999999");
  await expect(code).toHaveValue("");
  await expect(quantity).toHaveValue("");
  await code.pressSequentially(`P${a.palletId}`);
  await code.press("Enter");
  await quantity.pressSequentially("0");
  await quantity.press("Enter");
  await expect(counted(page, "0")).toContainText("Line total 0");

  // The same pallet again: nothing is added until it is said which count is right.
  await enterCount(page, `P${a.palletId}`, "1,190");
  const again = page.getByRole("region", { name: /is already counted/ });
  await expect(again).toContainText("Your count of 1,190 is NOT saved yet");
  await press(again, "Replace 0 with 1,190");
  await expect(counted(page, "1,190")).toContainText("Line total 1,190");

  // A part counted with the other location chosen: it asks, and counts it where the books have it.
  await press(page, first, { exact: true });
  await code.fill(partNo(b.partId));
  await code.press("Enter");
  await quantity.pressSequentially("7");
  await quantity.press("Enter");
  const where = page.getByRole("region", { name: /^Where did you count 7/ });
  await press(where, new RegExp(`^${second} · book 200`));
  await expect(counted(page, "7")).toContainText(`at ${second}`);
  const after = await rpc.getStocktake({ id: take.id });
  expect(after.lineCount).toBe(2);
  await rpc.cancelStocktake({ id: take.id });
});

test("says which open count is in the way of a new one, and counts the rest without it", async ({
  page,
  rpc,
}) => {
  const location = await newLocation(rpc);
  await stockedPart(rpc, { quantity: 10, locationCode: location });
  const old = await rpc.createStocktake({ scope: "material", locationCode: location });
  const { partNo: added } = await stockedPart(rpc, { quantity: 10, locationCode: location });

  const dialog = await startStocktake(page, location);
  await press(dialog, "Freeze count list");
  const blocked = dialog.getByRole("alert");
  await expect(blocked).toContainText("has 1 of the 2 lines");
  await linksTo(blocked, `Stocktake ${old.id}`, `/stock/stocktakes/${old.id}`);
  await press(blocked, "Freeze the other 1 line");
  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible();
  await expect(page.getByText("0 of 1")).toBeVisible();
  await expect(rowWith(page, added)).toBeVisible();
  // Nobody has given it a cost, which the count says before it is posted at $0.00.
  await page.setViewportSize({ width: 1800, height: 1000 });
  await expect(rowWith(page, added)).toContainText("No cost");
  await rpc.cancelStocktake({ id: Number(/(\d+)$/.exec(new URL(page.url()).pathname)?.[1]) });
  await rpc.cancelStocktake({ id: old.id });
});

test("imports the count list it exports", async ({ page, rpc }) => {
  const { id } = await openCount(rpc, [20], { description: 'ZZ e2e pad; 12" x 9", white' });
  await page.goto(`/stock/stocktakes/${id}`);
  const { text: csv } = await savedFile(page, "Export CSV");
  // Counted is the first empty cell after Unit, Book and Now.
  const filled = csv.replace("EAC,20,20,,", "EAC,20,20,18,");
  expect(filled).not.toBe(csv);

  const dialog = await openDialog(page, "Import counts", "Import counts");
  await dialog.getByLabel("Count file").setInputFiles({
    name: "counted.csv",
    mimeType: "text/csv",
    // As it was saved: with the mark spreadsheets put first.
    buffer: Buffer.from(`\uFEFF${filled}`),
  });
  await expect(dialog.getByText("1 of 1 row read.")).toBeVisible();
  await closeWith(dialog, "Import 1 count");
  await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();

  // The same file again adds nothing: the line is counted.
  await press(page, "Import counts");
  await dialog.getByLabel("Counts", { exact: true }).fill(filled);
  await expect(dialog.getByText("0 of 1 row read.")).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("Already counted");
  await rpc.cancelStocktake({ id });
});
