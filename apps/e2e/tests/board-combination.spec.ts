import { newSupplier } from "./buying-records.ts";
import { test as base, expect, type Rpc } from "./fixtures.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import {
  customerQuote,
  oddEct,
  openQuote,
  sellsAt,
  testCode,
  typeBoard,
} from "./quotes-helpers.ts";
import {
  CARTON,
  closeWith,
  customerNamed,
  orderItem,
  priceAndApprove,
  TWO_OUT,
} from "./records.ts";
import { contains, fillIn, openDialog, openPage, press, rowWith, says, shows } from "./screen.ts";

const test = base.extend<{ retireGrade: (id: number) => void }>({
  /** Takes a board grade out of use when the test ends. */
  retireGrade: async ({ rpc }, use) => {
    const ids: Array<number> = [];
    await use((id) => ids.push(id));
    for (const id of ids) await rpc.updateMaterial({ id, active: false });
  },
});

test.describe.configure({ timeout: 120_000 });

const GRADE_LINE = "42 lb kraft / 26 lb medium, C flute / 42 lb white";
const OWN_LINE = "ZZ 56-23-56 BC special from sample";

/** A ZZ mill selling the grade at $100/MSF, and an item on it for a new customer. */
async function itemOnGrade(
  rpc: Rpc,
  materialId: number,
  status: "approved" | "pending" = "approved",
) {
  const mill = await newSupplier(rpc);
  const price = await sellsAt(rpc, mill.code, materialId, 100);
  const { specNo } = await rpc.createSpec({
    customerCode: await customerNamed(rpc, "ZZ Combo"),
    description: "ZZ combo carton",
    ...CARTON,
    ...TWO_OUT,
    supplierMaterialId: price.id,
  });
  const breaks = [{ quantity: 100, priceEach: 1.5 }];
  if (status === "approved") await priceAndApprove(rpc, specNo, breaks);
  else await rpc.setSpecQtyBreaks({ specNo, breaks });
  return { mill, specNo };
}

test("a grade's combination prints on the item, its Board to order PO and the job sheet", async ({
  page,
  rpc,
  retireGrade,
}) => {
  // Setup › Board grades: a new grade with its make-up.
  const grade = `ZZ ${testCode(8)} C`;
  // Wide enough for every column: a narrower list leaves out its reference columns.
  await page.setViewportSize({ width: 1920, height: 900 });
  await openPage(page, "/setup/materials", "Board grades");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const create = await openDialog(page, "New board grade", "New board grade");
  await create.getByLabel("Grade", { exact: true }).fill(grade);
  const combo = create.getByRole("group", { name: "Linerboard combination" });
  await combo.getByLabel("Outside liner weight").fill("42");
  await combo.getByLabel("Outside liner paper").selectOption("Kraft");
  await fillIn(combo, { "Medium weight": "26", "Medium flute": "c", "Inside liner weight": "42" });
  await combo.getByLabel("Inside liner paper").selectOption("White");
  await closeWith(create, "Add grade");
  await page.getByLabel("Search").fill(grade);
  const row = rowWith(page, grade);
  await expect(row).toContainText(GRADE_LINE);
  const [material] = await rpc.listMaterials({ search: grade });
  if (!material) throw new Error("the grade was not added");
  retireGrade(material.id);

  // The item shows its grade's combination.
  const { mill, specNo } = await itemOnGrade(rpc, material.id);
  await page.goto(`/specs/${specNo}`);
  await shows(page, "Linerboard combination (from the board grade)", GRADE_LINE);

  // Board to order raises the PO; the PO the mill gets prints the combination.
  const { woNo } = await orderItem(rpc, specNo, 700, { price: 1.5 });
  await page.goto("/board-to-order");
  const card = page.getByTestId(`proposal-${woNo}`);
  await expect(card).toBeVisible();
  await card.getByRole("checkbox", { name: `Order board for job ${woNo}`, exact: true }).click();
  await press(page, "Raise board PO");
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toBeVisible();
  const link = raised.getByRole("link", { name: /^PO \d+$/ });
  const poNo = Number((await link.textContent())?.replace(/\D/g, ""));
  expect(poNo).toBeGreaterThan(0);
  // The PO is a PDF, so the mill's name is read from its text.
  await page.goto(`/purchasing/${poNo}/print`);
  contains((await downloadPdf(page)).text, `Linerboard combination: ${GRADE_LINE}`, mill.name);

  // The job sheet prints it in the Board box.
  await page.goto(`/production/${woNo}/print`);
  expect(squashed((await downloadPdf(page)).text)).toContain(squashed(GRADE_LINE));
});

test("an item's own combination replaces its grade's on the item page", async ({
  page,
  rpc,
  retireGrade,
}) => {
  const material = await rpc.createMaterial({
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
  retireGrade(material.id);
  const { specNo } = await itemOnGrade(rpc, material.id, "pending");

  // Edit item › Board: the item's own, as free text.
  await page.goto(`/specs/${specNo}`);
  const sheet = await openDialog(page, "Edit", /^Edit item /, { exact: true, timeout: 30_000 });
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
  await fillIn(own, { "Medium 1 flute": "", "Combination notes": OWN_LINE });
  await press(sheet, "Save", { exact: true });
  await expect(sheet).toBeHidden();
  await shows(page, "Linerboard combination (this item's own)", OWN_LINE);
});

test("a combination typed with a board that isn't listed stays on the quote", async ({
  page,
  rpc,
}) => {
  const mill = await newSupplier(rpc);
  const { quote } = await customerQuote(rpc, "slotted", { title: "ZZ special board box" });
  await openQuote(page, quote);

  await press(page, "+ Add a board that isn't listed");
  const dialog = await typeBoard(page, { ect: oddEct(), mill: mill.code, price: "238" });
  await press(dialog, /Linerboard combination/);
  const combo = dialog.getByRole("group", { name: "Linerboard combination" });
  await combo.getByLabel("Combination plies").selectOption("Double wall");
  await combo.getByLabel("Outside liner weight").fill("56");
  await combo.getByLabel("Outside liner paper").selectOption("Mottled white");
  await combo.getByLabel("Combination notes").fill("ZZ wax both sides");
  await closeWith(dialog, "Use this board");

  const shown = page.getByTestId("quote-board-combination").first();
  await says(shown, "56 lb mottled white", "ZZ wax both sides");
});
