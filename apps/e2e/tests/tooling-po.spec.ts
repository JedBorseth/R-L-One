import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Tooling POs (Trello card 69): a new die a won quote needs waits on Tooling to order, is
 * raised on a tooling PO, and arrives into the Dies register on its item, with what it cost
 * next to what the customer is charged. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

/** A made-up customer's item, naming its die or not, and a proposal to buy one charged at 300. */
async function dieToOrder(dieRef = "") {
  const customerCode = testCode(8);
  await sql("INSERT INTO customers (code, name) VALUES ($1, $2)", [
    customerCode,
    `ZZ Tooling ${customerCode}`,
  ]);
  const [spec] = await sql<{ id: number; itemNo: string }>(
    `INSERT INTO specs (item_no, customer_code)
     VALUES ('ZZT' || (1000 + nextval(pg_get_serial_sequence('specs', 'id'))), $1)
     RETURNING id, item_no AS "itemNo"`,
    [customerCode],
  );
  await sql(
    `INSERT INTO spec_versions (spec_id, version_no, status, description, die_ref)
     VALUES ($1, 1, 'approved', 'ZZ die-cut tray', $2)`,
    [spec!.id, dieRef],
  );
  await sql("INSERT INTO tooling_needs (kind, spec_id, charge) VALUES ('die', $1, 300)", [
    spec!.id,
  ]);
  return spec!.itemNo;
}

test("raises a tooling PO for a die to order and receives it into the register", async ({
  page,
  request,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder();
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const dieNumber = testCode(9);

  await page.goto("/tooling/to-order");
  await expect(page.getByRole("heading", { name: "Tooling to order", level: 1 })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: specNo });
  await expect(row).toContainText("New cutting die", { timeout: 30_000 });
  await row.getByRole("checkbox", { name: `Pick New cutting die for ${specNo}` }).click();
  await page.getByRole("button", { name: "Raise tooling PO (1)" }).click();
  const raise = page.getByRole("dialog", { name: "Raise tooling PO" });
  await raise.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: `${supplierName} (${supplierCode})` }).click();
  await raise.getByRole("button", { name: "Raise PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText(specNo);

  // The die maker's number and price go on the line before it is received.
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit line 1" });
  await edit.getByLabel("Number", { exact: true }).fill(dieNumber);
  await edit.getByLabel(/^Price \(/).fill("250");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(line).toContainText(dieNumber);
  const costs = page.getByRole("table", { name: "Cost vs charge" });
  await expect(costs).toContainText("$250.00");
  await expect(costs).toContainText("$300.00");

  await page.getByRole("button", { name: "Receive goods" }).click();
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  await receive.getByRole("button", { name: "Receive all" }).click();
  // The receiver says where it goes and checks it against the CAD (Trello card 114).
  await receive.getByLabel("Shelf location").fill("ZZ Shelf 1");
  await receive.getByRole("button", { name: "Line 1 matches the CAD" }).click();
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive).toBeHidden();
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();

  // The die is in the register, on its item, bought on the PO.
  // Wide enough for every column: a narrower list leaves out its PO and costs.
  await page.setViewportSize({ width: 2400, height: 900 });
  await page.goto("/tooling/dies");
  await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible();
  await page.getByLabel("Search").fill(dieNumber);
  const die = page.getByRole("row").filter({ hasText: dieNumber });
  await expect(die).toContainText(specNo, { timeout: 30_000 });
  await expect(die.getByRole("link", { name: String(poNo), exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "$250.00", exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "$300.00", exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "+$50.00", exact: true })).toBeVisible();

  // It has left Tooling to order and shows under On order with its PO.
  await page.goto("/tooling/to-order?state=ordered");
  await expect(page.getByRole("row").filter({ hasText: specNo })).toContainText(String(poNo), {
    timeout: 30_000,
  });
  await page.goto("/tooling/to-order");
  await expect(page.getByRole("row").filter({ hasText: specNo })).toHaveCount(0);

  const tools = await rpc<Array<{ id: number; number: string }>>(request, "listTooling", {
    search: dieNumber,
  });
  for (const tool of tools) await rpc(request, "retireTooling", { id: tool.id });
});

test("creates a PO from one row with its supplier on file, and opens a blank tooling PO", async ({
  page,
  request,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const dieNumber = testCode(9);
  const specNo = await dieToOrder(dieNumber);
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  // An earlier die for the same item came from this maker: that is the supplier on file.
  await rpc(request, "createPurchaseOrder", {
    type: "tooling",
    supplierCode,
    lines: [{ quantity: 1, tooling: { kind: "die", specNos: [specNo] } }],
  });

  await page.goto("/tooling/to-order");
  await expect(page.getByRole("heading", { name: "Tooling to order", level: 1 })).toBeVisible();
  // The list renders in the browser only: once its row shows, the page is interactive.
  const row = page.getByRole("row").filter({ hasText: specNo });
  await expect(row).toContainText("New cutting die", { timeout: 30_000 });

  // New tooling PO opens the new PO dialog with Tooling picked.
  await page.getByRole("button", { name: "New tooling PO" }).click();
  const blank = page.getByRole("dialog", { name: "New purchase order" });
  await expect(blank).toBeVisible();
  await expect(blank.getByLabel("Type")).toContainText("Tooling (steel dies and print plates)");
  await blank.getByRole("button", { name: "Cancel" }).click();
  await expect(blank).toBeHidden();

  await row.getByRole("button", { name: `Create PO for New cutting die for ${specNo}` }).click();
  const raise = page.getByRole("dialog", { name: "Raise tooling PO" });
  await expect(raise.getByRole("combobox", { name: "Supplier" })).toContainText(supplierName);
  await expect(raise).toContainText(`Last bought from ${supplierName}`);
  // The die is named by its number, as on the list, beside its price.
  await expect(raise.getByRole("row").filter({ hasText: specNo })).toContainText(
    `New cutting die ${dieNumber}`,
  );
  await raise.getByLabel(`Price for New cutting die for ${specNo}`).fill("275");
  await raise.getByRole("button", { name: "Raise PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText(specNo);
  await expect(page.getByRole("table", { name: "Cost vs charge" })).toContainText("$275.00");
});
