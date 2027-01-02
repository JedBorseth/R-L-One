import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, stubPrint, testCode } from "./print-helpers.ts";
import { handOver, scan } from "./scanner.ts";

/**
 * Receiving from the forklift's "Deliveries coming in", and the other windows and pages its screen
 * and the floor's lead to, with a finger and a scanner (docs/ui.md, "Screens for a finger or a
 * scanner"): a number typed over replaces the old one, a tag scanned is never a count, and nothing
 * is booked until Book receipt is pressed. ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/**
 * A purchase order of one line due today, and how much of it is received. Its supplier sells board
 * of `gradeId`, when it is for board.
 */
async function dueToday(
  request: APIRequestContext,
  type: "sundry" | "board",
  line: Record<string, unknown>,
  gradeId?: number,
) {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  if (gradeId !== undefined) {
    await rpc(request, "upsertSupplierMaterial", {
      materialId: gradeId,
      supplierCode,
      bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
    });
  }
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type,
    supplierCode,
    lines: [{ price: 1, dueOn: businessToday(), ...line }],
  });
  const received = async () =>
    (
      await rpc<{ lines: ReadonlyArray<{ receivedQty: number }> }>(request, "getPurchaseOrder", {
        poNo,
      })
    ).lines.map((l) => l.receivedQty);
  return { poNo, received };
}

/** Opens Receive on the PO's line of the forklift's list. */
async function openReceive(page: Page, poNo: number) {
  await page.goto("/expected-deliveries/forklift");
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  const row = page.getByRole("row").filter({ hasText: `PO ${poNo}/1` });
  await row.getByRole("button", { name: "Receive" }).tap({ timeout: 30_000 });
  await expect(receive).toBeVisible({ timeout: 30_000 });
  return receive;
}

/** Taps a box and types in it, slower than a scanner. */
async function tapAndType(page: Page, box: Locator, text: string) {
  await box.tap();
  await page.keyboard.type(text, { delay: 120 });
  await handOver(page);
}

/** A load tag printed before its barcode said P: three digits, since one or two are a count. */
const OLD_TAG = "350";

test("on Deliveries coming in a count is typed over, and no scan is a count or books one", async ({
  page,
  request,
}) => {
  const { poNo, received } = await dueToday(request, "sundry", {
    description: "ZZ e2e widgets",
    quantity: 1000,
    unitCode: "EAC",
  });
  const receive = await openReceive(page, poNo);
  const count = receive.getByLabel("Quantity received for line 1");
  const adviceNote = receive.getByLabel("Supplier advice note");
  const wasScan = page.getByText("That was a scan, not a count");

  await tapAndType(page, count, "7");
  await expect(count).toHaveValue("7");
  // A delivery note's number is scanned where it belongs, and its Enter books nothing.
  await adviceNote.tap();
  await scan(page, "447100");
  await expect(adviceNote).toHaveValue("447100");
  await expect(receive).toBeVisible();

  await handOver(page);
  await tapAndType(page, count, "50");
  await expect(count).toHaveValue("50");
  await scan(page, OLD_TAG);
  await expect(wasScan).toBeVisible();
  await expect(count).toHaveValue("50");
  await handOver(page);
  await scan(page, "P100");
  await expect(wasScan).toBeVisible();
  await expect(count).toHaveValue("50");
  // Marked when a tag is scanned by mistake, it stays marked: what is typed next replaces it.
  await adviceNote.tap();
  await count.tap();
  await handOver(page);
  await scan(page, OLD_TAG);
  await expect(count).toHaveValue("50");
  await page.keyboard.type("70", { delay: 120 });
  await expect(count).toHaveValue("70");
  // Not marked, its cursor stays where it was.
  await count.evaluate((box: HTMLInputElement) => box.setSelectionRange(1, 1));
  await handOver(page);
  await scan(page, "P100");
  await expect(count).toHaveValue("70");
  await page.keyboard.type("5");
  await expect(count).toHaveValue("750");
  await page.keyboard.press("Home");
  await page.keyboard.press("Delete");
  await expect(count).toHaveValue("50");
  await expect(receive).toBeVisible();
  expect(await received()).toEqual([0]);

  await receive.getByRole("button", { name: "Book receipt" }).dblclick();
  await expect(receive).toBeHidden({ timeout: 30_000 });
  expect(await received()).toEqual([50]);
});

test("a tag scanned over a count of board says so, and leaves it", async ({ page, request }) => {
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: testCode(),
    description: "ZZ e2e scanned board",
  });
  const board = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const { poNo, received } = await dueToday(
    request,
    "board",
    { partId: board.id, quantity: 40 },
    material.id,
  );
  const receive = await openReceive(page, poNo);
  const count = receive.getByLabel("Quantity received for line 1");
  // Board goes to no location, so nothing in the window takes scans of its own.
  await expect(receive.getByRole("combobox", { name: "Put in" })).toHaveCount(0);
  await tapAndType(page, count, "8");
  await scan(page, "P721");
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(count).toHaveValue("8");
  await handOver(page);
  await scan(page, OLD_TAG);
  await expect(count).toHaveValue("8");
  await expect(receive).toBeVisible();
  expect(await received()).toEqual([0]);
});

test("Move a pallet opened by a scan closes without asking, and the next tag opens it", async ({
  page,
  request,
}) => {
  const location = testCode("SC", 10);
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: `ZZ e2e bay ${location}`,
  });
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo: testCode("SCP-", 14),
    description: "ZZ e2e scanned widget",
  });
  const pallet = async () =>
    (
      await rpc<{ id: number }>(request, "adjustStock", {
        confirmSharedStock: true,
        partId: part.id,
        quantityDelta: 10,
        reasonText: "ZZ e2e opening stock",
        locationCode: location,
      })
    ).id;
  const first = await pallet();
  const second = await pallet();
  await page.goto("/forklift");
  await expect(page.getByRole("button", { name: "Move a pallet" })).toBeVisible({
    timeout: 30_000,
  });
  await scan(page, `P${first}`);
  const move = page.getByRole("dialog", { name: `Move pallet #${first}` });
  await expect(move).toContainText(`Now at ${location}`);
  await move.getByRole("button", { name: "Close" }).tap();
  await expect(move).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await scan(page, `P${second}`);
  await expect(page.getByRole("dialog", { name: `Move pallet #${second}` })).toContainText(
    `Now at ${location}`,
  );
});

test("on the tags printed from a machine's tablet a number is typed over, and never scanned", async ({
  page,
  request,
}) => {
  await stubPrint(page);
  const { woNo } = await newJob(request);
  await page.goto(`/production/${woNo}/tag?from=floor&pallets=2&each=90`);
  const each = page.getByLabel("Quantity on each pallet");
  await expect(each).toHaveValue("90", { timeout: 30_000 });
  await tapAndType(page, each, "100");
  await expect(each).toHaveValue("100");
  await scan(page, OLD_TAG);
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(each).toHaveValue("100");
  await expect(page).toHaveURL(/each=100/);
});
