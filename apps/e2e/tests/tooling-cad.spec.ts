import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { canSeedSql, sql } from "./db.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Tooling POs carry the approved CAD from ordering to the die record (Trello card 114): the
 * item's current, approved CAD is ticked when the PO is raised and an old revision is not; the PO
 * shows it, says which revision went when it is sent, and receiving asks for the die number,
 * its shelf and the CAD check, then puts the CAD on the die. Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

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
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder();
  await uploadCad(request, specNo, "A");
  // Approved later, B is the current revision and A becomes old.
  await uploadCad(request, specNo, "B");
  const supplierCode = testCode(8);
  const supplierName = `ZZ Die Maker ${supplierCode}`;
  await rpc(request, "createSupplier", { code: supplierCode, name: supplierName });
  const dieNumber = testCode(9);

  await page.goto("/tooling/to-order");
  await expect(page.getByRole("heading", { name: "Tooling to order", level: 1 })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: specNo });
  await expect(row).toContainText("New cutting die", { timeout: 30_000 });

  // The row's Files shows the item's CADs, the current one plain and the old one marked.
  await row.getByRole("button", { name: `Files for New cutting die for ${specNo}` }).click();
  const filesDialog = page.getByRole("dialog", { name: `Files for new cutting die for ${specNo}` });
  const itemFiles = filesDialog.getByRole("list", { name: "Files" }).first();
  await expect(itemFiles.getByRole("listitem").filter({ hasText: "rev B.dxf" })).toContainText(
    "Current, approved",
  );
  await expect(itemFiles.getByRole("listitem").filter({ hasText: "rev A.dxf" })).toContainText(
    "Old revision",
  );
  await page.keyboard.press("Escape");
  await expect(filesDialog).toBeHidden();

  // Raising the PO ticks the current CAD only.
  await row.getByRole("button", { name: `Create PO for New cutting die for ${specNo}` }).click();
  const raise = page.getByRole("dialog", { name: "Raise tooling PO" });
  await raise.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: `${supplierName} (${supplierCode})` }).click();
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev B.dxf" })).toBeChecked();
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev A.dxf" })).not.toBeChecked();
  await raise.getByRole("button", { name: "Raise PO" }).click();

  await expect(page).toHaveURL(/\/purchasing\/\d+$/, { timeout: 30_000 });
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible();
  // The line shows what the maker needs, filled in from the item, and its approved CAD.
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText("4 up");
  await expect(line).toContainText("CAD rev B approved", { timeout: 30_000 });
  const forMaker = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Files for the maker" }),
  });
  await expect(forMaker.getByRole("list", { name: "Files" })).toContainText("ZZ die rev B.dxf");
  await expect(forMaker.getByRole("list", { name: "Files" })).not.toContainText("rev A");

  // Sending lists the files that go, and the send keeps which revision went.
  await page.getByRole("button", { name: "Mark as sent" }).first().click();
  const send = page.getByRole("dialog", { name: `Mark PO ${poNo} as sent` });
  await expect(send.getByRole("link", { name: "ZZ die rev B.dxf" })).toBeVisible();
  await expect(send.getByRole("alert").filter({ hasText: "approved CAD" })).toHaveCount(0);
  await send.getByRole("button", { name: "Mark as sent" }).click();
  await expect(send).toBeHidden();
  await expect(page.getByTestId("po-send-files")).toContainText("CAD rev B, line 1");

  // A die can't be received without its number, shelf and the CAD check.
  await page.getByRole("button", { name: "Receive goods" }).click();
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  await receive.getByRole("button", { name: "Receive all" }).click();
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive.getByRole("alert")).toContainText("enter the die number");
  await receive.getByLabel("Die number").fill(dieNumber);
  await receive.getByLabel("Shelf location").fill("ZZ Shelf 9");
  await receive.getByRole("button", { name: "Line 1 matches the CAD" }).click();
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive).toBeHidden();

  // The die record has its shelf, number up and the CAD, without retyping or uploading again.
  await page.goto("/tooling/dies");
  await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible();
  await page.getByLabel("Search").fill(dieNumber);
  const die = page.getByRole("row").filter({ hasText: dieNumber });
  await expect(die).toContainText("ZZ Shelf 9", { timeout: 30_000 });
  await die.getByRole("button", { name: `Files for ${dieNumber}` }).click();
  const dieFiles = page.getByRole("dialog", { name: `Die ${dieNumber}` });
  await expect(
    dieFiles.getByRole("listitem").filter({ hasText: "ZZ die rev B.dxf" }),
  ).toContainText("Current, approved");
  await page.keyboard.press("Escape");

  const tools = await rpc<Array<{ id: number }>>(request, "listTooling", { search: dieNumber });
  for (const tool of tools) await rpc(request, "retireTooling", { id: tool.id });
});

test("sending a die PO with no approved CAD warns", async ({ page, request }) => {
  const supplierCode = testCode(8);
  await rpc(request, "createSupplier", {
    code: supplierCode,
    name: `ZZ Die Maker ${supplierCode}`,
  });
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "tooling",
    supplierCode,
    lines: [{ quantity: 1, tooling: { kind: "die", number: testCode(9) } }],
  });
  await page.goto(`/purchasing/${po.poNo}`);
  const line = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
  await expect(line).toContainText("No approved CAD", { timeout: 30_000 });
  await page.getByRole("button", { name: "Mark as sent" }).first().click();
  const send = page.getByRole("dialog", { name: `Mark PO ${po.poNo} as sent` });
  await expect(
    send.getByRole("alert").filter({ hasText: "Line 1 has no approved CAD" }),
  ).toBeVisible();
});
