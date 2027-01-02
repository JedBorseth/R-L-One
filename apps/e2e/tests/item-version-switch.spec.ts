import { expect, type Rpc, test } from "./fixtures.ts";
import { CARTON, customerNamed, orderItem, priceAndApprove } from "./records.ts";
import { openDialog, press, says } from "./screen.ts";

/**
 * A customer's approved box ordered with a job whose sheet has been printed, then corrected
 * as version 2 (approved): longer, and dearer at the ordered quantity.
 */
async function orderedThenCorrected(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Version switch");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ switch RSC",
    ...CARTON,
  });
  const specNo = spec.specNo;
  await priceAndApprove(rpc, specNo, [{ quantity: 1000, priceEach: 1.5 }]);
  const created = await orderItem(rpc, specNo, 1000, { price: 1.5, dueIn: 10 });
  const woNo = created.line.worksOrderNo!;
  await rpc.markJobSheetPrinted({ woNo });

  await rpc.raiseSpecVersion({ specNo, versionReason: "ZZ wrong length" });
  await rpc.updateSpecVersion({ specNo, versionNo: 2, length16ths: 300 });
  await rpc.setSpecQtyBreaks({
    specNo,
    versionNo: 2,
    breaks: [{ quantity: 1000, priceEach: 1.75 }],
  });
  await rpc.setSpecStatus({ specNo, versionNo: 2, status: "approved" });
  return { specNo, latest: `${specNo}.1`, orderNo: created.order.orderNo, woNo };
}

test("switches a job to the latest version from its notice and voids the printed sheet", async ({
  page,
  rpc,
}) => {
  const { specNo, latest, woNo } = await orderedThenCorrected(rpc);

  await page.goto(`/production/${woNo}`);
  const notice = page.getByTestId("outdated-version-notice");
  await says(notice, `This job is for ${specNo}`, `${latest} is the latest approved version`);
  const dialog = await openDialog(notice, "Switch to latest version", "Change line 1's item");
  await expect(dialog.getByRole("combobox", { name: "Version" })).toContainText(latest);
  const preview = dialog.getByTestId("change-item-preview");
  await says(preview, "Its job moves with it", "Price");
  // The new version's price differs: offered, but the line keeps its own unless ticked.
  await expect(dialog.getByRole("checkbox", { name: "Use new price" })).not.toBeChecked();
  const done = await openDialog(dialog, "Change item", `Line 1 is now for ${latest}`);
  await says(done, "Its job moved with it.", "is void: take it off the floor");
  await press(done, "Done");

  const voided = page.getByTestId("job-sheet-void");
  await says(voided, "Reprint needed — earlier copy void", `is void: item changed to ${latest}`);
  await expect(page.getByTestId("outdated-version-notice")).toHaveCount(0);

  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
  await expect(history.getByTestId("history-entry").first()).toBeVisible();
  await expect(history).toContainText(`Switched from ${specNo} to ${latest}`);
});

test("a new price asked for without prices.edit waits for approval", async ({
  page,
  rpc,
  pageAs,
}) => {
  const { specNo, latest, orderNo } = await orderedThenCorrected(rpc);
  const sales = await pageAs(["sales"]);

  await sales.goto(`/orders/${orderNo}`);
  const notice = sales.getByTestId("outdated-version-notice");
  await expect(notice).toContainText(`Line 1 is for ${specNo}`);
  const dialog = await openDialog(notice, "Switch to latest version", "Change line 1's item");
  await expect(dialog).toContainText("You can't change prices");
  await dialog.getByRole("checkbox", { name: "Use new price" }).check();
  const done = await openDialog(dialog, "Change item", `Line 1 is now for ${latest}`);
  await expect(done).toContainText("keeps its price until someone who can change prices");
  await press(done, "Done");

  const waiting = sales.getByTestId("price-change-notice");
  await expect(waiting).toContainText("Line 1: price change awaiting approval");
  await expect(waiting.getByRole("button", { name: "Approve new price" })).toHaveCount(0);

  // Someone who may change prices approves it: the line takes the new price.
  await page.goto(`/orders/${orderNo}`);
  const asked = page.getByTestId("price-change-notice");
  await expect(asked).toContainText(`Switched from ${specNo}`);
  await press(asked, "Approve new price");
  await expect(page.getByText(`Line 1 is on ${latest}'s price`)).toBeVisible();
  await expect(page.getByTestId("price-change-notice")).toHaveCount(0);
});
