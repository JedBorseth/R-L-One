import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

// Wide enough for every column of the tables: a narrower screen leaves some out to fit.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 1000 } });
// The stock screens load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A made-up code (tests only use codes starting with ZZ). */
const testCode = (length = 6) =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase().slice(-length)}`;
const testPartNo = () => `ZZE2E-${testCode(8).slice(2)}`;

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

/** Parts made by a test, retired afterwards so they drop out of the stock list. */
const partsToRetire: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (partsToRetire.length > 0) {
    const id = partsToRetire.pop();
    if (id !== undefined) await rpc(request, "updatePart", { id, active: false });
  }
});

/** A ZZ "other" part, with `onHand` on one new pallet when given. */
async function newPart(request: APIRequestContext, onHand = 0) {
  const partNo = testPartNo();
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e stocked item",
  });
  partsToRetire.push(part.id);
  let palletId: number | null = null;
  if (onHand > 0) {
    const pallet = await rpc<{ id: number }>(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: onHand,
      reasonText: "ZZ e2e opening stock",
    });
    palletId = pallet.id;
  }
  return { id: part.id, partNo, palletId };
}

/** A ZZ customer's approved spec ordered once, which raises an open job. */
async function newJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Stock ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ stock allocation carton",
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
    { specNo: spec.specNo, quantity: 500, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return { woNo, code };
}

/** The board material of a made-up grade, created on first use. */
async function material(request: APIRequestContext, grade: string) {
  const list = await rpc<Array<{ id: number; grade: string }>>(request, "listMaterials", {
    includeInactive: true,
  });
  const found = list.find((m) => m.grade === grade);
  if (found) return found.id;
  const created = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e part form board",
  });
  return created.id;
}

/** The value next to a label on the part page's detail lists. */
const detail = (page: Page, term: string) =>
  page
    .locator("dl > div")
    .filter({ has: page.getByText(term, { exact: true }) })
    .locator("dd");

async function openStock(page: Page) {
  await page.goto("/stock");
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Search parts…")).toBeVisible({ timeout: 30_000 });
}

async function openPart(page: Page, id: number, partNo: string) {
  await page.goto(`/stock/${id}`);
  await expect(page.getByRole("heading", { name: partNo, level: 1 })).toBeVisible({
    timeout: 30_000,
  });
}

test("adds a stocked item and a board size", async ({ page, request }) => {
  const partNo = testPartNo();
  await openStock(page);

  await page.getByRole("button", { name: "New part" }).click();
  const form = page.getByRole("dialog", { name: "New part" });
  await expect(form.getByRole("radio", { name: "Other item" })).toHaveAttribute("data-state", "on");
  await form.getByLabel("Part no.").fill(partNo);
  await form.getByLabel("Description").fill("ZZ e2e strapping");
  await form.getByLabel("Minimum stock").fill("25");
  await form.getByRole("button", { name: "Add part" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Added ${partNo}`)).toBeVisible();

  // The new part opens in its sheet.
  const sheet = page.getByRole("dialog", { name: partNo });
  await expect(sheet.getByText("ZZ e2e strapping")).toBeVisible({ timeout: 30_000 });
  await expect(sheet.getByText("No pallets on hand")).toBeVisible();
  const created = await rpc<Array<{ id: number; minStock: number }>>(request, "listParts", {
    search: partNo,
  });
  expect(created.map((p) => p.minStock)).toEqual([25]);
  for (const p of created) partsToRetire.push(p.id);
  await page.keyboard.press("Escape");

  // A board size is numbered from its grade and its width x length in inches.
  const grade = "ZZ E2E BRD";
  await material(request, grade);
  const deckle = 320 + Math.floor(Math.random() * 1200);
  const chop = 320 + Math.floor(Math.random() * 1200);
  const inchText = (s: number) => `${Math.floor(s / 16)} ${s % 16}/16`;
  const decimal = (s: number) => String(Number((s / 16).toFixed(4)));
  const boardPartNo = `${grade}-${decimal(deckle)}x${decimal(chop)}`;

  await page.getByRole("button", { name: "New part" }).click();
  await form.getByRole("radio", { name: "Board" }).click();
  await form.getByRole("combobox", { name: "Grade" }).click();
  await page.getByRole("option", { name: new RegExp(`^${grade}`) }).click();
  await form.getByLabel("Width (in)").fill(inchText(deckle));
  await form.getByLabel("Length (in)").fill(inchText(chop));
  await expect(form.getByLabel("Stock sheet")).toBeChecked();
  await form.getByRole("button", { name: "Add part" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Added ${boardPartNo}`)).toBeVisible();
  const board = await rpc<Array<{ id: number; deckle16ths: number; isStockBoard: boolean }>>(
    request,
    "listParts",
    { search: boardPartNo, kind: "board" },
  );
  expect(board.map((p) => [p.deckle16ths, p.isStockBoard])).toEqual([[deckle, true]]);
  for (const p of board) partsToRetire.push(p.id);
});

test("edits a part's description and stock levels", async ({ page, request }) => {
  const { id, partNo } = await newPart(request);
  await openPart(page, id, partNo);

  await page.getByRole("button", { name: "Edit part" }).click();
  const form = page.getByRole("dialog", { name: "Edit part" });
  await expect(form.getByLabel("Description")).toHaveValue("ZZ e2e stocked item");
  await form.getByLabel("Description").fill("ZZ e2e stocked item, renamed");
  await form.getByLabel("Unit cost").fill("2.5");
  await form.getByLabel("Minimum stock").fill("40");
  await form.getByLabel("Re-order level").fill("60");
  await form.getByRole("button", { name: "Save part" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Saved ${partNo}`)).toBeVisible();

  await expect(page.getByText("ZZ e2e stocked item, renamed")).toBeVisible();
  await expect(detail(page, "Minimum")).toHaveText("40");
  await expect(detail(page, "Re-order level")).toHaveText("60");
  await expect(detail(page, "Sheet cost")).toContainText("2.50");
});

