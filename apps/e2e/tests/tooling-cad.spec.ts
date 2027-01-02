import type { APIRequestContext } from "@playwright/test";
import { canSeedSql, sql } from "./db.ts";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import {
  choose,
  fillIn,
  openDialog,
  openPage,
  panelNamed,
  press,
  rowWith,
  says,
} from "./screen.ts";

const dxf = (revision: string) =>
  Buffer.from(`0\nSECTION\n999\nZZ die revision ${revision}\n0\nEOF\n`);

/** Uploads a CAD to item `specNo` as the browser does, approved; returns its file id. */
async function uploadCad(request: APIRequestContext, specNo: string, revision: string) {
  const response = await request.post(
    `/files/attachments?kind=spec&key=${specNo}&fileName=ZZ%20die%20rev%20${revision}.dxf&drawing=cad&revision=${revision}&approved=1`,
    { data: dxf(revision), headers: { "content-type": "application/octet-stream" } },
  );
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: number }).id;
}

/** A made-up customer's item and a proposal to buy it a new die. */
async function dieToOrder() {
  const customerCode = testCode(8);
  await sql("INSERT INTO customers (code, name) VALUES ($1, $2)", [
    customerCode,
    `ZZ CAD ${customerCode}`,
  ]);
  const [spec] = await sql<{ id: number; itemNo: string }>(
    `INSERT INTO specs (item_no, customer_code)
     VALUES ('ZZC' || (1000 + nextval(pg_get_serial_sequence('specs', 'id'))), $1)
     RETURNING id, item_no AS "itemNo"`,
    [customerCode],
  );
  await sql(
    `INSERT INTO spec_versions (spec_id, version_no, status, description, number_out_deckle,
                                number_out_chop, die_width_16ths, die_length_16ths)
     VALUES ($1, 1, 'approved', 'ZZ die-cut tray', 2, 2, 640, 768)`,
    [spec!.id],
  );
  await sql("INSERT INTO tooling_needs (kind, spec_id, charge) VALUES ('die', $1, 300)", [
    spec!.id,
  ]);
  return spec!.itemNo;
}

test("the item's approved CAD goes on the die PO, is sent with it and follows the die in", async ({
  page,
  request,
  rpc,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder();
  await uploadCad(request, specNo, "A");
  // Approved later, B is the current revision and A becomes old.
  await uploadCad(request, specNo, "B");
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc.createSupplier({ code: supplierCode, name: supplierName });
  const dieNumber = testCode(9);

  await openPage(page, "/tooling/to-order", "Tooling to order");
  const row = rowWith(page, specNo);
  await expect(row).toContainText("New cutting die");

  // The row's Files shows the item's CADs, the current one plain and the old one marked.
  const filesDialog = await openDialog(
    row,
    `Files for New cutting die for ${specNo}`,
    `Files for new cutting die for ${specNo}`,
  );
  const itemFiles = filesDialog.getByRole("list", { name: "Files" }).first();
  await says(itemFiles.getByRole("listitem").filter({ hasText: "rev B.dxf" }), "Current, approved");
  await says(itemFiles.getByRole("listitem").filter({ hasText: "rev A.dxf" }), "Old revision");
  await page.keyboard.press("Escape");
  await expect(filesDialog).toBeHidden();

  // Raising the PO ticks the current CAD only.
  const raise = await openDialog(
    row,
    `Create PO for New cutting die for ${specNo}`,
    "Raise tooling PO",
  );
  await choose(raise, "Supplier", `${supplierName} (${supplierCode})`);
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev B.dxf" })).toBeChecked();
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev A.dxf" })).not.toBeChecked();
  await press(raise, "Raise PO");

  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible();
  // The line shows what the maker needs, filled in from the item, and its approved CAD.
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await says(line, "4 up", "CAD rev B approved");
  const forMaker = panelNamed(page, "Files for the maker");
  await expect(forMaker.getByRole("list", { name: "Files" })).toContainText("ZZ die rev B.dxf");
  await expect(forMaker.getByRole("list", { name: "Files" })).not.toContainText("rev A");

  // Sending lists the files that go, and the send keeps which revision went.
  await page.getByRole("button", { name: "Mark as sent" }).first().click();
  const send = page.getByRole("dialog", { name: `Mark PO ${poNo} as sent` });
  await expect(send.getByRole("link", { name: "ZZ die rev B.dxf" })).toBeVisible();
  await expect(send.getByRole("alert").filter({ hasText: "approved CAD" })).toHaveCount(0);
  await closeWith(send, "Mark as sent");
  await expect(page.getByTestId("po-send-files")).toContainText("CAD rev B, line 1");

  // A die can't be received without its number, shelf and the CAD check.
  const receive = await openDialog(page, "Receive goods", "Receive goods");
  await press(receive, "Receive all");
  await press(receive, "Book receipt");
  await expect(receive.getByRole("alert")).toContainText("enter the die number");
  await fillIn(receive, { "Die number": dieNumber, "Shelf location": "ZZ Shelf 9" });
  await press(receive, "Line 1 matches the CAD");
  await closeWith(receive, "Book receipt");

  // The die record has its shelf, number up and the CAD, without retyping or uploading again.
  await openPage(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(dieNumber);
  const die = rowWith(page, dieNumber);
  await expect(die).toContainText("ZZ Shelf 9");
  const dieFiles = await openDialog(die, `Files for ${dieNumber}`, `Die ${dieNumber}`);
  await says(
    dieFiles.getByRole("listitem").filter({ hasText: "ZZ die rev B.dxf" }),
    "Current, approved",
  );
  await page.keyboard.press("Escape");

  const tools = await rpc.listTooling({ search: dieNumber });
  for (const tool of tools) await rpc.retireTooling({ id: tool.id });
});

test("sending a die PO with no approved CAD warns", async ({ page, rpc }) => {
  const supplierCode = testCode(8);
  await rpc.createSupplier({ code: supplierCode, name: `ZZ Die Maker ${supplierCode}` });
  const po = await rpc.createPurchaseOrder({
    type: "tooling",
    supplierCode,
    lines: [{ quantity: 1, tooling: { kind: "die", number: testCode(9) } }],
  });
  await page.goto(`/purchasing/${po.poNo}`);
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText("No approved CAD");
  await page.getByRole("button", { name: "Mark as sent" }).first().click();
  const send = page.getByRole("dialog", { name: `Mark PO ${po.poNo} as sent` });
  await expect(
    send.getByRole("alert").filter({ hasText: "Line 1 has no approved CAD" }),
  ).toBeVisible();
});
