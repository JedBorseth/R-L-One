import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { delivery, testDate } from "./transport-helpers.ts";

/**
 * The screens used with a scanner or a finger (docs/ui.md, "Screens for a finger or a scanner"). A
 * scanner types a code and Enter in a few hundredths of a second and doesn't wait for a save: nothing
 * it sends may be dropped, run into the next code, or land in a box it was not meant for.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/** A code as a scanner sends it, wherever the focus is. */
async function scan(page: Page, code: string | number) {
  await page.keyboard.type(String(code));
  await page.keyboard.press("Enter");
}

/** Keeps every `tag` sent from the page waiting until what this gives back is called. */
async function holdBack(page: Page, tag: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes(`"tag":"${tag}"`)) {
      sent += 1;
      await held;
    }
    await route.continue();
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
  return { from, to: await bay(), ids, whereabouts };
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
  await expect(issue.getByLabel("Extra percent")).toHaveValue("5");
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

test("pallets scanned while the last move saves wait their turn", async ({ page, request }) => {
  const { from, to, ids, whereabouts } = await palletsAt(request, [11, 12, 13, 14]);
  const [first, second, third, fourth] = ids as [number, number, number, number];
  await page.goto("/forklift");
  await page.getByRole("button", { name: "Move a pallet" }).click({ timeout: 30_000 });
  const number = page.getByRole("dialog").getByLabel("Pallet number");
  const moving = (id: number) => page.getByRole("dialog", { name: `Move pallet #${id}` });
  await expect(number).toBeFocused();

  // The wrong tag, then the right one: the second takes its place, and is not added to it.
  await scan(page, second);
  await scan(page, first);
  await expect(moving(first)).toContainText(`Now at ${from}`);

  const held = await holdBack(page, "movePallets");
  await moving(first).getByRole("button", { name: to }).click();
  await expect.poll(held.sent).toBe(1);
  await scan(page, second);
  await scan(page, third);
  await expect(page.getByRole("status").filter({ hasText: `After #${first}` })).toContainText(
    `${second}, ${third}`,
  );
  held.release();

  // One after another, each once the one before has its place.
  await expect(moving(second)).toContainText(`Now at ${from}`);
  await moving(second)
    .getByRole("button", { name: `Put at ${to} again` })
    .click();
  await expect(moving(third)).toContainText(`Now at ${from}`);

  // The location's own label, scanned where it goes, puts it there.
  await moving(third).getByLabel("Where to").click();
  await scan(page, to);
  await expect(
    page
      .getByRole("dialog")
      .getByRole("status")
      .filter({ hasText: `#${third}` }),
  ).toContainText(`is at ${to}`);

  // A tag scanned there by mistake is the next pallet, and one scanned with a button last pressed too.
  await scan(page, third);
  await expect(moving(third)).toBeVisible();
  await moving(third).getByLabel("Where to").click();
  await scan(page, fourth);
  await expect(moving(fourth)).toContainText(`Now at ${from}`);
  await expect(number).toBeFocused();
  await moving(fourth).getByRole("button", { name: "Find" }).focus();
  await scan(page, first);
  await expect(moving(first)).toContainText(`Now at ${to}`);

  expect(await whereabouts()).toEqual(
    new Map([
      [first, to],
      [second, to],
      [third, to],
      [fourth, from],
    ]),
  );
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
  // The next sheet off the pile, scanned meanwhile.
  await jobNo.focus();
  await scan(page, three.woNo);
  await expect(page.getByRole("status").filter({ hasText: "Next:" })).toContainText(
    String(three.woNo),
  );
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
  for (const [i, palletId] of ids.entries()) {
    await scan(page, `P${palletId}`);
    await scan(page, 21 + i * 10);
  }
  await expect.poll(held.sent).toBe(1);
  held.release();
  await expect(page.getByRole("status").filter({ hasText: "Counted 31 ×" })).toBeVisible();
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
