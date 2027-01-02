import { canSeedSql, sql } from "./db.ts";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, openDialog, openPage, pickAction, press, rowWith, says } from "./screen.ts";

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
  rpc,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder();
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc.createSupplier({ code: supplierCode, name: supplierName });
  const dieNumber = testCode(9);

  await openPage(page, "/tooling/to-order", "Tooling to order");
  const row = rowWith(page, specNo);
  await expect(row).toContainText("New cutting die");
  await row.getByRole("checkbox", { name: `Pick New cutting die for ${specNo}` }).click();
  const raise = await openDialog(page, "Raise tooling PO (1)", "Raise tooling PO");
  await choose(raise, "Supplier", `${supplierName} (${supplierCode})`);
  await press(raise, "Raise PO");

  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText(specNo);

  // The die maker's number and price go on the line before it is received.
  await pickAction(page, "Actions for line 1", "Edit");
  const edit = page.getByRole("dialog", { name: "Edit line 1" });
  await edit.getByLabel("Number", { exact: true }).fill(dieNumber);
  await edit.getByLabel(/^Price \(/).fill("250");
  await closeWith(edit, "Save");
  await expect(line).toContainText(dieNumber);
  const costs = page.getByRole("table", { name: "Cost vs charge" });
  await says(costs, "$250.00", "$300.00");

  const receive = await openDialog(page, "Receive goods", "Receive goods");
  await press(receive, "Receive all");
  // The receiver says where it goes and checks it against the CAD (Trello card 114).
  await receive.getByLabel("Shelf location").fill("ZZ Shelf 1");
  await press(receive, "Line 1 matches the CAD");
  await closeWith(receive, "Book receipt");
  await expect(page.getByText(/Goods received · GRN \d+/)).toBeVisible();

  // The die is in the register, on its item, bought on the PO.
  // Wide enough for every column: a narrower list leaves out its PO and costs.
  await page.setViewportSize({ width: 2400, height: 900 });
  await openPage(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(dieNumber);
  const die = rowWith(page, dieNumber);
  await expect(die).toContainText(specNo);
  await expect(die.getByRole("link", { name: String(poNo), exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "$250.00", exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "$300.00", exact: true })).toBeVisible();
  await expect(die.getByRole("cell", { name: "+$50.00", exact: true })).toBeVisible();

  // It has left Tooling to order and shows under On order with its PO.
  await page.goto("/tooling/to-order?state=ordered");
  await expect(rowWith(page, specNo)).toContainText(String(poNo));
  await page.goto("/tooling/to-order");
  await expect(rowWith(page, specNo)).toHaveCount(0);

  const tools = await rpc.listTooling({ search: dieNumber });
  for (const tool of tools) await rpc.retireTooling({ id: tool.id });
});

test("creates a PO from one row with its supplier on file, and opens a blank tooling PO", async ({
  page,
  rpc,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const dieNumber = testCode(9);
  const specNo = await dieToOrder(dieNumber);
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc.createSupplier({ code: supplierCode, name: supplierName });
  // An earlier die for the same item came from this maker: that is the supplier on file.
  await rpc.createPurchaseOrder({
    type: "tooling",
    supplierCode,
    lines: [{ quantity: 1, tooling: { kind: "die", specNos: [specNo] } }],
  });

  await openPage(page, "/tooling/to-order", "Tooling to order");
  // The list renders in the browser only: once its row shows, the page is interactive.
  const row = rowWith(page, specNo);
  await expect(row).toContainText("New cutting die");

  // New tooling PO opens the new PO dialog with Tooling picked.
  const blank = await openDialog(page, "New tooling PO", "New purchase order");
  await expect(blank).toBeVisible();
  await expect(blank.getByLabel("Type")).toContainText("Tooling (steel dies and print plates)");
  await closeWith(blank, "Cancel");

  const raise = await openDialog(
    row,
    `Create PO for New cutting die for ${specNo}`,
    "Raise tooling PO",
  );
  await expect(raise.getByRole("combobox", { name: "Supplier" })).toContainText(supplierName);
  await expect(raise).toContainText(`Last bought from ${supplierName}`);
  // The die is named by its number, as on the list, beside its price.
  await says(rowWith(raise, specNo), `New cutting die ${dieNumber}`);
  await raise.getByLabel(`Price for New cutting die for ${specNo}`).fill("275");
  await press(raise, "Raise PO");

  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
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
