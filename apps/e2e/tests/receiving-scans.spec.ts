import type { Locator, Page } from "@playwright/test";
import { businessToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { boughtPart, newBay, sheetOf, stockIn, sundryPo } from "./office-helpers.ts";
import { newJob, stubPrint } from "./print-helpers.ts";
import { millGrade } from "./records.ts";
import { handOver, scan } from "./scanner.ts";
import { rowWith } from "./screen.ts";

/**
 * Receiving from the forklift's "Deliveries coming in", and the other windows and pages its screen
 * and the floor's lead to, with a finger and a scanner (docs/ui.md, "Screens for a finger or a
 * scanner"): a number typed over replaces the old one, a tag scanned is never a count, and nothing
 * is booked until Book receipt is pressed. ZZ data only.
 */
test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/** How much of each of a PO's lines is received. */
const received = async (rpc: Rpc, poNo: number) =>
  (await rpc.getPurchaseOrder({ poNo })).lines.map((l) => l.receivedQty);

/** Opens Receive on the PO's line of the forklift's list. */
async function openReceive(page: Page, poNo: number) {
  await page.goto("/expected-deliveries/forklift");
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  const row = rowWith(page, `PO ${poNo}/1`);
  await row.getByRole("button", { name: "Receive" }).tap({ timeout: 30_000 });
  await expect(receive).toBeVisible();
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
  rpc,
}) => {
  const { poNo } = await sundryPo(rpc, "ZZ Mill", {
    description: "ZZ e2e widgets",
    quantity: 1000,
    unitCode: "EAC",
    price: 1,
    dueOn: businessToday(),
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
  expect(await received(rpc, poNo)).toEqual([0]);

  await receive.getByRole("button", { name: "Book receipt" }).dblclick();
  await expect(receive).toBeHidden();
  expect(await received(rpc, poNo)).toEqual([50]);
});

test("a tag scanned over a count of board says so, and leaves it", async ({ page, rpc }) => {
  const { mill, materialId } = await millGrade(rpc);
  const board = await sheetOf(rpc, materialId);
  const { poNo } = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode: mill,
    lines: [{ partId: board.id, quantity: 40, price: 1, dueOn: businessToday() }],
  });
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
  expect(await received(rpc, poNo)).toEqual([0]);
});

test("Move a pallet opened by a scan closes without asking, and the next tag opens it", async ({
  page,
  rpc,
}) => {
  const location = await newBay(rpc);
  const part = await boughtPart(rpc);
  const { id: first } = await stockIn(rpc, location, part.id, 10);
  const { id: second } = await stockIn(rpc, location, part.id, 10);
  await page.goto("/forklift");
  await expect(page.getByRole("button", { name: "Move a pallet" })).toBeVisible();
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
  rpc,
}) => {
  await stubPrint(page);
  const { woNo } = await newJob(rpc);
  await page.goto(`/production/${woNo}/tag?from=floor&pallets=2&each=90`);
  const each = page.getByLabel("Quantity on each pallet");
  await expect(each).toHaveValue("90");
  await tapAndType(page, each, "100");
  await expect(each).toHaveValue("100");
  await scan(page, OLD_TAG);
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(each).toHaveValue("100");
  await expect(page).toHaveURL(/each=100/);
});
