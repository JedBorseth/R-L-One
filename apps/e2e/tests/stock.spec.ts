import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
// The lists load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A made-up part number (tests only use codes starting with ZZ). */
const testPartNo = () => testCode("E2E-", 14);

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

/** Open the stock page and wait for the parts list (it renders only in the browser). */
async function openStock(page: Page) {
  await page.goto("/stock");
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
  // The first load in a cold dev server compiles the page, so allow it some time.
  await expect(page.getByPlaceholder("Search parts…")).toBeVisible({ timeout: 30_000 });
}

test("shows the stock overview", async ({ page }) => {
  await openStock(page);
  for (const label of ["Stock value", "Pallets on hand", "Free stock"]) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Below minimum" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Top parts by value" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter by Type" })).toBeVisible();
});

test("adjusts stock and explains a shortfall", async ({ page, request }) => {
  const partNo = testPartNo();
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e widget",
  });

  await openStock(page);
  await page.getByPlaceholder("Search parts…").fill(partNo);
  await page.getByRole("row").filter({ hasText: partNo }).click();

  const sheet = page.getByRole("dialog", { name: partNo });
  await expect(sheet.getByText("No pallets on hand")).toBeVisible({ timeout: 30_000 });

  // Add 12 onto a new pallet.
  await sheet.getByRole("button", { name: "Adjust stock" }).click();
  const form = page.getByRole("dialog", { name: "Adjust stock" });
  await form.getByLabel("Quantity").fill("12");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e stock count");
  // An "other" part is shared stock: saving without the confirmation is refused.
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form.getByRole("alert")).toContainText("confirm adjusting shared stock");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Added 12 × ${partNo}`)).toBeVisible();
  await expect(sheet.getByRole("cell", { name: "12", exact: true })).toBeVisible();

  // Taking off more than the pallet holds is refused with the figures.
  await sheet.getByRole("button", { name: "Adjust stock" }).click();
  await form.getByRole("radio", { name: "Remove stock" }).click();
  await form.getByLabel("Quantity").fill("50");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e damaged");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form.getByRole("alert")).toContainText("Not enough stock");
  await expect(form.getByRole("alert")).toContainText("50 asked for, 12 available");

  // Remove stock pressed before the part is picked stays pressed, for another part too, and each
  // part offers its own pallets.
  const otherNo = testPartNo();
  const other = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo: otherNo,
    description: "ZZ e2e other widget",
  });
  const otherPallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: other.id,
    quantityDelta: 30,
    reasonText: "ZZ e2e opening stock",
  });
  const held = async (partId: number) =>
    (
      await rpc<ReadonlyArray<{ id: number; quantity: number }>>(request, "listPallets", { partId })
    ).map((p) => ({ id: p.id, quantity: p.quantity }));
  const [own] = await held(part.id);
  await openStock(page);
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const remove = form.getByRole("radio", { name: "Remove stock" });
  const pallet = form.getByRole("combobox", { name: "Pallet", exact: true });
  await remove.click();
  for (const [no, id] of [
    [otherNo, otherPallet.id],
    [partNo, own!.id],
  ] as const) {
    await form.getByRole("combobox", { name: "Part", exact: true }).click();
    await page.getByPlaceholder("Search part no. or description…").fill(no);
    await page.getByRole("option", { name: no }).click();
    await expect(remove).toBeChecked();
    await expect(pallet).toContainText(`#${id} ·`);
  }
  await pallet.click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: `#${own!.id} ·` }).click();
  await form.getByLabel("Quantity").fill("5");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e damaged");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Removed 5 × ${partNo}`)).toBeVisible();
  expect(await held(part.id)).toEqual([{ id: own!.id, quantity: 7 }]);
  expect(await held(other.id)).toEqual([{ id: otherPallet.id, quantity: 30 }]);
});
