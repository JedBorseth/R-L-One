import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { restChoice, restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * Despatch as OrderlineBOX does it: pallets and a back-dated despatch on the BOL (PCKt004,
 * PCKt009), the delivery requirements' reschedule and notes (SOPe017) and the despatch
 * history line by line (SOPe018). Every record is a made-up ZZ one.
 */

/** A 1 x 1 pixel PNG, standing in for a photo of a signed bill of lading. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

type Ready = {
  salesOrderLineId: number;
  orderNo: number;
  lineNo: number;
  palletsRequired: number | null;
};

/**
 * A made-up customer's order line for 1,000 at $1.50 (250 a pallet), due in 10 days, with
 * `stock` booked to stock.
 */
async function readyLine(page: Page, stock: number) {
  const job = await newJob(page.request);
  if (stock > 0) await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: stock });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: job.code,
    includeWithoutStock: true,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { ...job, line };
}

async function openDialog(page: Page, code: string, ref: string) {
  await page.goto("/despatch");
  // The first load in a cold dev server compiles the page, so allow it some time.
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create shipment…" }).click();
  return page.getByRole("dialog", { name: "Create BOL" });
}

test("records pallets, a pallet breakdown, a keyed BOL number and a confirmed back date", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 1000);
  const ref = `${line.orderNo}/${line.lineNo}`;
  const dialog = await openDialog(page, code, ref);
  const despatchNo = 100000 + Math.floor(Math.random() * 390000);
  const yesterday = businessDaysFromToday(-1);

  await dialog.getByRole("spinbutton", { name: `Quantity to ship for line ${ref}` }).fill("620");
  await dialog.getByRole("spinbutton", { name: `Pallets for line ${ref}` }).fill("3");
  await dialog.getByLabel("BOL number").fill(String(despatchNo));
  await dialog.getByLabel("Pallets", { exact: true }).fill("3");
  await dialog.getByRole("button", { name: "Pallet breakdown" }).click();
  await dialog.getByLabel("Pallets in group 1").fill("2");
  await dialog.getByLabel("Quantity per pallet in group 1").fill("250");
  await dialog.getByRole("button", { name: "Pallet breakdown" }).click();
  await dialog.getByLabel("Pallets in group 2").fill("1");
  await dialog.getByLabel("Quantity per pallet in group 2").fill("120");

  // A date other than today has to be confirmed first.
  await dialog.getByLabel("Ship date").fill(yesterday);
  await expect(dialog.getByText("The ship date is not today.")).toBeVisible();
  const submit = dialog.getByRole("button", { name: "Ship and invoice" });
  await expect(submit).toBeDisabled();
  // The dialog says why, beside the button.
  const tick = `Use ${shownDate(yesterday)} anyway`;
  await expect(dialog.getByTestId("despatch-blocked-reason")).toContainText(`Tick “${tick}”`);
  await dialog.getByRole("checkbox", { name: tick, exact: true }).check();
  await expect(submit).toBeEnabled();
  await restFollows(dialog, ref);
  await submit.click();
  await expect(dialog).toBeHidden();

  const despatch = await rpc<{
    despatchNo: number;
    despatchDate: string;
    palletCount: number;
    lines: ReadonlyArray<{ palletCount: number }>;
  }>(page.request, "getDespatch", { despatchNo });
  expect(despatch).toMatchObject({ despatchNo, despatchDate: yesterday, palletCount: 3 });
  expect(despatch.lines[0]?.palletCount).toBe(3);

  // The BOL shows them.
  const sheet = page.getByRole("dialog", { name: `BOL ${despatchNo}` });
  await expect(sheet).toContainText("3 pallets");
  await expect(sheet).toContainText("2 × 250, 1 × 120");

  // The signed BOL goes on it there, without opening its page.
  const proof = sheet.getByRole("region", { name: "Proof of delivery" });
  await expect(proof).toContainText("No signed proof of delivery yet");
  await sheet.getByLabel("Proof of delivery file").setInputFiles({
    name: "zz-signed-bol.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await expect(proof).toContainText("zz-signed-bol.png");
  await expect(sheet.getByText("No proof of delivery", { exact: true })).toHaveCount(0);
});

test("closes a line short and adds the customer's PO the order came without", async ({ page }) => {
  const { code, orderNo, woNo, line } = await readyLine(page, 950);
  await rpc(page.request, "updateSalesOrder", { orderNo, customerPo: "" });
  const ref = `${line.orderNo}/${line.lineNo}`;
  const dialog = await openDialog(page, code, ref);
  const po = `PO-LATE-${code}`;

  await dialog.getByLabel(`Customer PO for line ${ref}`).fill(po);
  // 950 of the 1,000 is all there is: nothing more will be made.
  const choice = restChoice(dialog, ref);
  const ship = dialog.getByRole("button", { name: "Ship and invoice" });
  // Neither answer is picked for the shipper, and it does not ship without one.
  await expect(choice.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(choice).toContainText(`The rest will follow: job ${woNo} is still open`);
  await ship.click();
  await expect(dialog.getByRole("alert")).toContainText(
    `Line ${ref} ships 50 short: say whether the rest will follow or the line closes.`,
  );
  await choice
    .getByRole("radio", { name: "Close the line 50 short: the rest never ships" })
    .click();
  await ship.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  const order = await rpc<{
    status: string;
    lines: ReadonlyArray<{ status: string; customerPo: string; quantity: number }>;
  }>(page.request, "getSalesOrder", { orderNo });
  // Closed at what shipped, with the quantity ordered kept.
  expect(order.lines[0]).toMatchObject({ status: "complete", customerPo: po, quantity: 1000 });
  expect(order.status).toBe("complete");
});

test("ships to another delivery address and moves the order there", async ({ page }) => {
  const { code, orderNo, line } = await readyLine(page, 300);
  const site = await rpc<{ id: number }>(page.request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ New Site",
    addressLines: ["5 ZZ Lane"],
    city: "Othertown",
  });
  const dialog = await openDialog(page, code, `${line.orderNo}/${line.lineNo}`);
  await dialog.getByRole("spinbutton", { name: /Quantity to ship/ }).fill("100");
  await restFollows(dialog, `${line.orderNo}/${line.lineNo}`);
  await dialog.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: /ZZ New Site/ }).click();
  const submit = dialog.getByRole("button", { name: "Ship and invoice" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("Move the orders to this address");
  await dialog.getByRole("checkbox", { name: /Move the order to this address/ }).check();
  await submit.click();
  await expect(dialog).toBeHidden();

  const order = await rpc<{ deliveryAddressId: number | null }>(page.request, "getSalesOrder", {
    orderNo,
  });
  expect(order.deliveryAddressId).toBe(site.id);
});

