import { expect, type Rpc, test } from "./fixtures.ts";
import { CARTON, closeWith, customerNamed, orderItem } from "./records.ts";
import { openDialog, panelNamed, press, rowWith, says } from "./screen.ts";

/** A customer with one spec: 18.3125" × 12.5" × 10.5", two price breaks. */
async function newSpec(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Items");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: `ZZ item ${code}`,
    customerRef: `REF-${code}`,
    ...CARTON,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 1.25 },
      { quantity: 2000, priceEach: 0.98 },
    ],
  });
  return { code, specNo: spec.specNo };
}

test("lists an item with its size in inches and opens the quick look", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  // Wide enough for every column: a narrower list leaves out its reference columns.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto("/specs");
  await expect(page.getByRole("heading", { name: "Items" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, String(specNo));
  await expect(row).toBeVisible();
  await says(row, "18.3125″ × 12.5″ × 10.5″", `REF-${code}`, "Pending");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`spec=${specNo}`));
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: String(specNo) })).toBeVisible();
  await expect(sheet.getByText("Price breaks")).toBeVisible();
  await expect(rowWith(sheet, "2,000+")).toContainText("$0.98");

  await sheet.getByRole("link", { name: "Open full item" }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(specNo));
  await page.getByRole("tab", { name: "Order history" }).click();
  await expect(page.getByText("Never ordered")).toBeVisible();
});

test("filters items by status", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  await page.goto("/specs");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, String(specNo));
  await expect(row).toBeVisible();

  await press(page, "Filter by Status");
  await page.getByRole("option", { name: /Live/ }).click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No items match")).toBeVisible();
});

test("shows stock on hand and lists only items with stock when asked", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  const bare = await rpc.createSpec({
    customerCode: code,
    description: `ZZ bare item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc.setSpecStatus({ specNo, status: "approved" });
  const created = await orderItem(rpc, specNo, 500, { price: 1.25, dueIn: 10 });
  await rpc.adjustStock({
    partId: created.line.partId,
    quantityDelta: 1200,
    reasonText: "ZZ e2e stock",
  });

  await page.goto("/specs");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const stocked = rowWith(page, String(specNo));
  const empty = rowWith(page, String(bare.specNo));
  await expect(stocked).toContainText("1,200");
  await expect(empty).toBeVisible();

  await page.getByRole("checkbox", { name: "With stock only" }).check();
  await expect(page).toHaveURL(/stocked=true/);
  await expect(stocked).toContainText("1,200");
  await expect(empty).toHaveCount(0);
});

test("the approval queue shows each item's blank size", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  await rpc.updateSpecVersion({
    specNo,
    blankLength16ths: 1088,
    blankWidth16ths: 400,
  });
  await page.goto("/specs?status=awaiting");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Blank/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, String(specNo));
  await expect(row).toContainText("68″ × 25″");
});

test("approves items one after another from the quick look", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  const other = await rpc.createSpec({
    customerCode: code,
    description: `ZZ second item ${code}`,
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc.setSpecQtyBreaks({ specNo: other.specNo, breaks: [{ quantity: 500, priceEach: 1.1 }] });
  await page.goto("/specs?status=awaiting");
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, specNo);
  const otherRow = rowWith(page, other.specNo);
  await expect(otherRow).toBeVisible();
  // The search has settled on the two of them.
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await row.click();

  const approveOpenItem = async (itemNo: string) => {
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: itemNo })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "New order" })).toHaveCount(0);
    await press(sheet, "Approve", { exact: true });
    // No board, route or pallet quantity yet: it asks first.
    const approve = page.getByRole("dialog", { name: `Approve item ${itemNo}` });
    await expect(approve).toContainText("Pallet quantity");
    await closeWith(approve, "Approve anyway");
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

test("only users who may approve prices see Approve", async ({ page, rpc, pageAs }) => {
  const { specNo } = await newSpec(rpc);
  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();

  const sales = await pageAs(["sales"]);

  await sales.goto(`/specs/${specNo}`);
  await expect(sales.getByRole("button", { name: "Change status" })).toBeVisible();
  await expect(sales.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("an unknown item number says so", async ({ page }) => {
  await page.goto("/specs/999999999");
  await expect(page.getByText("Item 999999999 doesn't exist")).toBeVisible();
});

test("adds an inner sleeve to an item, cut to its own blank and scores", async ({ page, rpc }) => {
  const { code, specNo } = await newSpec(rpc);
  // A 62.875" blank: glue tab and four panels around, flap, depth and flap across.
  await rpc.updateSpecVersion({
    specNo,
    blankWidth16ths: 376,
    blankLength16ths: 1006,
    millScores16ths: [104, 168, 104],
    crossScores16ths: [30, 295, 202, 295, 184],
  });
  const cutter = `ZY${code.slice(-4)}`;
  const printer = `ZZ${code.slice(-4)}`;
  await rpc.createMachine({ code: cutter, description: "ZZ sleeve cutter" });
  await rpc.createMachine({ code: printer, description: "ZZ press" });
  await rpc.setSpecRoute({
    specNo,
    route: [
      { seq: 10, machineCode: cutter },
      { seq: 20, machineCode: printer },
    ],
  });

  await page.goto(`/specs/${specNo}`);
  const section = (title: string) => panelNamed(page, title, { exact: true });
  const panel = section("Lamination");
  await expect(panel).toContainText("Not laminated");
  const dialog = await openDialog(panel, "Add an inner sleeve", "Lamination");
  await expect(dialog.getByRole("checkbox", { name: /Laminated/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: cutter }).check();
  await press(dialog, "Save");
  await expect(page.getByText(`Item ${specNo} has an inner sleeve`)).toBeVisible();

  // No size of its own: the spec's blank length and cross scores, as tall as its depth score.
  await says(
    panel,
    "10.5″ × 62.875″",
    "Scored at 1.875 – 18.4375 – 12.625 – 18.4375 – 11.5″",
    cutter,
  );
  const route = section("Route");
  await says(route.getByRole("listitem").filter({ hasText: cutter }), "makes the inner sleeve");
  await expect(route.getByRole("listitem").filter({ hasText: printer })).not.toContainText(
    "inner sleeve",
  );
});
