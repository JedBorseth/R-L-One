import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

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

/** A customer with one spec: 18.3125" × 12.5" × 10.5", two price breaks. */
async function newSpec(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Items ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ item ${code}`,
    customerRef: `REF-${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 1.25 },
      { quantity: 2000, priceEach: 0.98 },
    ],
  });
  return { code, specNo: spec.specNo };
}

test("lists an item with its size in inches and opens the quick look", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  // Wide enough for every column: a narrower list leaves out its reference columns.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto("/specs");
  await expect(page.getByRole("heading", { name: "Items" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(specNo) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("18.3125″ × 12.5″ × 10.5″");
  await expect(row).toContainText(`REF-${code}`);
  await expect(row).toContainText("Pending");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`spec=${specNo}`));
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: String(specNo) })).toBeVisible();
  await expect(sheet.getByText("Price breaks")).toBeVisible();
  await expect(sheet.getByRole("row").filter({ hasText: "2,000+" })).toContainText("$0.98");

  await sheet.getByRole("link", { name: "Open full item" }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(specNo));
  await page.getByRole("tab", { name: "Order history" }).click();
  await expect(page.getByText("Never ordered")).toBeVisible();
});

test("filters items by status", async ({ page, request }) => {
  const { code, specNo } = await newSpec(request);
  await page.goto("/specs");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(specNo) });
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: "Filter by Status" }).click();
  await page.getByRole("option", { name: /Live/ }).click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No items match")).toBeVisible();
});

test("shows stock on hand and lists only items with stock when asked", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  const bare = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ bare item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const created = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 500,
    price: 1.25,
    dueOn: businessDaysFromToday(10),
  });
  await rpc(request, "adjustStock", {
    partId: created.line.partId,
    quantityDelta: 1200,
    reasonText: "ZZ e2e stock",
  });

  await page.goto("/specs");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const stocked = page.getByRole("row").filter({ hasText: String(specNo) });
  const empty = page.getByRole("row").filter({ hasText: String(bare.specNo) });
  await expect(stocked).toContainText("1,200");
  await expect(empty).toBeVisible();

  await page.getByRole("checkbox", { name: "With stock only" }).check();
  await expect(page).toHaveURL(/stocked=true/);
  await expect(stocked).toContainText("1,200");
  await expect(empty).toHaveCount(0);
});

test("the approval queue shows each item's blank size", async ({ page, request }) => {
  const { code, specNo } = await newSpec(request);
  await rpc(request, "updateSpecVersion", {
    specNo,
    blankLength16ths: 1088,
    blankWidth16ths: 400,
  });
  await page.goto("/specs?status=awaiting");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Blank/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(specNo) });
  await expect(row).toContainText("68″ × 25″");
});

test("approves items one after another from the quick look", async ({ page, request }) => {
  const { code, specNo } = await newSpec(request);
  const other = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ second item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: other.specNo,
    breaks: [{ quantity: 500, priceEach: 1.1 }],
  });
  await page.goto("/specs?status=awaiting");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: specNo });
  const otherRow = page.getByRole("row").filter({ hasText: other.specNo });
  await expect(otherRow).toBeVisible();
  // The search has settled on the two of them.
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await row.click();

  const approveOpenItem = async (itemNo: string) => {
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: itemNo })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "New order" })).toHaveCount(0);
    await sheet.getByRole("button", { name: "Approve", exact: true }).click();
    // No board, route or pallet quantity yet: it asks first.
    const approve = page.getByRole("dialog", { name: `Approve item ${itemNo}` });
    await expect(approve).toContainText("Pallet quantity");
    await approve.getByRole("button", { name: "Approve anyway" }).click();
    await expect(approve).toBeHidden();
    // Still open once approved, though it has left the list of those waiting.
    await expect(sheet.getByRole("link", { name: "New order" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  };
  await approveOpenItem(specNo);
  // The other item is the only one to step to, before or after this one.
  await page
    .getByRole("navigation", { name: "Through the items list" })
    .getByRole("link", { name: /^(Previous|Next) item$/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`spec=${other.specNo}`));
  await approveOpenItem(other.specNo);

  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(otherRow).toHaveCount(0);
});

test("only users who may approve prices see Approve", async ({ browser, page, request }) => {
  const { specNo } = await newSpec(request);
  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();

  const sales = await pageAs(browser, ["sales"]);
  try {
    await sales.goto(`/specs/${specNo}`);
    await expect(sales.getByRole("button", { name: "Change status" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(sales.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  } finally {
    await sales.context().close();
  }
});

test("an unknown item number says so", async ({ page }) => {
  await page.goto("/specs/999999999");
  await expect(page.getByText("Item 999999999 doesn't exist")).toBeVisible();
});

test("adds an inner sleeve to an item, cut to its own blank and scores", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  // A 62.875" blank: glue tab and four panels around, flap, depth and flap across.
  await rpc(request, "updateSpecVersion", {
    specNo,
    blankWidth16ths: 376,
    blankLength16ths: 1006,
    millScores16ths: [104, 168, 104],
    crossScores16ths: [30, 295, 202, 295, 184],
  });
  const cutter = `ZY${code.slice(-4)}`;
  const press = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", { code: cutter, description: "ZZ sleeve cutter" });
  await rpc(request, "createMachine", { code: press, description: "ZZ press" });
  await rpc(request, "setSpecRoute", {
    specNo,
    route: [
      { seq: 10, machineCode: cutter },
      { seq: 20, machineCode: press },
    ],
  });

  await page.goto(`/specs/${specNo}`);
  const section = (title: string) =>
    page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  const panel = section("Lamination");
  await expect(panel).toContainText("Not laminated");
  await panel.getByRole("button", { name: "Add an inner sleeve" }).click();
  const dialog = page.getByRole("dialog", { name: "Lamination" });
  await expect(dialog.getByRole("checkbox", { name: /Laminated/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: cutter }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Item ${specNo} has an inner sleeve`)).toBeVisible();

  // No size of its own: the spec's blank length and cross scores, as tall as its depth score.
  await expect(panel).toContainText("10.5″ × 62.875″");
  await expect(panel).toContainText("Scored at 1.875 – 18.4375 – 12.625 – 18.4375 – 11.5″");
  await expect(panel).toContainText(cutter);
  const route = section("Route");
  await expect(route.getByRole("listitem").filter({ hasText: cutter })).toContainText(
    "makes the inner sleeve",
  );
  await expect(route.getByRole("listitem").filter({ hasText: press })).not.toContainText(
    "inner sleeve",
  );
});
