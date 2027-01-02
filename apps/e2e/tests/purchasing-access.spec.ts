import { pageAs } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

// The lists load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** An admin sets up a priced purchase order and a costed part with stock on a pallet. */
async function setUp(rpc: Rpc) {
  const code = testCode();
  await rpc.createSupplier({ code, name: `ZZ Access ${code}` });
  const order = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode: code,
    lines: [
      {
        description: "ZZ access wrap",
        quantity: 10,
        unitCode: "EAC",
        price: 23.45,
        dueOn: businessDaysFromToday(5),
      },
    ],
  });
  const partNo = `ZZACC-${Date.now().toString(36).toUpperCase()}`;
  const part = await rpc.createPart({
    kind: "other",
    partNo,
    description: "ZZ access widget",
    sheetCost: 7.89,
  });
  await rpc.adjustStock({
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 5,
    reasonText: "ZZ count",
  });
  return { code, poNo: order.poNo, partNo, partId: part.id };
}

test("read-only staff see purchase orders and stock without edit buttons or costs", async ({
  browser,
  rpc,
}) => {
  const { code, poNo, partNo, partId } = await setUp(rpc);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto("/purchasing");
    await expect(page.getByRole("heading", { name: "Purchase orders", level: 1 })).toBeVisible();
    const search = page.getByPlaceholder("Search PO, supplier, job, grade, size…");
    await expect(search).toBeVisible();
    await expect(page.getByText("Value on order", { exact: true })).toHaveCount(0);
    await search.fill(code);
    const row = page.getByRole("row").filter({ hasText: String(poNo) });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("$");

    await page.goto(`/purchasing/${poNo}`);
    await expect(page.getByRole("heading", { name: `PO ${poNo}` })).toBeVisible();
    await expect(page.getByText("ZZ access wrap")).toBeVisible();
    await expect(page.getByText("Order value")).toHaveCount(0);
    await expect(page.getByText("234.50")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Receive goods" })).toHaveCount(0);

    await page.goto(`/suppliers/${code}`);
    await expect(page.getByRole("heading", { name: `ZZ Access ${code}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);

    await page.goto("/stock");
    await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
    await expect(page.getByPlaceholder("Search parts…")).toBeVisible();
    await expect(page.getByText("Pallets on hand", { exact: true })).toBeVisible();
    await expect(page.getByText("Stock value", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Top parts by value" })).toHaveCount(0);
    for (const name of ["New part", "Adjust stock"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    // Where the button would be, it says who can adjust stock.
    const whoCan =
      "Adjusting stock needs Production / Planning, Purchasing, Warehouse / Shipping, Manager or Admin.";
    await expect(page.getByText(whoCan)).toBeVisible();
    await page.getByPlaceholder("Search parts…").fill(partNo);
    await page.getByRole("row").filter({ hasText: partNo }).click();
    const sheet = page.getByRole("dialog", { name: partNo });
    await expect(sheet.getByRole("heading", { name: "Pallets" })).toBeVisible();
    for (const name of ["Adjust stock", "Transfer", "Allocate", "Edit part"]) {
      await expect(sheet.getByRole("button", { name })).toHaveCount(0);
    }
    await expect(sheet.getByText("Unit cost")).toHaveCount(0);

    await page.goto(`/stock/${partId}`);
    await expect(page.getByText("ZZ access widget").first()).toBeVisible();
    await expect(page.getByText("Sheet cost")).toHaveCount(0);
    await expect(page.getByText("7.89")).toHaveCount(0);
    for (const name of ["Adjust stock", "Transfer", "Allocate", "Edit part"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    await expect(page.getByText(whoCan)).toBeVisible();

    await page.goto("/stock/movements");
    await expect(page.getByRole("heading", { name: "Inventory audit", level: 1 })).toBeVisible();
    await expect(page.getByText(whoCan)).toBeVisible();
    await expect(page.getByRole("button", { name: "Adjust stock" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
