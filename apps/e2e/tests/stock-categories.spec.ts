import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });
// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * The Stock tabs the stock team asked for: stock sheets, finish stock, rolls, trim, overrun,
 * custom sheets, finish customer's product and other, each a link of its own. Finish stock
 * (the house account's items) is in house-account.spec.ts.
 */

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A ZZ board grade with a stock sheet and a custom sheet of it, both in stock. */
async function board(request: APIRequestContext) {
  const grade = testCode("G");
  const { id: materialId } = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e stock tabs board",
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId,
    deckle16ths: 768,
    chop16ths: 1536,
  });
  const custom = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId,
    deckle16ths: 800,
    chop16ths: 1200,
    isStockBoard: false,
  });
  for (const part of [sheet, custom]) {
    await rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: 50,
      reasonText: "ZZ e2e stock tabs",
    });
  }
  return { grade, sheet: sheet.partNo, custom: custom.partNo };
}

/**
 * A finished part with 130 made on its order's job for an order of 100: the job is completed
 * with the 30 over sent to stock, so 100 stay with the order and 30 are overrun.
 */
async function overrun(request: APIRequestContext) {
  const code = testCode("C");
  await rpc(request, "createCustomer", { code, name: `ZZ Overrun ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ overrun carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 100, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const [part] = await rpc<Array<{ id: number; partNo: string }>>(request, "listParts", {
    customerCode: code,
    kind: "finished",
  });
  await rpc(request, "adjustStock", {
    partId: part!.id,
    quantityDelta: 130,
    worksOrderNo: woNo,
    reasonText: "ZZ e2e made",
  });
  await rpc(request, "completeWorksOrder", {
    woNo,
    leftover: "stock",
    reason: "ZZ e2e made without bookings",
  });
  return part!.partNo;
}

async function openStock(page: Page, query = "") {
  await page.goto(`/stock${query}`);
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search parts…")).toBeVisible({ timeout: 30_000 });
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

/** The list's row of a part, searched for. */
async function findRow(page: Page, partNo: string) {
  await page.getByPlaceholder("Search parts…").fill(partNo);
  return page.getByRole("row").filter({ hasText: partNo });
}

/** What the list has on hand in a part's row, found by the column's heading. */
async function onHand(page: Page, partNo: string) {
  const table = page.getByRole("table").filter({ hasText: partNo });
  const headings = await table.getByRole("columnheader").allTextContents();
  const column = headings.findIndex((h) => h.trim() === "On hand");
  expect(column).toBeGreaterThan(-1);
  return table.getByRole("row").filter({ hasText: partNo }).getByRole("cell").nth(column);
}

test("splits stock into the stock team's tabs, each a link", async ({ page, request }) => {
  const { grade, sheet, custom } = await board(request);
  const finished = await overrun(request);

  await openStock(page);
  await expect(page.getByRole("tablist", { name: "Type of stock" })).toBeVisible();

  // Board is on the list now: stock sheets and custom sheets apart.
  await tab(page, "Stock sheets").click();
  await expect(page).toHaveURL(/type=stockSheets/);
  await expect(await findRow(page, grade)).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: sheet })).toContainText("Stock sheets");
  await tab(page, "Custom sheets").click();
  await expect(page).toHaveURL(/type=customSheets/);
  // The search stays as the tab changes.
  await expect(page.getByRole("row").filter({ hasText: custom })).toHaveCount(1);
  await expect(page.getByRole("row").filter({ hasText: sheet })).toHaveCount(0);

  // A job's leftovers sent to stock are overrun; the order's own 100 stay with the customer's
  // product.
  await tab(page, "Finish customer's product").click();
  const own = await findRow(page, finished);
  await expect(own).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("100");
  await tab(page, "Overrun").click();
  await expect(page).toHaveURL(/type=overrun/);
  const over = page.getByRole("row").filter({ hasText: finished });
  await expect(over).toHaveCount(1);
  await expect(await onHand(page, finished)).toHaveText("30");
  await over.click();
  const partSheet = page.getByRole("dialog", { name: finished });
  await expect(partSheet.getByText("30 overrun")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");

  // A link opens on its tab.
  await openStock(page, "?type=overrun");
  await expect(tab(page, "Overrun")).toHaveAttribute("aria-selected", "true");

  // Trim is board offcuts, added like a sheet size and listed under Trim.
  await page.getByRole("button", { name: "New part" }).click();
  const form = page.getByRole("dialog", { name: "New part" });
  await form.getByRole("radio", { name: "Trim (offcut)" }).click();
  await form.getByRole("combobox", { name: "Grade" }).click();
  await page.getByRole("option", { name: new RegExp(`^${grade}`) }).click();
  await form.getByLabel("Width (in)").fill("24");
  await form.getByLabel("Length (in)").fill("30");
  await expect(form.getByLabel("Stock sheet")).toHaveCount(0);
  await form.getByRole("button", { name: "Add part" }).click();
  await expect(form).toBeHidden();
  const trimNo = `TRIM ${grade}-24x30`;
  await expect(page.getByText(`Added ${trimNo}`)).toBeVisible();
  // The new part opens in its sheet.
  const trimSheet = page.getByRole("dialog", { name: trimNo });
  await expect(trimSheet.getByText("No pallets on hand")).toBeVisible({ timeout: 30_000 });
  await trimSheet.getByRole("button", { name: "Close" }).click();
  await expect(trimSheet).toBeHidden();
  await tab(page, "Trim").click();
  await expect(await findRow(page, trimNo)).toHaveCount(1);
});