test("reschedules delivery requirements and notes an order from the list", async ({ page }) => {
  const { code, orderNo, line } = await readyLine(page, 0);
  expect(line.palletsRequired).toBe(4);
  const later = businessDaysFromToday(20);

  await page.goto(
    `/despatch/requirements?customer=${code}&from=${businessDaysFromToday(5)}&to=${businessDaysFromToday(15)}&value=true`,
  );
  await expect(
    page.getByRole("heading", { name: "Delivery requirements", level: 1 }),
  ).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  // 1,000 at 250 a pallet, worth $1,500.00.
  await expect(row).toContainText("1,000");
  const pallets = (await page.getByRole("columnheader").allTextContents()).indexOf("Pallets");
  await expect(row.getByRole("cell").nth(pallets)).toHaveText("4");
  await expect(row).toContainText("$1,500.00");

  // A due-from date after it leaves it out.
  await page.goto(`/despatch/requirements?customer=${code}&from=${businessDaysFromToday(11)}`);
  await expect(page.getByText("No open order lines are due in these dates.")).toBeVisible();

  // Note the order, then see its flag.
  await page.goto(`/despatch/requirements?customer=${code}`);
  await page.getByRole("button", { name: `Notes on order ${orderNo}` }).click();
  const notes = page.getByRole("dialog", { name: `Notes on order ${orderNo}` });
  await expect(notes).toContainText("No notes yet.");
  await notes.getByLabel("Add a note").fill("ZZ customer asks for a morning drop");
  await notes.getByRole("button", { name: "Add note" }).click();
  await expect(notes).toBeHidden();
  await expect(page.getByRole("button", { name: `Notes on order ${orderNo}` })).toContainText("1");

  // Reschedule the selected line.
  await page.getByRole("checkbox", { name: `Select ${line.orderNo}/${line.lineNo}` }).check();
  await page.getByLabel("New due date").fill(later);
  // Later than promised: it asks why.
  await page.getByRole("combobox", { name: "Why it moves" }).click();
  await page.getByRole("option", { name: "Board late" }).click();
  await page.getByRole("button", { name: "Reschedule" }).click();
  await expect(page.getByText("1 line rescheduled")).toBeVisible();
  const [moved] = await rpc<ReadonlyArray<{ dueOn: string }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: code, includeWithoutStock: true },
  );
  expect(moved?.dueOn).toBe(later);
});

test("lists shipping history line by line, late ones flagged, by value or weight", async ({
  page,
}) => {
  const { code, line } = await readyLine(page, 1000);
  // Due in 10 days: one part shipped after the line's due date, one before it.
  await rpc(page.request, "createDespatch", {
    customerCode: code,
    despatchDate: businessDaysFromToday(12),
    netWeight: 400,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const { despatchNo } = await rpc<{ despatchNo: number }>(page.request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
  });

  // The address it had before it joined BOLs still opens it, filters and all.
  await page.goto(`/despatch/history?customer=${code}`);
  await expect(page).toHaveURL(/\/despatches\?.*view=lines/);
  await expect(page.getByRole("heading", { name: "BOLs", level: 1 })).toBeVisible();
  const rows = page.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  // Shipped is not arrived: early only once somebody says the customer has it.
  const summary = page.getByTestId("timing-summary");
  await expect(summary).toContainText("0 early, 0 on time, 1 late, 1 not delivered");
  // Nothing is due yet, so there is no share to give.
  const share = page.getByTestId("on-time-share");
  await expect(share).toBeHidden();
  await rpc(page.request, "setProofOnFile", { despatchNos: [despatchNo], onFile: true });
  await page.reload();
  await expect(summary).toContainText("1 early, 0 on time, 1 late", { timeout: 30_000 });
  await expect(share).toContainText("100% · 1 of 1 on or before due");
  const late = rows.filter({ hasText: "Late" });
  await expect(late).toContainText("400");
  await expect(late).toContainText("2 days");
  await expect(late).toContainText("On no trip yet");
  await expect(late).toContainText("$600.00");

  await page.getByRole("checkbox", { name: "Late only" }).check();
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/late=true/);

  await page.getByRole("combobox", { name: "Show" }).click();
  await page.getByRole("option", { name: "Weight" }).click();
  await expect(page.getByRole("columnheader", { name: "Weight (lb)" })).toBeVisible();
  await expect(rows.first()).toContainText("400");

  await page.getByRole("checkbox", { name: "Bought-in only" }).check();
  await expect(page.getByText("No shipped lines match.")).toBeVisible();

  // By BOL keeps the customer: both BOLs, a row each.
  await page.getByRole("radio", { name: "By BOL" }).click();
  await expect(page.getByRole("columnheader", { name: "Proof of delivery" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: code })).toHaveCount(2);
});
