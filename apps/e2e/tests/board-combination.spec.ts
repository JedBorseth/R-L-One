import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newCustomer, newQuote, openQuote, rpc, testCode } from "./quotes-helpers.ts";

/**
 * A board's linerboard combination (skills/rl-one/help/estimating/linerboard-combination.md):
 * entered once on the board grade, or on one item for a special board, and printed on every
 * board PO for the item (Board to order, a board decision, by hand), on the job sheet and on
 * the item page. Made-up ZZ data only; each test retires its grade afterwards.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

const gradesToRetire: Array<number> = [];

test.afterEach(async ({ request }) => {
  while (gradesToRetire.length > 0) {
    const id = gradesToRetire.pop();
    if (id !== undefined) await rpc(request, "updateMaterial", { id, active: false });
  }
});

const GRADE_LINE = "42 lb kraft / 26 lb medium, C flute / 42 lb white";
const OWN_LINE = "ZZ 56-23-56 BC special from sample";

/** A ZZ mill selling the grade at $100/MSF, and an item on it for a new customer. */
async function itemOnGrade(
  request: APIRequestContext,
  materialId: number,
  status: "approved" | "pending" = "approved",
) {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Combo ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ combo carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  if (status === "approved") await approve(request, spec.specNo);
  return { mill, specNo: spec.specNo };
}

const approve = (request: APIRequestContext, specNo: string) =>
  rpc(request, "setSpecStatus", { specNo, status: "approved" });

/** An order for 700 of the item: the job that needs 350 sheets. */
async function jobFor(request: APIRequestContext, specNo: string) {
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return woNo;
}

async function expectPoPrints(page: Page, poNo: number, text: string) {
  await page.goto(`/purchasing/${poNo}/print`);
  const line = page.getByTestId("po-line-combination").first();
  await expect(line).toContainText("Linerboard combination:", { timeout: 30_000 });
  await expect(line).toContainText(text);
}

