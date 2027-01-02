import { expect, type Locator, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

/**
 * A number typed with a finger on an office page (docs/ui.md, "A finger in a box for a number or a
 * date"): the first tap marks it, on a page that is no touch screen of its own. ZZ data only.
 */
test.use({
  storageState: STAFF_STATE,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});
test.describe.configure({ timeout: 120_000 });

/** Long enough for the box to have marked what it will, and for two taps not to be a double tap. */
const SETTLED = 600;

/** What is marked in a box, and where its cursor is. */
const marked = (box: Locator) =>
  box.evaluate((node: HTMLInputElement) => ({
    text: node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0),
    at: node.selectionStart ?? 0,
  }));

test("a finger's first tap on a count marks it, a later one puts the cursor, and a mouse marks nothing", async ({
  page,
  request,
}) => {
  const supplierCode = testCode("", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [{ description: "ZZ e2e widgets", quantity: 1000, unitCode: "EAC", price: 1 }],
  });
  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).tap({ timeout: 30_000 });
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  const count = receive.getByLabel("Quantity received for line 1");
  const adviceNote = receive.getByLabel("Supplier advice note");
  await count.fill("7");

  await adviceNote.click();
  await count.click();
  await page.waitForTimeout(SETTLED);
  expect((await marked(count)).text).toBe("");

  await adviceNote.tap();
  await count.tap();
  await page.waitForTimeout(SETTLED);
  expect((await marked(count)).text).toBe("7");
  await page.keyboard.type("50", { delay: 120 });
  await expect(count).toHaveValue("50");

  await adviceNote.tap();
  await count.tap();
  await page.waitForTimeout(SETTLED);
  // Twice more: Chrome leaves what is marked so on the next tap, and puts the cursor in on the one after.
  for (const _ of [2, 3]) {
    await count.tap();
    await page.waitForTimeout(SETTLED);
  }
  const { text, at } = await marked(count);
  expect(text).toBe("");
  await page.keyboard.type("1");
  await expect(count).toHaveValue(`${"50".slice(0, at)}1${"50".slice(at)}`);
  await page.keyboard.press("Backspace");
  await expect(count).toHaveValue("50");

  // A box for words is not marked, so a note is gone on with.
  await adviceNote.fill("ZZ 1");
  await count.tap();
  await adviceNote.tap();
  await page.waitForTimeout(SETTLED);
  expect((await marked(adviceNote)).text).toBe("");

  await receive.getByRole("button", { name: "Book receipt" }).tap();
  await expect(receive).toBeHidden({ timeout: 30_000 });
  const order = await rpc<{ lines: ReadonlyArray<{ receivedQty: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  expect(order.lines.map((l) => l.receivedQty)).toEqual([50]);
});
