import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A 1 x 1 pixel PNG, standing in for a photo of a signed bill of lading. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number; maxQuantity: number };

/** A made-up customer's order line for 1,000 with `stock` booked to stock against its job. */
async function readyLine(page: Page, stock: number) {
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: stock });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { code, line };
}

test("ships over the order quantity up to the over/under allowance, no further", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 1500);
  const ref = `${line.orderNo}/${line.lineNo}`;
  const allowed = line.maxQuantity;
  expect(allowed).toBeGreaterThanOrEqual(1000);

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  if (allowed > 1000) {
    await expect(
      dialog.getByText(`up to ${allowed.toLocaleString("en-CA")}`, { exact: true }),
    ).toBeVisible();
  }
  const quantity = dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` });
  await quantity.fill(String(allowed + 1));
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `can ship at most ${allowed.toLocaleString("en-CA")}`,
  );
  await expect(dialog.getByRole("alert")).toContainText("over/under allowance");

  await quantity.fill(String(allowed));
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden();
  const [despatch] = await rpc<ReadonlyArray<{ totalQuantity: number }>>(
    page.request,
    "listDespatches",
    { customerCode: code },
  );
  expect(despatch?.totalQuantity).toBe(allowed);
});

test("stores a signed proof of delivery and lists shipments still without one", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 250);
  const { despatchNo } = await rpc<{ despatchNo: number }>(page.request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250 }],
  });

  // Waiting for its proof of delivery.
  await page.goto(`/despatches?customer=${code}&proof=missing`);
  // The customer filter is a picker that shows the account the link chose.
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(code);
  const row = page.getByRole("row").filter({ hasText: String(despatchNo) });
  await expect(row).toContainText("Missing");

  // The note and its invoice share the number: the first link is the note.
  await row
    .getByRole("link", { name: String(despatchNo) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${despatchNo}$`));
  await expect(page.getByText("No signed proof of delivery yet")).toBeVisible();
  await page.getByLabel("Proof of delivery file").setInputFiles({
    name: "zz-signed-bol.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await expect(page.getByText("zz-signed-bol.png")).toBeVisible();
  await expect(page.getByText(/uploaded by .+ on /)).toBeVisible();

  await page.getByRole("button", { name: "View proof of delivery" }).click();
  const viewer = page.getByRole("dialog", { name: "Proof of delivery" });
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
  await expect(page.getByRole("row").filter({ hasText: String(despatchNo) })).not.toContainText(
    "Missing",
  );
});

test("clears many missing proofs at once: scans matched by name, and copies kept on paper", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 300);
  const ship = () =>
    rpc<{ despatchNo: number }>(page.request, "createDespatch", {
      customerCode: code,
      lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
    });
  const named = (await ship()).despatchNo;
  const typed = (await ship()).despatchNo;
  const onPaper = (await ship()).despatchNo;
  const scan = (name: string) => ({ name, mimeType: "image/png", buffer: PIXEL_PNG });

  await page.goto(`/despatches?customer=${code}&proof=missing`);
  await page.getByRole("button", { name: "Upload signed BOLs…" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Upload signed BOLs" });
  await dialog
    .getByLabel("Signed BOL files")
    .setInputFiles([scan(`BOL ${named} signed 2026-12-30.png`), scan("zz-scan.png")]);
  await expect(dialog.getByLabel(/^BOL number for BOL/)).toHaveValue(String(named));
  await expect(dialog).toContainText("No BOL number in its name. Enter it.");
  await dialog.getByLabel("BOL number for zz-scan.png").fill(String(typed));
  await dialog.getByRole("button", { name: "Save 2 files" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });

  const row = (no: number) => page.getByRole("row").filter({ hasText: String(no) });
  await expect(row(named)).toHaveCount(0);
  await expect(row(typed)).toHaveCount(0);
  await page.getByRole("checkbox", { name: `Tick BOL ${onPaper}` }).check();
  await page.getByRole("button", { name: "Signed copy on file (1)" }).click();
  await expect(page.getByText("No BOLs match.")).toBeVisible();
  await page.goto(`/despatches?customer=${code}`);
  await expect(row(onPaper)).toContainText("On paper", { timeout: 30_000 });
});

test("picks lines for one delivery address per shipment, and blind only to a named one", async ({
  page,
}) => {
  // One made-up customer with an order to its account address and one to a named site.
  const { code, specNo, woNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: 300 });
  const site = await rpc<{ id: number }>(page.request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ Site",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  const second = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(page.request, "createOrderFromSpec", {
    specNo,
    quantity: 500,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    customerPo: `PO-${code}-2`,
  });
  await rpc(page.request, "updateSalesOrder", {
    orderNo: second.order.orderNo,
    deliveryAddressId: site.id,
  });
  await rpc(page.request, "bookToStock", { woNo: second.line.worksOrderNo, quantity: 200 });
  const lines = await rpc<ReadonlyArray<Ready & { deliveryAddressId: number | null }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: code },
  );
  const home = lines.find((l) => l.deliveryAddressId === null);
  const away = lines.find((l) => l.deliveryAddressId === site.id);
  if (!home || !away) throw new Error("both order lines should be ready to ship");
  const homeRef = `${home.orderNo}/${home.lineNo}`;
  const awayRef = `${away.orderNo}/${away.lineNo}`;

  // Wide enough for the Deliver to column, which a narrower screen may leave out.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await expect(page.getByRole("row").filter({ hasText: awayRef })).toContainText(
    "ZZ Site · Othertown",
  );
  await expect(page.getByRole("row").filter({ hasText: homeRef })).toContainText("Account address");

  // Picking the account-address line leaves the site's line out of reach.
  await page.getByRole("checkbox", { name: `Select line ${homeRef}` }).check();
  await expect(page.getByRole("checkbox", { name: `Select line ${awayRef}` })).toBeDisabled();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  let dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog).toContainText("Account address");
  // A blind note never names the customer, so it needs a named delivery address.
  await expect(dialog.getByRole("checkbox", { name: /Blind BOL/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Clear selection" }).click();

  await page.getByRole("checkbox", { name: `Select line ${awayRef}` }).check();
  await expect(page.getByRole("checkbox", { name: `Select line ${homeRef}` })).toBeDisabled();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog).toContainText("ZZ Site · Othertown");
  await dialog.getByRole("checkbox", { name: /Blind BOL/ }).check();
  await restFollows(dialog, awayRef);
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden();
  const [despatch] = await rpc<ReadonlyArray<{ blind: boolean }>>(page.request, "listDespatches", {
    customerCode: code,
  });
  expect(despatch?.blind).toBe(true);
});