test("a grade's combination prints on the item, its Board to order PO and the job sheet", async ({
  page,
  request,
}) => {
  // Setup › Board grades: a new grade with its make-up.
  const grade = `ZZ ${testCode(8)} C`;
  await page.goto("/setup/materials");
  await expect(page.getByRole("heading", { name: "Board grades", level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "New board grade" }).click();
  const create = page.getByRole("dialog", { name: "New board grade" });
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  const combo = create.getByRole("group", { name: "Linerboard combination" });
  await combo.getByLabel("Outside liner weight").fill("42");
  await combo.getByLabel("Outside liner paper").selectOption("Kraft");
  await combo.getByLabel("Medium weight").fill("26");
  await combo.getByLabel("Medium flute").fill("c");
  await combo.getByLabel("Inside liner weight").fill("42");
  await combo.getByLabel("Inside liner paper").selectOption("White");
  await create.getByRole("button", { name: "Add grade" }).click();
  await expect(create).toBeHidden();
  await page.getByLabel("Search").fill(grade);
  const row = page.getByRole("row").filter({ hasText: grade });
  await expect(row).toContainText(GRADE_LINE);
  const [material] = await rpc<Array<{ id: number }>>(request, "listMaterials", {
    search: grade,
  });
  if (!material) throw new Error("the grade was not added");
  gradesToRetire.push(material.id);

  // The item shows its grade's combination.
  const { mill, specNo } = await itemOnGrade(request, material.id);
  await page.goto(`/specs/${specNo}`);
  await expect(page.getByText("Linerboard combination (from the board grade)")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(GRADE_LINE)).toBeVisible();

  // Board to order raises the PO; the PO the mill gets prints the combination.
  const woNo = await jobFor(request, specNo);
  await page.goto("/board-to-order");
  const card = page
    .getByRole("list", { name: "Board to order" })
    .getByRole("listitem")
    .filter({
      has: page.getByRole("checkbox", { name: `Order board for job ${woNo}`, exact: true }),
    });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole("checkbox", { name: `Order board for job ${woNo}`, exact: true }).click();
  await page.getByRole("button", { name: "Raise board PO" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toBeVisible({ timeout: 30_000 });
  const link = raised.getByRole("link", { name: /^PO \d+$/ });
  const poNo = Number((await link.textContent())?.replace(/\D/g, ""));
  expect(poNo).toBeGreaterThan(0);
  await expectPoPrints(page, poNo, GRADE_LINE);
  await expect(page.getByText(`ZZ Mill ${mill}`).first()).toBeVisible();

  // The job sheet prints it in the Board box.
  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByTestId("job-sheet-combination")).toHaveText(GRADE_LINE, {
    timeout: 30_000,
  });
});

test("an item's own combination wins on its board decision PO and a board PO by hand", async ({
  page,
  request,
}) => {
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} BC`,
    description: "ZZ e2e board",
    boardCombination: {
      wall: "single",
      plies: [
        { weightLbs: 42, paper: "kraft", flute: null },
        { weightLbs: 26, paper: null, flute: "C" },
        { weightLbs: 42, paper: "white", flute: null },
      ],
      note: "",
    },
  });
  gradesToRetire.push(material.id);
  const { mill, specNo } = await itemOnGrade(request, material.id, "pending");

  // Edit item › Board: the item's own, as free text.
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const sheet = page.getByRole("dialog", { name: /^Edit item / });
  const choice = sheet.getByRole("radiogroup", { name: "Linerboard combination" });
  await expect(choice.getByText(GRADE_LINE)).toBeVisible();
  await choice.getByRole("radio", { name: /This item's own/ }).click();
  const own = sheet.getByRole("group", { name: "The item's combination" });
  // It starts from the grade's: clear the rows and type the make-up instead.
  await own.getByLabel("Combination plies").selectOption("Double wall");
  for (const ply of ["Outside liner", "Medium 1", "Centre liner", "Medium 2", "Inside liner"]) {
    await own.getByLabel(`${ply} weight`).fill("");
    await own.getByLabel(`${ply} paper`).selectOption("—");
  }
  await own.getByLabel("Medium 1 flute").fill("");
  await own.getByLabel("Combination notes").fill(OWN_LINE);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Linerboard combination (this item's own)")).toBeVisible();
  await expect(page.getByText(OWN_LINE)).toBeVisible();

  // A board decision to order raises the PO: it prints the item's own.
  await approve(request, specNo);
  const woNo = await jobFor(request, specNo);
  const sent = await rpc<{ id: number }>(request, "sendForBoardDecision", { woNo });
  await rpc(request, "decideBoardSourcing", {
    id: sent.id,
    choice: "order",
    supplierCode: mill,
    sheets: 350,
  });
  const processed = await rpc<{
    purchaseOrder: { poNo: number; lines: ReadonlyArray<{ partId: number }> } | null;
  }>(request, "processBoardDecision", { id: sent.id });
  const decided = processed.purchaseOrder;
  if (!decided) throw new Error("the decision raised no PO");
  await expectPoPrints(page, decided.poNo, OWN_LINE);

  // A board PO entered by hand for the job prints it too.
  const byHand = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: mill,
    lines: [{ partId: decided.lines[0]!.partId, quantity: 20, price: 100, worksOrderNo: woNo }],
  });
  await expectPoPrints(page, byHand.poNo, OWN_LINE);
});

test("a combination typed with a board that isn't listed stays on the quote", async ({
  page,
  request,
}) => {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: "ZZ special board box",
  });
  await openQuote(page, quote);

  await page.getByRole("button", { name: "+ Add a board that isn't listed" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a board", exact: true });
  await dialog
    .getByRole("textbox", { name: "ECT" })
    .fill(String(120 + Math.floor(Math.random() * 80)));
  await dialog
    .getByRole("combobox", { name: "Wall", exact: true })
    .selectOption({ label: "Double" });
  await dialog.getByRole("combobox", { name: "Flute", exact: true }).selectOption("BC");
  await dialog.getByRole("combobox", { name: "Supplier" }).selectOption(mill);
  await dialog.getByRole("textbox", { name: "Price per MSF" }).fill("238");
  await dialog.getByRole("button", { name: /Linerboard combination/ }).click();
  const combo = dialog.getByRole("group", { name: "Linerboard combination" });
  await combo.getByLabel("Combination plies").selectOption("Double wall");
  await combo.getByLabel("Outside liner weight").fill("56");
  await combo.getByLabel("Outside liner paper").selectOption("Mottled white");
  await combo.getByLabel("Combination notes").fill("ZZ wax both sides");
  await dialog.getByRole("button", { name: "Use this board" }).click();
  await expect(dialog).toHaveCount(0);

  const shown = page.getByTestId("quote-board-combination").first();
  await expect(shown).toContainText("56 lb mottled white");
  await expect(shown).toContainText("ZZ wax both sides");
});
