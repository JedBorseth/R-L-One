import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The "To order" page (Trello card 117): one sidebar entry whose tabs are the screens that
 * already did the job (Board to order, Board inventory's re-order view, Roll stock to order, Ink
 * to order, Tooling to order), each with a count, and one list of every PO not yet sent. Old
 * addresses still open their tab. ZZ data only.
 */

async function newSupplier(request: APIRequestContext) {
  const code = testCode("", 10);
  const name = `ZZ Mill ${code}`;
  await rpc(request, "createSupplier", { code, name });
  return { code, name };
}

/** A 48" x 96" stock sheet of a ZZ grade the supplier sells. */
async function sheetFor(request: APIRequestContext, supplierCode: string) {
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode("", 8)} B`,
    description: "ZZ e2e board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  return rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
}

const tabs = (page: Page) => page.getByRole("navigation", { name: "To order" });

test("one To order page: a tab with a count for each screen, and old addresses open their tab", async ({
  page,
}) => {
  await page.goto("/to-order");
  // An admin can open every tab: the page opens on the first, Board to order.
  await expect(page).toHaveURL(/\/board-to-order$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Board to order");
  await expect(tabs(page).getByRole("link")).toHaveText([
    /^Board[\d,]*$/,
    /^Stock sheets[\d,]*$/,
    /^Rolls[\d,]*$/,
    /^Ink[\d,]*$/,
    /^Tooling[\d,]*$/,
    /^Empty pallets[\d,]*$/,
    /^POs not sent[\d,]*$/,
  ]);
  await expect(tabs(page).getByRole("link", { name: /^Board/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  for (const tab of [
    "board",
    "stockSheets",
    "rolls",
    "ink",
    "tooling",
    "emptyPallets",
    "notSent",
  ]) {
    await expect(page.getByTestId(`to-order-count-${tab}`)).toHaveText(/^\d[\d,]*$/);
  }

  // The sidebar lists the page once, open, and not its tabs one by one.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "To order", exact: true })).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(nav.getByRole("link", { name: "Ink to order" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Board to order" })).toHaveCount(0);

  // Each tab is the screen it was, at its own address.
  await tabs(page)
    .getByRole("link", { name: /^Rolls/ })
    .click();
  await expect(page).toHaveURL(/\/stock\/rolls-to-order$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Roll stock to order");
  await tabs(page)
    .getByRole("link", { name: /^Stock sheets/ })
    .click();
  await expect(page).toHaveURL(/\/stock\/board\?reorder=true$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Board inventory");
  await expect(page.getByRole("checkbox", { name: "Due a re-order only" })).toBeChecked();

  // An old address, as a dashboard tile or a pinned screen has it, opens its tab.
  await page.goto("/stock/ink-to-order");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ink to order");
  await expect(tabs(page).getByRole("link", { name: /^Ink/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Empty pallets: Pallets to order, the section under the Empty pallets list, as a tab of its
  // own. The list itself stays under Inventory, without the tabs.
  await tabs(page)
    .getByRole("link", { name: /^Empty pallets/ })
    .click();
  await expect(page).toHaveURL(/\/to-order\/empty-pallets$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pallets to order");
  await page.goto("/stock/empty-pallets");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Empty pallets");
  await expect(tabs(page)).toHaveCount(0);
  // Board inventory on its own is not a tab.
  await page.goto("/stock/board");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Board inventory");
  await expect(tabs(page)).toHaveCount(0);
});

test("POs not sent lists every kind of PO until it is printed or marked as sent", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const sheet = await sheetFor(request, supplier.code);
  const board = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: supplier.code,
    lines: [{ partId: sheet.id, quantity: 120, price: 100 }],
  });
  const sundry = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: supplier.code,
    lines: [{ description: "ZZ tape", quantity: 2 }],
  });

  await page.goto(`/to-order/not-sent?q=${supplier.code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("POs not sent");
  const row = (poNo: number) => page.getByRole("row").filter({ hasText: String(poNo) });
  await expect(row(board.poNo)).toContainText("Stock sheets", { timeout: 30_000 });
  await expect(row(board.poNo)).toContainText(supplier.name);
  await expect(row(sundry.poNo)).toContainText("Sundry");

  // By what it buys.
  const kinds = page.getByRole("group", { name: "What it buys" });
  await kinds.getByRole("button", { name: /^Sundry/ }).click();
  await expect(page).toHaveURL(/kind=sundry/);
  await expect(row(board.poNo)).toHaveCount(0);
  await expect(row(sundry.poNo)).toBeVisible();
  await kinds.getByRole("button", { name: /^All/ }).click();
  await expect(row(board.poNo)).toBeVisible();

  // Marked as sent, it leaves the list.
  await page.getByRole("button", { name: `Mark PO ${sundry.poNo} as sent` }).click();
  const dialog = page.getByRole("dialog", { name: `Mark PO ${sundry.poNo} as sent` });
  // The tape has no price, and would go to the supplier at $0.00: it says so, as the PO's page does.
  await expect(dialog).toContainText("line 1 has no price", { timeout: 20_000 });
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(`PO ${sundry.poNo} marked as sent`)).toBeVisible();
  await expect(row(sundry.poNo)).toHaveCount(0);

  // Print opens the PO to print.
  await page.getByRole("link", { name: `Print PO ${board.poNo}` }).click();
  await expect(page).toHaveURL(new RegExp(`/purchasing/print\\?nos=(%22)?${board.poNo}`));
});

test("marks the POs ticked as sent together, and prints them together", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const [first, second, third] = await Promise.all(
    ["ZZ tape", "ZZ glue", "ZZ wrap"].map((description) =>
      rpc<{ poNo: number }>(request, "createPurchaseOrder", {
        type: "sundry",
        supplierCode: supplier.code,
        lines: [{ description, quantity: 2, price: 5 }],
      }),
    ),
  );
  if (!first || !second || !third) throw new Error("no POs");
  await page.goto(`/to-order/not-sent?q=${supplier.code}`);
  const tick = (poNo: number) => page.getByRole("checkbox", { name: `Tick PO ${poNo}` });
  await expect(tick(first.poNo)).toBeVisible({ timeout: 30_000 });
  await tick(first.poNo).check();
  await tick(second.poNo).check();
  await expect(page.getByRole("link", { name: "Print ticked (2)" })).toBeVisible();

  await page.getByRole("button", { name: "Mark 2 as sent" }).click();
  const dialog = page.getByRole("dialog", { name: "Mark 2 POs as sent" });
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText("2 POs marked as sent")).toBeVisible();
  await expect(tick(first.poNo)).toHaveCount(0);
  await expect(tick(second.poNo)).toHaveCount(0);
  await expect(tick(third.poNo)).toBeVisible();
});

test("the shop floor sees only the To order tabs it could open before", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  await page.goto("/to-order");
  await expect(page).toHaveURL(/\/stock\/board\?reorder=true$/);
  await expect(tabs(page).getByRole("link")).toHaveText([
    /^Stock sheets[\d,]*$/,
    /^Rolls[\d,]*$/,
    /^Ink[\d,]*$/,
    /^Empty pallets[\d,]*$/,
  ]);
  await page.context().close();
});