test("transfers free stock to another part", async ({ page, request }) => {
  const from = await newPart(request, 20);
  const to = await newPart(request);
  await openPart(page, from.id, from.partNo);

  await page.getByRole("button", { name: "Transfer" }).click();
  const form = page.getByRole("dialog", { name: "Transfer stock" });
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText(
    `#${from.palletId}`,
  );
  await form.getByLabel("Quantity").fill("8");
  await form.getByRole("combobox", { name: "To part" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(to.partNo);
  await page.getByRole("option", { name: new RegExp(to.partNo) }).click();
  await form.getByRole("button", { name: "Transfer" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Transferred 8 from ${from.partNo} to ${to.partNo}`)).toBeVisible();

  await expect(detail(page, "Physical")).toHaveText("12");

  await openPart(page, to.id, to.partNo);
  await expect(detail(page, "Physical")).toHaveText("8");
  await expect(page.getByRole("cell", { name: `FROM ${from.partNo}` }).first()).toBeVisible();

  // More than the pallet holds is refused with the figures.
  await openPart(page, from.id, from.partNo);
  await page.getByRole("button", { name: "Transfer" }).click();
  await form.getByLabel("Quantity").fill("50");
  await form.getByRole("combobox", { name: "To part" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(to.partNo);
  await page.getByRole("option", { name: new RegExp(to.partNo) }).click();
  await form.getByRole("button", { name: "Transfer" }).click();
  await expect(form.getByRole("alert")).toContainText("50 asked for, 12 available");
});

test("moves a whole pallet to another location from the part's page", async ({ page, request }) => {
  const part = await newPart(request, 30);
  const bay = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: bay,
    description: "ZZ e2e bay",
  });

  await openPart(page, part.id, part.partNo);
  await page.getByRole("button", { name: `Move pallet ${part.palletId}` }).click();
  const form = page.getByRole("dialog", { name: `Move pallet #${part.palletId}` });
  await expect(form).toContainText("now at WHSE");
  await form.getByRole("button", { name: "Move pallet" }).click();
  await expect(form.getByRole("alert")).toContainText("Choose where the pallet is going.");
  await form.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: new RegExp(bay) }).click();
  await form.getByRole("button", { name: "Move pallet" }).click();
  await expect(form).toBeHidden();
  const row = page.getByRole("row").filter({
    has: page.getByRole("button", { name: `Move pallet ${part.palletId}` }),
  });
  await expect(row).toContainText(bay);
  await expect(row).toContainText("30");
});

test("allocates a pallet to a job and frees it", async ({ page, request }) => {
  const { woNo, code } = await newJob(request);
  const part = await newPart(request, 30);

  await openStock(page);
  await page.getByPlaceholder("Search parts…").fill(part.partNo);
  await page.getByRole("row").filter({ hasText: part.partNo }).click();
  const sheet = page.getByRole("dialog", { name: part.partNo });
  await expect(sheet.getByRole("cell", { name: "30", exact: true })).toBeVisible({
    timeout: 30_000,
  });

  await sheet.getByRole("button", { name: "Allocate" }).click();
  const form = page.getByRole("dialog", { name: "Allocate pallet" });
  await expect(form.getByRole("combobox", { name: "Pallet" })).toContainText(`#${part.palletId}`);
  await form.getByRole("combobox", { name: "Job" }).click();
  await page.getByPlaceholder("Search job no., part or customer…").fill(String(woNo));
  await page.getByRole("option").filter({ hasText: code }).click();
  await form.getByRole("button", { name: "Allocate" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Pallet #${part.palletId} allocated to job ${woNo}`)).toBeVisible();
  await expect(sheet.getByText(`Job ${woNo}`, { exact: true })).toBeVisible();

  // An allocated pallet can't be transferred, and freeing it returns it to free stock.
  await expect(sheet.getByRole("button", { name: "Transfer" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Allocate" }).click();
  await expect(form.getByText(`is allocated to job ${woNo}`)).toBeVisible();
  await form.getByRole("button", { name: "Free pallet" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Pallet #${part.palletId} is free stock again`)).toBeVisible();
  await expect(sheet.getByText(`Job ${woNo}`, { exact: true })).toHaveCount(0);
});

test("adjusts stock on the part's own page, reached from its sheet", async ({ page, request }) => {
  const part = await newPart(request, 5);

  await openStock(page);
  await page.getByPlaceholder("Search parts…").fill(part.partNo);
  await page.getByRole("row").filter({ hasText: part.partNo }).click();
  const sheet = page.getByRole("dialog", { name: part.partNo });
  await sheet.getByRole("link", { name: "Open full page" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`/stock/${part.id}$`));
  await expect(page.getByRole("heading", { name: part.partNo, level: 1 })).toBeVisible({
    timeout: 30_000,
  });

  // Adjust Pallet Stock: a new quantity for the pallet and two new pallets, with one reason.
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const form = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await form.getByLabel(`New quantity for pallet ${part.palletId}`).fill("3");
  await form.getByLabel("Pallets", { exact: true }).fill("2");
  await form.getByLabel("Quantity on each", { exact: true }).fill("4");
  await form.getByLabel("Reference", { exact: true }).fill("ZZ E2E BAY");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ e2e found more");
  // It happened yesterday, and is keyed today.
  await form.getByLabel("Date", { exact: true }).fill(businessDaysFromToday(-1));
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form.getByRole("alert")).toContainText("confirm adjusting shared stock");
  await form.getByLabel("Confirm shared stock adjustment").check();
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText(`Adjusted ${part.partNo}`)).toBeVisible();
  await expect(page.getByRole("cell", { name: "ZZ E2E BAY" })).toHaveCount(2);
  const after = await rpc<{ physical: number }>(request, "getPart", { id: part.id });
  expect(after.physical).toBe(11);
  // The new pallets count from yesterday; the old one, first stocked today, can't change before.
  await page.goto(`/stock/movements?part=${part.id}&to=${businessDaysFromToday(-1)}`);
  await expect(page.getByRole("row").filter({ hasText: "ZZ e2e found more" })).toHaveCount(2, {
    timeout: 30_000,
  });
});

/**
 * A ZZ customer's approved item, costed 1.20 each at its one break (500) and ordered once so
 * its finished part exists.
 */
async function costedItemPart(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Stock ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ costed stock carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1200, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 500,
    price: 2,
    dueOn: businessDaysFromToday(10),
  });
  return { id: created.line.partId, partNo: String(spec.specNo) };
}

test("a new pallet of a finished part takes the item's cost unless one is typed", async ({
  page,
  request,
}) => {
  const part = await costedItemPart(request);

  // Adjust Pallet Stock on the part's page, with no cost typed.
  await openPart(page, part.id, part.partNo);
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const pallets = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await expect(pallets.getByLabel("Cost per unit")).toHaveAttribute("placeholder", "Item's cost");
  await pallets.getByLabel("Pallets", { exact: true }).fill("1");
  await pallets.getByLabel("Quantity on each", { exact: true }).fill("40");
  await pallets.getByLabel("Reference", { exact: true }).fill("ZZ E2E SHELF");
  await pallets.getByLabel("Reason", { exact: true }).fill("ZZ e2e turned up in a count");
  await pallets.getByRole("button", { name: "Save adjustment" }).click();
  await expect(pallets).toBeHidden();
  // 40 is fewer than the item's smallest break, so the pallet takes that break's 1.20 each.
  const shelf = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "ZZ E2E SHELF" }) });
  await expect(shelf.getByRole("cell", { name: "1.20", exact: true })).toBeVisible();

  // The one-pallet adjustment has the cost too, and a typed cost wins.
  await openStock(page);
  await page.getByPlaceholder("Search parts…").fill(part.partNo);
  await page.getByRole("row").filter({ hasText: part.partNo }).click();
  const sheet = page.getByRole("dialog", { name: part.partNo });
  await sheet.getByRole("button", { name: "Adjust stock" }).click({ timeout: 30_000 });
  const one = page.getByRole("dialog", { name: "Adjust stock", exact: true });
  await expect(one.getByLabel("Cost per unit")).toHaveAttribute("placeholder", "Item's cost");
  await one.getByLabel("Quantity").fill("10");
  await one.getByLabel("Cost per unit").fill("0.75");
  await one.getByLabel("Reason", { exact: true }).fill("ZZ e2e costed by hand");
  await one.getByRole("button", { name: "Save adjustment" }).click();
  await expect(one).toBeHidden();
  await expect(page.getByText(`Added 10 × ${part.partNo}`)).toBeVisible();

  const after = await rpc<{
    pallets: ReadonlyArray<{ quantity: number; unitCost: number | null }>;
  }>(request, "getPart", { id: part.id });
  expect(
    after.pallets.map((p) => [p.quantity, p.unitCost]).sort((a, b) => Number(a[0]) - Number(b[0])),
  ).toEqual([
    [10, 0.75],
    [40, 1.2],
  ]);
});

test("a new pallet takes the pallet type chosen on either Adjust stock form", async ({
  page,
  request,
}) => {
  // Sorted first, so it is in the list however many pallet types earlier runs left behind.
  const palletType = testCode(8);
  await rpc(request, "upsertReferenceCode", {
    kind: "pallet_type",
    code: palletType,
    description: "ZZ e2e stock pallet",
    sortOrder: -1,
  });
  const part = await newPart(request, 5);
  const typeOption = page.getByRole("option", { name: new RegExp(`^${palletType}`) });

  // Adjust Pallet Stock on the part's page: the pallets it adds are of the type chosen.
  await openPart(page, part.id, part.partNo);
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const pallets = page.getByRole("dialog", { name: "Adjust pallet stock" });
  await pallets.getByLabel("Pallets", { exact: true }).fill("1");
  await pallets.getByLabel("Quantity on each", { exact: true }).fill("6");
  await pallets.getByLabel("Reference", { exact: true }).fill("ZZ E2E TYPED");
  await pallets.getByRole("combobox", { name: "Pallet type", exact: true }).click();
  await typeOption.click();
  await pallets.getByLabel("Reason", { exact: true }).fill("ZZ e2e found on a typed pallet");
  await pallets.getByLabel("Confirm shared stock adjustment").check();
  await pallets.getByRole("button", { name: "Save adjustment" }).click();
  await expect(pallets).toBeHidden();
  // The part's pallets show the type, and so does the form's own list of them.
  const typed = page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "ZZ E2E TYPED" }) });
  await expect(typed.getByRole("cell", { name: palletType, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Adjust stock" }).click();
  await expect(pallets.getByRole("columnheader", { name: "Type", exact: true })).toBeVisible();
  await expect(pallets.getByRole("cell", { name: palletType, exact: true })).toHaveCount(1);
  await pallets.getByRole("button", { name: "Cancel" }).click();
  await expect(pallets).toBeHidden();

  // The one-pallet adjustment asks for the type of a new pallet too.
  await openStock(page);
  await page.getByPlaceholder("Search parts…").fill(part.partNo);
  await page.getByRole("row").filter({ hasText: part.partNo }).click();
  const sheet = page.getByRole("dialog", { name: part.partNo });
  await sheet.getByRole("button", { name: "Adjust stock" }).click({ timeout: 30_000 });
  const one = page.getByRole("dialog", { name: "Adjust stock", exact: true });
  await one.getByLabel("Quantity").fill("9");
  await one.getByRole("combobox", { name: "Pallet type", exact: true }).click();
  await typeOption.click();
  await one.getByLabel("Reason", { exact: true }).fill("ZZ e2e one typed pallet");
  await one.getByLabel("Confirm shared stock adjustment").check();
  await one.getByRole("button", { name: "Save adjustment" }).click();
  await expect(one).toBeHidden();
  await expect(page.getByText(`Added 9 × ${part.partNo}`)).toBeVisible();
  // The part's sheet lists each pallet's type once a pallet has one.
  await expect(sheet.getByRole("columnheader", { name: "Type", exact: true })).toBeVisible();
  await expect(sheet.getByRole("cell", { name: palletType, exact: true })).toHaveCount(2);

  // A new pallet cannot be given a pallet type that has been retired.
  await rpc(request, "setReferenceCodeActive", {
    kind: "pallet_type",
    code: palletType,
    active: false,
  });
  await expect(
    rpc(request, "adjustStock", {
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: 1,
      reasonText: "ZZ e2e retired pallet type",
      palletTypeCode: palletType,
    }),
  ).rejects.toThrow(/UnknownReference/);
});
