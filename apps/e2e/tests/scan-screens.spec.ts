import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { handOver, scan, typeByHand } from "./scanner.ts";
import { delivery, testDate } from "./transport-helpers.ts";

/**
 * The screens used with a scanner or a finger (docs/ui.md, "Screens for a finger or a scanner"). A
 * scanner types a code and Enter in a few hundredths of a second and doesn't wait for a save: nothing
 * it sends may be dropped, run into the next code, or land in a box it was not meant for.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/** Keeps every `tag` sent from the page (`about` this) waiting until what this gives back is called. */
async function holdBack(page: Page, tag: string, about = "") {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes(`"tag":"${tag}"`) && body.includes(about)) {
      sent += 1;
      await held;
    }
    await route.fallback();
  });
  return { release: () => release(), sent: () => sent };
}

/** A ZZ location, and a pallet of each of these quantities of one part there. */
async function palletsAt(request: APIRequestContext, quantities: ReadonlyArray<number>) {
  const bay = async () => {
    const code = testCode("SC", 10);
    await rpc(request, "upsertReferenceCode", {
      kind: "location",
      code,
      description: `ZZ e2e bay ${code}`,
    });
    return code;
  };
  const from = await bay();
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo: testCode("SCP-", 14),
    description: "ZZ e2e scanned widget",
  });
  const ids: Array<number> = [];
  for (const quantityDelta of quantities) {
    const pallet = await rpc<{ id: number }>(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta,
      reasonText: "ZZ e2e opening stock",
      locationCode: from,
    });
    ids.push(pallet.id);
  }
  const whereabouts = async () =>
    new Map(
      (
        await rpc<ReadonlyArray<{ id: number; locationCode: string }>>(request, "listPallets", {
          partId: part.id,
        })
      ).map((p) => [p.id, p.locationCode]),
    );
  return { from, to: await bay(), ids, whereabouts, partId: part.id };
}

test("a job sheet scanned over Issue board changes nothing, before or while it saves", async ({
  page,
  request,
}) => {
  const grade = testCode();
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e scanned board",
  });
  const board = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: board.id,
    quantityDelta: 2000,
    reasonText: "ZZ e2e board",
  });
  const { woNo, machineCode } = await newJob(request, { stockBoardPartId: board.id });

  // Scanned before the machine has loaded, the job opens once it has.
  const loading = await holdBack(page, "floorMachine");
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await scan(page, woNo);
  loading.release();
  await expect(page.getByRole("article", { name: `Job ${woNo}` })).toBeVisible();
  await page.getByRole("button", { name: "Issue board" }).click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  await expect(sheets).toHaveValue("1050");

  // No box has the cursor: a tablet's keyboard stays down, and a scan has nowhere to be typed.
  await expect(issue).toBeFocused();
  await scan(page, woNo);
  await scan(page, woNo);
  const percent = issue.getByLabel("Extra percent");
  await expect(percent).toHaveValue("5");
  // Nor is it typed in the box that was tapped last.
  await percent.click();
  await scan(page, woNo);
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(percent).toHaveValue("5");
  await expect(sheets).toHaveValue("1050");

  const held = await holdBack(page, "issueMaterial");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect.poll(held.sent).toBe(1);
  await scan(page, woNo);
  await scan(page, woNo);
  held.release();
  await expect(issue).toBeHidden();
  const { materialIssues } = await rpc<{
    materialIssues: ReadonlyArray<{ quantity: number }>;
  }>(request, "getWorksOrder", { woNo });
  expect(materialIssues.map((i) => i.quantity)).toEqual([1050]);
});

