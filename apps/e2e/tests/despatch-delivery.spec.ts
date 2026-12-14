import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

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
  await page.getByRole("button", { name: "Create despatch…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create despatch note" });
  if (allowed > 1000) {
    await expect(dialog.getByText(`up to ${allowed.toLocaleString("en-CA")}`)).toBeVisible();
  }
  const quantity = dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` });
  await quantity.fill(String(allowed + 1));
  await dialog.getByRole("button", { name: "Despatch and invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `can ship at most ${allowed.toLocaleString("en-CA")}`,
  );
  await expect(dialog.getByRole("alert")).toContainText("over/under allowance");

  await quantity.fill(String(allowed));
  await dialog.getByRole("button", { name: "Despatch and invoice" }).click();
  await expect(dialog).toBeHidden();
  const [despatch] = await rpc<ReadonlyArray<{ totalQuantity: number }>>(
    page.request,
    "listDespatches",
    { customerCode: code },
  );
  expect(despatch?.totalQuantity).toBe(allowed);
});

test("stores a signed proof of delivery and lists despatches still without one", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 250);
  const { despatchNo } = await rpc<{ despatchNo: number }>(page.request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250 }],
  });

  // Waiting for its proof of delivery.
  await page.goto(`/despatches?customer=${code}&proof=missing`);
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
  await expect(page.getByText("No despatches match.")).toBeVisible();
  await page.goto(`/despatches?customer=${code}`);
  await expect(page.getByRole("row").filter({ hasText: String(despatchNo) })).not.toContainText(
    "Missing",
  );
});
