import { expect, test } from "./fixtures.ts";
import { closeWith, orderItem } from "./records.ts";
import { openDialog, photo, press, rowWith, says, shows } from "./screen.ts";
import {
  createShipment,
  newSite,
  readyToShip,
  restFollows,
  shipLine,
  toShipOf,
} from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

test("ships over the order quantity up to the over/under allowance, no further", async ({
  page,
  rpc,
}) => {
  const { code, line, ref } = await readyToShip(rpc, 1500);
  const allowed = line.maxQuantity;
  expect(allowed).toBeGreaterThanOrEqual(1000);

  const dialog = await createShipment(page, code, ref);
  if (allowed > 1000) {
    await expect(
      dialog.getByText(`up to ${allowed.toLocaleString("en-CA")}`, { exact: true }),
    ).toBeVisible();
  }
  const quantity = toShipOf(dialog, ref);
  await quantity.fill(String(allowed + 1));
  await press(dialog, "Ship and invoice");
  await says(dialog.getByRole("alert"), `can ship at most ${allowed.toLocaleString("en-CA")}`);
  await expect(dialog.getByRole("alert")).toContainText("over/under allowance");

  await quantity.fill(String(allowed));
  await closeWith(dialog, "Ship and invoice");
  const [despatch] = await rpc.listDespatches({ customerCode: code });
  expect(despatch?.totalQuantity).toBe(allowed);
});

test("stores a signed proof of delivery and lists shipments still without one", async ({
  page,
  rpc,
}) => {
  const { code, lineId } = await readyToShip(rpc, 250);
  const { despatchNo } = await shipLine(rpc, code, lineId, 250);

  // Waiting for its proof of delivery.
  await page.goto(`/despatches?customer=${code}&proof=missing`);
  // The customer filter is a picker that shows the account the link chose.
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(code);
  const row = rowWith(page, String(despatchNo));
  await expect(row).toContainText("Missing");

  // The note and its invoice share the number: the first link is the note.
  await row
    .getByRole("link", { name: String(despatchNo) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${despatchNo}$`));
  await expect(page.getByText("No signed proof of delivery yet")).toBeVisible();
  await page.getByLabel("Proof of delivery file").setInputFiles(photo("zz-signed-bol.png"));
  await shows(page, "zz-signed-bol.png", /uploaded by .+ on /);

  const viewer = await openDialog(page, "View proof of delivery", "Proof of delivery");
  await expect(viewer.getByRole("img", { name: "zz-signed-bol.png" })).toBeVisible();
  await expect(viewer.getByRole("link", { name: "Download" })).toHaveAttribute(
    "download",
    "zz-signed-bol.png",
  );
  await page.keyboard.press("Escape");

  // Only PDFs and photos.
  await page.getByLabel("Proof of delivery file").setInputFiles({
    name: "zz-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a scan"),
  });
  await expect(page.getByRole("alert")).toContainText("Choose a PDF or a photo");

  await page.goto(`/despatches?customer=${code}&proof=missing`);
  await expect(page.getByText("No BOLs match.")).toBeVisible();
  await page.goto(`/despatches?customer=${code}`);
  await expect(rowWith(page, String(despatchNo))).not.toContainText("Missing");
});

test("clears many missing proofs at once: scans matched by name, and copies kept on paper", async ({
  page,
  rpc,
}) => {
  const { code, lineId } = await readyToShip(rpc, 300);
  const ship = async () => (await shipLine(rpc, code, lineId, 100)).despatchNo;
  const [named, typed, onPaper] = [await ship(), await ship(), await ship()];

  await page.goto(`/despatches?customer=${code}&proof=missing`);
  await press(page, "Upload signed BOLs…", { timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Upload signed BOLs" });
  await dialog
    .getByLabel("Signed BOL files")
    .setInputFiles([photo(`BOL ${named} signed 2026-12-30.png`), photo("zz-scan.png")]);
  await expect(dialog.getByLabel(/^BOL number for BOL/)).toHaveValue(String(named));
  await expect(dialog).toContainText("No BOL number in its name. Enter it.");
  await dialog.getByLabel("BOL number for zz-scan.png").fill(String(typed));
  await closeWith(dialog, "Save 2 files");

  const row = (no: number) => rowWith(page, String(no));
  await expect(row(named)).toHaveCount(0);
  await expect(row(typed)).toHaveCount(0);
  await page.getByRole("checkbox", { name: `Tick BOL ${onPaper}` }).check();
  await press(page, "Signed copy on file (1)");
  await expect(page.getByText("No BOLs match.")).toBeVisible();
  await page.goto(`/despatches?customer=${code}`);
  await expect(row(onPaper)).toContainText("On paper");
});

test("picks lines for one delivery address per shipment, and blind only to a named one", async ({
  page,
  rpc,
}) => {
  // One made-up customer with an order to its account address and one to a named site.
  const { code, specNo, ref: homeRef } = await readyToShip(rpc, 300);
  const site = await newSite(rpc, code);
  const second = await orderItem(rpc, specNo, 500, { price: 1.5, customerPo: `PO-${code}-2` });
  await rpc.updateSalesOrder({ orderNo: second.order.orderNo, deliveryAddressId: site.id });
  await rpc.bookToStock({ woNo: second.woNo, quantity: 200 });
  const awayRef = `${second.order.orderNo}/${second.line.lineNo}`;

  // Wide enough for the Deliver to column, which a narrower screen may leave out.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await expect(rowWith(page, awayRef)).toContainText("ZZ Site · Othertown");
  await expect(rowWith(page, homeRef)).toContainText("Account address");

  // Picking the account-address line leaves the site's line out of reach.
  await page.getByRole("checkbox", { name: `Select line ${homeRef}` }).check();
  await expect(page.getByRole("checkbox", { name: `Select line ${awayRef}` })).toBeDisabled();
  let dialog = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(dialog).toContainText("Account address");
  // A blind note never names the customer, so it needs a named delivery address.
  await expect(dialog.getByRole("checkbox", { name: /Blind BOL/ })).toBeDisabled();
  await press(dialog, "Cancel");
  await press(page, "Clear selection");

  await page.getByRole("checkbox", { name: `Select line ${awayRef}` }).check();
  await expect(page.getByRole("checkbox", { name: `Select line ${homeRef}` })).toBeDisabled();
  await press(page, "Create shipment…");
  dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog).toContainText("ZZ Site · Othertown");
  await dialog.getByRole("checkbox", { name: /Blind BOL/ }).check();
  await restFollows(dialog, awayRef);
  await closeWith(dialog, "Ship and invoice");
  const [despatch] = await rpc.listDespatches({ customerCode: code });
  expect(despatch?.blind).toBe(true);
});
