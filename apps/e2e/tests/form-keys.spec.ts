import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { postRpc } from "./post-rpc.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await postRpc(request, tag, payload);
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

async function newItem(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Keys ${code}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ keyed carton",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, priceEach: 1.5 }],
  });
  return specNo;
}

/** Keeps every `tag` sent from the page waiting until what this gives back is called. */
async function holdBack(page: Page, tag: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes(`"${tag}"`)) await held;
    await route.continue();
  });
  return () => release();
}

test("nothing typed in a line's windows while they save is lost", async ({ page, request }) => {
  const specNo = await newItem(request);
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(15),
  });
  await page.goto(`/orders/${order.orderNo}`);

  // Neither window does anything about it itself: every form has it.
  for (const { item, tag, box, typed } of [
    { item: /^Amend quantity/, tag: "amendOrderLine", box: "Reason", typed: "ZZ first words" },
    { item: /^Edit PO, ship-to/, tag: "updateOrderLine", box: "Line PO", typed: "ZZ-PO-1" },
  ]) {
    await page.getByRole("button", { name: "Actions for line 1" }).click();
    await page.getByRole("menuitem", { name: item }).click();
    const dialog = page.getByRole("dialog");
    if (tag === "amendOrderLine") {
      await dialog.getByLabel("Quantity", { exact: true }).fill("1200");
    }
    const words = dialog.getByLabel(box, { exact: true });
    await words.fill(typed);
    const release = await holdBack(page, tag);
    // With a new quantity its price is still being looked up: the save waits for it.
    await words.press("Control+Enter");
    await expect(dialog.locator("form")).toHaveAttribute("data-saving", "");
    await words.pressSequentially(" and more");
    await expect(words).toHaveValue(typed);
    release();
    await expect(dialog).toBeHidden();
    await page.unroute(/\/rpc\/?(\?.*)?$/);
  }
});

test("Enter is never a dead key: a short window with no form, a picked list, one row of prices", async ({
  page,
  request,
}) => {
  const specNo = await newItem(request);
  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  const po = page.getByRole("dialog", { name: "New purchase order" });
  const type = po.getByRole("combobox", { name: "Type" });
  await expect(type).toBeFocused();
  await type.press("Enter");
  await page.getByRole("option", { name: /^Board/ }).press("Enter");
  await expect(type).toContainText("Board");
  await expect(type).toBeFocused();
  // Picked: on to the next box, instead of the same list again.
  await page.keyboard.press("Enter");
  await expect(po.getByRole("combobox", { name: "Supplier" })).toBeFocused();
  await po.getByLabel("Order date").press("Enter");
  await expect(po.getByLabel("Notes")).toBeFocused();

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit price breaks" }).click();
  const breaks = page.getByRole("dialog", { name: "Price breaks" });
  const quantity = breaks.getByLabel("Break 1 quantity");
  await expect(quantity).toBeFocused();
  await quantity.press("Enter");
  await expect(breaks.getByLabel("Break 1 cost per 1,000")).toBeFocused();
  await breaks.getByLabel("Break 1 price").press("Enter");
  await expect(breaks.getByRole("button", { name: "Save breaks" })).toBeFocused();
  await breaks.getByRole("button", { name: "Cancel" }).click();

  // It starts with a "?", which is not where anyone wants to begin.
  await page.getByRole("button", { name: "Edit design" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Description", exact: true }),
  ).toBeFocused();
});