test("no key starts or books anything on the tablet, and a scan is never a count", async ({
  page,
  request,
}) => {
  const { woNo, machineCode, code } = await newJob(request);
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  const job = () =>
    rpc<{
      operations: ReadonlyArray<{ id: number }>;
      bookings: ReadonlyArray<{ goodQty: number; scrapQty: number }>;
    }>(request, "getWorksOrder", { woNo });
  await rpc(request, "startTimer", {
    machineCode,
    operationId: (await job()).operations[0]!.id,
    kind: "run",
    operatorCode,
  });
  await page.goto(`/floor?machine=${machineCode}`);
  const clock = page.getByRole("region", { name: "Running timer" });
  await expect(clock.getByRole("heading")).toHaveText("Run", { timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  const said = page.getByText("That was a scan, not a count");

  // A window of buttons only: nothing in it has the focus, for a scan or a stray Enter to press.
  await page.getByRole("button", { name: "Downtime" }).click();
  await expect(dialog).toBeFocused();
  await page.keyboard.press("Enter");
  await scan(page, "GL1", woNo, "7");
  await page.keyboard.press("Space");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  // Nor the button pressed last, which has the focus again.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(clock.getByRole("heading")).toHaveText("Run");

  await page.getByRole("button", { name: "Stop" }).click();
  const good = dialog.getByRole("textbox", { name: "Good" });
  await expect(good).toBeFocused();
  await scan(page, woNo);
  await expect(said).toBeVisible();
  await expect(good).toHaveValue("");
  await good.fill("12");
  await dialog.getByRole("textbox", { name: "Scrap" }).click();
  await scan(page, `P${woNo}`, woNo);
  await expect(dialog.getByRole("textbox", { name: "Scrap" })).toHaveValue("");
  await expect(good).toHaveValue("12");
  await expect(dialog).toBeVisible();
  expect((await job()).bookings).toEqual([]);
});

test("five pallets are moved by ten scans, whatever still loads or saves", async ({
  page,
  request,
}) => {
  const { from, to, ids, whereabouts } = await palletsAt(request, [11, 12, 13, 14, 15]);
  const other = await palletsAt(request, []);
  // Tag, label, tag, label, with nothing touched in between.
  const places = ids.map((_, i) => (i % 2 === 0 ? to : other.to));
  const codes = ids.flatMap((id, i) => [id, places[i]!]);
  const locations = await holdBack(page, "listReferenceCodes", '"kind":"location"');
  const moves = await holdBack(page, "movePallets");
  await page.goto("/forklift");
  await page.getByRole("button", { name: "Move a pallet" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Pallet number")).toBeFocused();
  await scan(page, ...codes.slice(0, 4));
  await expect(dialog).toContainText("Waiting for the locations to load");
  locations.release();
  await expect.poll(moves.sent).toBe(1);
  await scan(page, ...codes.slice(4));
  await expect(dialog.getByRole("status").filter({ hasText: "Saving" })).toContainText(
    `#${ids[4]} to ${places[4]}`,
  );
  expect(await whereabouts()).toEqual(new Map(ids.map((id) => [id, from])));
  moves.release();
  await expect(dialog.getByRole("status")).toContainText(`#${ids[4]} is at ${places[4]}`);
  // Each of them once.
  expect(moves.sent()).toBe(5);
  expect(await whereabouts()).toEqual(new Map(ids.map((id, i) => [id, places[i]!])));
});

test("a tag and a location's label are told apart in either box", async ({ page, request }) => {
  const { from, to, ids, whereabouts } = await palletsAt(request, [11, 12, 13]);
  const [first, second, third] = ids as [number, number, number];
  const locations = await holdBack(page, "listReferenceCodes", '"kind":"location"');
  await page.goto("/forklift");
  await page.getByRole("button", { name: "Move a pallet" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  const number = dialog.getByLabel("Pallet number");
  const where = dialog.getByLabel("Where to");
  const moving = (id: number) => page.getByRole("dialog", { name: `Move pallet #${id}` });

  await number.fill(String(first));
  await number.press("Enter");
  await expect(moving(first)).toContainText(`Now at ${from}`);
  await expect(dialog).toContainText("Loading the locations");
  await expect(dialog.getByText("No location matches.")).toHaveCount(0);
  locations.release();
  await expect(dialog.getByRole("button", { name: to })).toBeVisible();

  // The next tag, scanned where the location goes: the one before stays, and is one press away.
  await where.click();
  await scan(page, second);
  await expect(moving(second)).toContainText(`Now at ${from}`);
  await expect(number).toHaveValue(String(second));
  // A location's label, scanned where the pallet goes.
  await number.click();
  await scan(page, to);
  await expect(dialog.getByRole("status").filter({ hasText: "is at" })).toContainText(
    `#${second} is at ${to}`,
  );
  await dialog.getByRole("button", { name: `#${first}`, exact: true }).click();
  await expect(moving(first)).toContainText(`Now at ${from}`);
  await dialog.getByRole("button", { name: `Put at ${to} again` }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "is at" })).toContainText(
    `#${first} is at ${to}`,
  );

  // What is no pallet and no location is said, and the next ones still go.
  await scan(page, "ZZ-NOT-ONE");
  await expect(dialog.getByRole("alert")).toContainText("neither a pallet nor a location");
  await scan(page, 999_999_999, to, third, to);
  await expect(dialog.getByRole("alert")).toContainText("No pallet #999999999 in stock");
  await expect(dialog.getByRole("status").filter({ hasText: "is at" })).toContainText(
    `#${third} is at ${to}`,
  );
  expect(await whereabouts()).toEqual(new Map(ids.map((id) => [id, to])));
});

test("a transfer takes the load tag and the location's label with the cursor in Quantity", async ({
  page,
  request,
}) => {
  const { to, ids, partId } = await palletsAt(request, [11, 12]);
  await page.goto(`/stock/${partId}`);
  await page.getByRole("button", { name: "Transfer" }).click({ timeout: 30_000 });
  const form = page.getByRole("dialog", { name: "Transfer stock" });
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText("Choose");
  const quantity = form.getByLabel("Quantity");
  await quantity.fill("3");
  await expect(form.getByRole("combobox", { name: "To location" })).toBeVisible();
  await scan(page, ids[1]!, to);
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText(`#${ids[1]}`);
  await expect(form.getByRole("combobox", { name: "To location" })).toContainText(to);
  await expect(quantity).toHaveValue("3");
});

test("a location's label scanned while receiving is where the goods go, and no quantity", async ({
  page,
  request,
}) => {
  const { to, partId } = await palletsAt(request, []);
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [{ partId, quantity: 40, price: 1 }],
  });
  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  const quantity = receive.getByLabel("Quantity received for line 1");
  await expect(receive.getByRole("combobox", { name: "Put in" })).toBeVisible();
  await quantity.fill("25");
  await scan(page, to);
  await expect(receive.getByRole("combobox", { name: "Put in" })).toContainText(to);
  await expect(quantity).toHaveValue("25");
  await expect(receive).toBeVisible();
});

test("the batch takes jobs scanned at once, Enter and Ctrl+Enter, and no typing while it saves", async ({
  page,
  request,
}) => {
  const [one, two, three] = [
    await newJob(request),
    await newJob(request),
    await newJob(request),
  ] as const;
  const operator = `ZZ Operator ${one.code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${one.code.slice(-4)}`,
    description: operator,
  });
  await page.goto("/bookings/batch");
  // The list of operators comes with the page's own code: once it opens, the page can be used.
  await expect(async () => {
    await page.getByRole("combobox", { name: "Operator", exact: true }).click();
    await page.getByRole("option", { name: operator }).click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

  const good = (woNo: number) => page.getByLabel(`Good, job ${woNo} step 10`);
  const looked = await holdBack(page, "getWorksOrder");
  const jobNo = page.getByLabel("Job no.");
  await jobNo.click();
  await scan(page, one.woNo);
  await scan(page, two.woNo);
  looked.release();
  await expect(good(one.woNo)).toBeVisible();
  await expect(good(two.woNo)).toBeVisible();
  await expect(jobNo).toHaveValue("");
  await page.unroute(/\/rpc\/?(\?.*)?$/);

  await good(one.woNo).fill("1");
  await good(one.woNo).press("Enter");
  await expect(page.getByLabel(`Complete, job ${one.woNo} step 10`)).toBeFocused();
  const held = await holdBack(page, "bookProductionBatch");
  await good(one.woNo).press("Control+Enter");
  await expect.poll(held.sent).toBe(1);
  await good(one.woNo).pressSequentially("7");
  await expect(good(one.woNo)).toHaveValue("1");
  // The next sheet off the pile, scanned meanwhile with the cursor still in a count.
  await handOver(page);
  await scan(page, three.woNo);
  await expect(page.getByRole("status").filter({ hasText: "Next:" })).toContainText(
    String(three.woNo),
  );
  await expect(good(one.woNo)).toHaveValue("1");
  held.release();
  await expect(good(one.woNo)).toBeHidden();
  await expect(good(three.woNo)).toBeVisible();
  const { bookings } = await rpc<{ bookings: ReadonlyArray<{ goodQty: number }> }>(
    request,
    "getWorksOrder",
    { woNo: one.woNo },
  );
  expect(bookings.map((b) => b.goodQty)).toEqual([1]);
});

test("a stocktake takes two scans made while the first count saves", async ({ page, request }) => {
  const { from, ids } = await palletsAt(request, [20, 30]);
  const { id } = await rpc<{ id: number }>(request, "createStocktake", {
    scope: "material",
    locationCode: from,
  });
  await page.goto(`/stock/stocktakes/${id}/count`);
  await expect(page.getByLabel("Part or pallet number")).toBeFocused({ timeout: 30_000 });
  const held = await holdBack(page, "recordStocktakeCount");
  const [code, quantity] = [
    page.getByLabel("Part or pallet number"),
    page.getByLabel("Quantity counted"),
  ];
  for (const [i, palletId] of ids.entries()) {
    await scan(page, `P${palletId}`);
    await expect(quantity).toBeFocused();
    await typeByHand(page, 21 + i * 10);
  }
  await expect.poll(held.sent).toBe(1);
  held.release();
  await expect(page.getByRole("status").filter({ hasText: "Counted 31 ×" })).toBeVisible();

  // Scanned where the count goes, a pallet is the one to count, and never how many.
  await scan(page, `P${ids[0]}`, `P${ids[1]}`);
  await expect(code).toHaveValue(`P${ids[1]}`);
  await expect(quantity).toHaveValue("");
  await quantity.fill("5");
  await scan(page, `P${ids[0]}`);
  await expect(page.getByRole("alert")).toContainText("Add the count of 5");
  await expect(code).toHaveValue(`P${ids[1]}`);
  await expect(quantity).toHaveValue("5");
  const counts = await rpc<ReadonlyArray<{ scannedCode: string; quantity: number }>>(
    request,
    "listStocktakeCounts",
    { stocktakeId: id },
  );
  expect(new Map(counts.map((c) => [c.scannedCode, c.quantity]))).toEqual(
    new Map(ids.map((palletId, i) => [`P${palletId}`, 21 + i * 10])),
  );
  await rpc(request, "cancelStocktake", { id });
});

test("on the driver's phone no keyboard covers the reasons, and a delivery being sent takes no typing", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const [driverCode, truckCode] = [testCode().slice(0, 8), testCode().slice(0, 8)];
  await rpc(request, "saveDriver", { code: driverCode, name: `ZZ Driver ${driverCode}` });
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
    usualDriverCode: driverCode,
  });
  const drop = await delivery(request, testDate(), { lat: 49.1, lng: -122.3 });
  await rpc(request, "createTrip", {
    tripDate: businessToday(),
    truckCode,
    despatchNos: [drop.despatchNo],
  });
  await page.goto(`/driver?driver=${driverCode}`);
  const stop = page.getByRole("listitem", { name: `Stop 1: ${drop.name}` });
  await stop.getByRole("button", { name: /^Not delivered/ }).click({ timeout: 30_000 });
  const failed = page.getByRole("dialog");
  await expect(failed).toBeFocused();
  await failed.getByRole("button", { name: "Cancel" }).click();

  await stop.getByRole("button", { name: /^Deliver/ }).click();
  const receiver = page.getByLabel("Received by");
  await receiver.fill("ZZ Dana Dock");
  await receiver.press("Enter");
  await expect(receiver).not.toBeFocused();
  const note = page.getByLabel("Note (optional)");
  await note.fill("dock 3");
  const pad = page.getByLabel(/^Signature: sign/);
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 70, { steps: 8 });
  await page.mouse.up();
  const held = await holdBack(page, "recordDelivery");
  await page.getByRole("button", { name: "Confirm delivery" }).click();
  await expect.poll(held.sent).toBe(1);
  await note.pressSequentially(" late");
  await expect(note).toHaveValue("dock 3");
  held.release();
  await expect(page.getByText("Signed and sent to the office.")).toBeVisible();
});
