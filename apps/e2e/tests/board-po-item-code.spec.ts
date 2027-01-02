import { boardJob, stockBoard } from "./buying-records.ts";
import { openCommandMenu } from "./command-menu.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { millGrade } from "./records.ts";
import { contains, pickAction, press, says } from "./screen.ts";

/**
 * Item codes on board POs (Trello card 120): board bought for a customer's order goes to the
 * supplier as the PO number with a disguised item code after it, worked out by RL One; stock
 * sheets get the plain number; and the full code finds the PO. ZZ data only.
 */

/** First letter, the number, last letter: ZZQ1004 gives Z1004Q. */
const codeOf = (itemNo: string) => {
  const [, letters = "", rest = ""] = /^([A-Z]+)(\d.*)$/.exec(itemNo) ?? [];
  return `${letters[0]}${rest}${letters.at(-1)}`;
};

/**
 * A mill's stock sheet, a job for a customer's item of that grade (`boardJob`), and how to raise a PO
 * for the sheet: its lines are 240 for the job, then 120 for stock.
 */
async function boardAndJob(rpc: Rpc) {
  const { mill, materialId, supplierMaterialId } = await millGrade(rpc);
  const { partId } = await stockBoard(rpc, materialId);
  const { code, woNo, specNo } = await boardJob(rpc, supplierMaterialId);
  const forJob = { partId, quantity: 240, worksOrderNo: woNo };
  const forStock = { partId, quantity: 120 };
  const raise = (...lines: ReadonlyArray<typeof forJob | typeof forStock>) =>
    rpc.createPurchaseOrder({ type: "board", supplierCode: mill, lines });
  return { raise, forJob, forStock, woNo, specNo, customerCode: code };
}

test("prints a customer order's board PO with the item code, and stock sheets without", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { raise, forJob, forStock, specNo, customerCode } = await boardAndJob(rpc);
  const job = await raise(forJob);
  const stock = await raise(forStock);
  const ref = `${job.poNo}-${codeOf(specNo)}`;

  // The supplier's copy: the code after the PO number, nobody typed it, and nothing that says
  // whose item it is.
  await page.goto(`/purchasing/${job.poNo}/print`);
  const doc = (await downloadPdf(page)).text;
  contains(doc, `PO no. for load tag: ${ref}`, `Please quote PO ${ref} on`);
  expect(doc).not.toContain(specNo);
  expect(doc).not.toContain(`ZZ Board ${customerCode}`);

  // Stock sheets: the plain number.
  await page.goto(`/purchasing/${stock.poNo}/print`);
  const stockDoc = (await downloadPdf(page)).text;
  expect(stockDoc).toContain(`Please quote PO ${stock.poNo} on`);
  expect(stockDoc).not.toContain("PO no. for load tag");

  // The full code from a load tag finds the same PO as its number.
  for (const query of [ref, String(job.poNo)]) {
    await page.goto("/");
    const { menu, input } = await openCommandMenu(page);
    await input.fill(query);
    const hit = menu
      .getByRole("group", { name: "Purchase orders" })
      .getByRole("option")
      .filter({ hasText: String(job.poNo) })
      .first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page).toHaveURL(new RegExp(`/purchasing/${job.poNo}$`));
  }
});

test("asks for the item when a customer order's board line has none, and takes its job", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { raise, forJob, forStock, woNo, specNo } = await boardAndJob(rpc);
  // A customer order's PO (it has a job line) with a second line that names no job.
  const { poNo } = await raise(forJob, forStock);

  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/purchasing/${poNo}`);
  const prompt = page.getByRole("status", { name: "Item to link" });
  await expect(prompt).toContainText("Line 2 has no item");

  await pickAction(page, "Actions for line 2", "Edit");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Job", { exact: true }).fill(String(woNo));
  await press(dialog, "Save");
  await expect(page.getByText("Line 2 saved")).toBeVisible();

  await expect(prompt).toHaveCount(0);
  await says(page.getByTestId("line-supplier-po-2"), `${poNo}-${codeOf(specNo)}`);
});
