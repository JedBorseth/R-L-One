import type { APIRequestContext, Locator } from "@playwright/test";
import { dieToOrder, newSupplier, openPo, poLine, raisedPo } from "./buying-records.ts";
import { canSeedSql } from "./db.ts";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import {
  choose,
  fillIn,
  isRefused,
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

test("the item's approved CAD goes on the die PO, is sent with it and follows the die in", async ({
  page,
  request,
  rpc,
}) => {
  test.skip(!canSeedSql, "seeds with SQL: local stack only");
  const specNo = await dieToOrder(rpc, {
    numberOutDeckle: 2,
    numberOutChop: 2,
    dieWidth16ths: 640,
    dieLength16ths: 768,
  });
  await uploadCad(request, specNo, "A");
  // Approved later, B is the current revision and A becomes old.
  await uploadCad(request, specNo, "B");
  const maker = await newSupplier(rpc, "ZZ Die Maker");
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
  const file = (list: Locator, name: string) =>
    list.getByRole("listitem").filter({ hasText: name });
  await expect(file(itemFiles, "rev B.dxf")).toContainText("Current, approved");
  await expect(file(itemFiles, "rev A.dxf")).toContainText("Old revision");
  await page.keyboard.press("Escape");
  await expect(filesDialog).toBeHidden();

  // Raising the PO ticks the current CAD only.
  const raise = await openDialog(
    row,
    `Create PO for New cutting die for ${specNo}`,
    "Raise tooling PO",
  );
  await choose(raise, "Supplier", `${maker.name} (${maker.code})`);
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev B.dxf" })).toBeChecked();
  await expect(raise.getByRole("checkbox", { name: "Send ZZ die rev A.dxf" })).not.toBeChecked();
  await press(raise, "Raise PO");

  const poNo = await raisedPo(page);
  // The line shows what the maker needs, filled in from the item, and its approved CAD.
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const line = poLine(page);
  await says(line, "4 up", "CAD rev B approved");
  const forMaker = panelNamed(page, "Files for the maker").getByRole("list", { name: "Files" });
  await expect(forMaker).toContainText("ZZ die rev B.dxf");
  await expect(forMaker).not.toContainText("rev A");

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
  await isRefused(receive, "Book receipt", "enter the die number");
  await fillIn(receive, { "Die number": dieNumber, "Shelf location": "ZZ Shelf 9" });
  await press(receive, "Line 1 matches the CAD");
  await closeWith(receive, "Book receipt");

  // The die record has its shelf, number up and the CAD, without retyping or uploading again.
  await openPage(page, "/tooling/dies", "Dies");
  await page.getByLabel("Search").fill(dieNumber);
  const die = rowWith(page, dieNumber);
  await expect(die).toContainText("ZZ Shelf 9");
  const dieFiles = await openDialog(die, `Files for ${dieNumber}`, `Die ${dieNumber}`);
  await expect(file(dieFiles, "ZZ die rev B.dxf")).toContainText("Current, approved");
  await page.keyboard.press("Escape");

  const tools = await rpc.listTooling({ search: dieNumber });
  for (const tool of tools) await rpc.retireTooling({ id: tool.id });
});

test("sending a die PO with no approved CAD warns", async ({ page, rpc }) => {
  const { code: supplierCode } = await newSupplier(rpc, "ZZ Die Maker");
  const po = await rpc.createPurchaseOrder({
    type: "tooling",
    supplierCode,
    lines: [{ quantity: 1, tooling: { kind: "die", number: testCode(9) } }],
  });
  await openPo(page, po.poNo);
  await expect(poLine(page)).toContainText("No approved CAD");
  await page.getByRole("button", { name: "Mark as sent" }).first().click();
  const send = page.getByRole("dialog", { name: `Mark PO ${po.poNo} as sent` });
  await expect(
    send.getByRole("alert").filter({ hasText: "Line 1 has no approved CAD" }),
  ).toBeVisible();
});
