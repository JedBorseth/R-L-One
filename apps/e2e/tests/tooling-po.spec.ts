import { dieToOrder, newSupplier, poLine, raisedPo } from "./buying-records.ts";
import { canSeedSql } from "./db.ts";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, openDialog, openPage, pickAction, press, rowWith, says } from "./screen.ts";

test("raises a tooling PO for a die to order and receives it into the register", async ({
  page,
  rpc,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder(rpc);
  const maker = await newSupplier(rpc, "ZZ Die Maker");
  const dieNumber = testCode(9);

  await openPage(page, "/tooling/to-order", "Tooling to order");
  const row = rowWith(page, specNo);
  await expect(row).toContainText("New cutting die");
  await row.getByRole("checkbox", { name: `Pick New cutting die for ${specNo}` }).click();
  const raise = await openDialog(page, "Raise tooling PO (1)", "Raise tooling PO");
  await choose(raise, "Supplier", `${maker.name} (${maker.code})`);
  await press(raise, "Raise PO");

  const poNo = await raisedPo(page);
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = poLine(page);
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
  for (const money of ["$250.00", "$300.00", "+$50.00"]) {
    await expect(die.getByRole("cell", { name: money, exact: true })).toBeVisible();
  }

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
  const specNo = await dieToOrder(rpc, { dieRef: dieNumber });
  const maker = await newSupplier(rpc, "ZZ Die Maker");
  // An earlier die for the same item came from this maker: that is the supplier on file.
  await rpc.createPurchaseOrder({
    type: "tooling",
    supplierCode: maker.code,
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
  await expect(raise.getByRole("combobox", { name: "Supplier" })).toContainText(maker.name);
  await expect(raise).toContainText(`Last bought from ${maker.name}`);
  // The die is named by its number, as on the list, beside its price.
  await says(rowWith(raise, specNo), `New cutting die ${dieNumber}`);
  await raise.getByLabel(`Price for New cutting die for ${specNo}`).fill("275");
  await press(raise, "Raise PO");

  await raisedPo(page);
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(poLine(page)).toContainText(specNo);
  await expect(page.getByRole("table", { name: "Cost vs charge" })).toContainText("$275.00");
});
