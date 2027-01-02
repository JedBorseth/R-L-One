import { expect, test } from "./fixtures.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
import { millBoard, testCode } from "./print-helpers.ts";
import { closeWith, orderItem, priceAndApprove } from "./records.ts";
import { fillIn, linksTo, openDialog, press } from "./screen.ts";

test("an old partition says it has no pieces, and is completed on its item page", async ({
  page,
  rpc,
}) => {
  const code = testCode();
  const name = `ZZ Gaps ${code}`;
  await rpc.createCustomer({ code, name });
  // One cell's size, and cells counted as the number out.
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: `ZZ partition ${code} 12 cells`,
    length16ths: 48,
    width16ths: 48,
    depth16ths: 128,
    blankWidth16ths: 48,
    blankLength16ths: 48,
    numberOutDeckle: 5,
    numberOutChop: 7,
    supplierMaterialId: await millBoard(rpc),
  });
  await priceAndApprove(rpc, specNo, [{ quantity: 100, priceEach: 1.5 }]);

  await page.goto(`/orders/new?customer=${code}`);
  await press(page, "Add line");
  await page.getByPlaceholder("Item, part number, their reference or description…").fill(code);
  await page.getByRole("option").filter({ hasText: code }).first().click();
  const missing = page
    .getByRole("region", { name: "Line 1", exact: true })
    .getByRole("note", { name: "Missing on the item" });
  await expect(missing).toContainText("no pieces on file");
  await linksTo(missing, "Complete the item", new RegExp(`/specs/${specNo}`));

  const { line } = await orderItem(rpc, specNo, 1500, { price: 1.5, dueIn: 10 });
  await page.goto(`/production/${line.worksOrderNo}/print`);
  const before = squashed((await downloadPdf(page)).text);
  expect(before).toContain(squashed("This partition has no pieces on file"));
  // 1,500 at "35 out" would be 43 sheets of nothing it is made of.
  expect(before).toContain(squashed("Not known"));

  await page.goto(`/specs/${specNo}`);
  const dialog = await openDialog(page, "Put the pieces on file", "Partition pieces");
  await fillIn(dialog, { "Cells along": "4", "Cells across": "3" });
  await press(dialog, "Use that size");
  await expect(dialog.getByLabel("Length (in)", { exact: true })).toHaveValue("12");
  await fillIn(dialog, { "Sheet width (in)": "40", "Sheet length (in)": "24" });
  await dialog.getByRole("textbox", { name: /reason/i }).fill("Pieces from the old card");
  await closeWith(dialog, "Save pieces");
  // Two long pieces with 3 slots, three short ones with 2.
  const pieces = page.getByTestId("partition-pieces");
  await expect(pieces.getByRole("row", { name: /Long pieces/ })).toContainText("8 × 12″");
  await expect(pieces.getByRole("row", { name: /Short pieces/ })).toContainText("8 × 9″");
  await expect(page.getByRole("button", { name: "Edit pieces" })).toBeVisible();

  await page.goto(`/production/${line.worksOrderNo}/print`);
  // 40" × 24" takes five 8" strips 24" long: two partitions' long and short pieces.
  const after = await pdfSaying(page, "750");
  expect(squashed(after.text)).not.toContain(squashed("no pieces on file"));
});
