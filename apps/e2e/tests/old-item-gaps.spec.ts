import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
import { millBoard, rpc, testCode } from "./print-helpers.ts";

/**
 * An item brought over from the old system without its pieces (docs/departures.md, "An item with
 * no blank or no pieces says so"): the order line says so, the job sheet draws nothing from the
 * stand-in size, and the pieces are typed on the item.
 */
test.use({ storageState: STAFF_STATE });

test("an old partition says it has no pieces, and is completed on its item page", async ({
  page,
  request,
}) => {
  const code = testCode();
  const name = `ZZ Gaps ${code}`;
  await rpc(request, "createCustomer", { code, name });
  // One cell's size, and cells counted as the number out.
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ partition ${code} 12 cells`,
    length16ths: 48,
    width16ths: 48,
    depth16ths: 128,
    blankWidth16ths: 48,
    blankLength16ths: 48,
    numberOutDeckle: 5,
    numberOutChop: 7,
    supplierMaterialId: await millBoard(request),
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/orders/new?customer=${code}`);
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByPlaceholder("Item, part number, their reference or description…").fill(code);
  await page.getByRole("option").filter({ hasText: code }).first().click();
  const missing = page
    .getByRole("region", { name: "Line 1", exact: true })
    .getByRole("note", { name: "Missing on the item" });
  await expect(missing).toContainText("no pieces on file");
  await expect(missing.getByRole("link", { name: "Complete the item" })).toHaveAttribute(
    "href",
    new RegExp(`/specs/${specNo}`),
  );

  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1500,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  await page.goto(`/production/${line.worksOrderNo}/print`);
  const before = squashed((await downloadPdf(page)).text);
  expect(before).toContain(squashed("This partition has no pieces on file"));
  // 1,500 at "35 out" would be 43 sheets of nothing it is made of.
  expect(before).toContain(squashed("Not known"));

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Put the pieces on file" }).click();
  const dialog = page.getByRole("dialog", { name: "Partition pieces" });
  await dialog.getByLabel("Cells along").fill("4");
  await dialog.getByLabel("Cells across").fill("3");
  await dialog.getByRole("button", { name: "Use that size" }).click();
  await expect(dialog.getByLabel("Length (in)", { exact: true })).toHaveValue("12");
  await dialog.getByLabel("Sheet width (in)").fill("40");
  await dialog.getByLabel("Sheet length (in)").fill("24");
  await dialog.getByRole("textbox", { name: /reason/i }).fill("Pieces from the old card");
  await dialog.getByRole("button", { name: "Save pieces" }).click();
  await expect(dialog).toBeHidden();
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
