import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, openPage, photo, press, rowWith, says } from "./screen.ts";
import {
  createShipment,
  linesToShip,
  newSite,
  readyToShip,
  restChoice,
  restFollows,
  shipLine,
  toShipOf,
} from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Despatch as OrderlineBOX does it: pallets and a back-dated despatch on the BOL (PCKt004,
 * PCKt009), the delivery requirements' reschedule and notes (SOPe017) and the despatch
 * history line by line (SOPe018). Every record is a made-up ZZ one.
 */

test("records pallets, a pallet breakdown, a keyed BOL number and a confirmed back date", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc);
  const dialog = await createShipment(page, code, ref);
  const despatchNo = 100000 + Math.floor(Math.random() * 390000);
  const yesterday = businessDaysFromToday(-1);

  await toShipOf(dialog, ref).fill("620");
  await dialog.getByRole("spinbutton", { name: `Pallets for line ${ref}` }).fill("3");
  await dialog.getByLabel("BOL number").fill(String(despatchNo));
  await dialog.getByLabel("Pallets", { exact: true }).fill("3");
  await press(dialog, "Pallet breakdown");
  await fillIn(dialog, { "Pallets in group 1": "2", "Quantity per pallet in group 1": "250" });
  await press(dialog, "Pallet breakdown");
  await fillIn(dialog, { "Pallets in group 2": "1", "Quantity per pallet in group 2": "120" });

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

  const despatch = await rpc.getDespatch({ despatchNo });
  expect(despatch).toMatchObject({ despatchNo, despatchDate: yesterday, palletCount: 3 });
  expect(despatch.lines[0]?.palletCount).toBe(3);

  // The BOL shows them.
  const sheet = page.getByRole("dialog", { name: `BOL ${despatchNo}` });
  await says(sheet, "3 pallets", "2 × 250, 1 × 120");

  // The signed BOL goes on it there, without opening its page.
  const proof = sheet.getByRole("region", { name: "Proof of delivery" });
  await expect(proof).toContainText("No signed proof of delivery yet");
  await sheet.getByLabel("Proof of delivery file").setInputFiles(photo("zz-signed-bol.png"));
  await expect(proof).toContainText("zz-signed-bol.png");
  await expect(sheet.getByText("No proof of delivery", { exact: true })).toHaveCount(0);
});

test("closes a line short and adds the customer's PO the order came without", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, woNo, ref } = await readyToShip(rpc, 950);
  await rpc.updateSalesOrder({ orderNo, customerPo: "" });
  const dialog = await createShipment(page, code, ref);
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
  await expect(dialog).toBeHidden();

  const order = await rpc.getSalesOrder({ orderNo });
  // Closed at what shipped, with the quantity ordered kept.
  expect(order.lines[0]).toMatchObject({ status: "complete", customerPo: po, quantity: 1000 });
  expect(order.status).toBe("complete");
});

test("ships to another delivery address and moves the order there", async ({ page, rpc }) => {
  const { code, orderNo, ref } = await readyToShip(rpc, 300);
  const site = await newSite(rpc, code, { name: "ZZ New Site" });
  const dialog = await createShipment(page, code, ref);
  await dialog.getByRole("spinbutton", { name: /Quantity to ship/ }).fill("100");
  await restFollows(dialog, ref);
  await choose(dialog, "Deliver to", /ZZ New Site/);
  const submit = dialog.getByRole("button", { name: "Ship and invoice" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("Move the orders to this address");
  await dialog.getByRole("checkbox", { name: /Move the order to this address/ }).check();
  await submit.click();
  await expect(dialog).toBeHidden();

  expect((await rpc.getSalesOrder({ orderNo })).deliveryAddressId).toBe(site.id);
});

test("reschedules delivery requirements and notes an order from the list", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, ref, line } = await readyToShip(rpc, 0);
  expect(line.palletsRequired).toBe(4);
  const later = businessDaysFromToday(20);

  const dates = `from=${businessDaysFromToday(5)}&to=${businessDaysFromToday(15)}`;
  const requirements = `/despatch/requirements?customer=${code}`;
  await openPage(page, `${requirements}&${dates}&value=true`, "Delivery requirements");
  const row = rowWith(page, `PO-${code}`);
  await expect(row).toBeVisible();
  // 1,000 at 250 a pallet, worth $1,500.00.
  await expect(row).toContainText("1,000");
  const pallets = (await page.getByRole("columnheader").allTextContents()).indexOf("Pallets");
  await expect(row.getByRole("cell").nth(pallets)).toHaveText("4");
  await expect(row).toContainText("$1,500.00");

  // A due-from date after it leaves it out.
  await page.goto(`${requirements}&from=${businessDaysFromToday(11)}`);
  await expect(page.getByText("No open order lines are due in these dates.")).toBeVisible();

  // Note the order, then see its flag.
  await page.goto(requirements);
  const notes = await openDialog(page, `Notes on order ${orderNo}`, `Notes on order ${orderNo}`);
  await expect(notes).toContainText("No notes yet.");
  await notes.getByLabel("Add a note").fill("ZZ customer asks for a morning drop");
  await closeWith(notes, "Add note");
  await expect(page.getByRole("button", { name: `Notes on order ${orderNo}` })).toContainText("1");

  // Reschedule the selected line.
  await page.getByRole("checkbox", { name: `Select ${ref}` }).check();
  await page.getByLabel("New due date").fill(later);
  // Later than promised: it asks why.
  await choose(page, "Why it moves", "Board late");
  await press(page, "Reschedule");
  await expect(page.getByText("1 line rescheduled")).toBeVisible();
  const [moved] = await linesToShip(rpc, code);
  expect(moved?.dueOn).toBe(later);
});

test("lists shipping history line by line, late ones flagged, by value or weight", async ({
  page,
  rpc,
}) => {
  const { code, lineId } = await readyToShip(rpc);
  // Due in 10 days: one part shipped after the line's due date, one before it.
  const shippedLate = { despatchDate: businessDaysFromToday(12), netWeight: 400 };
  await shipLine(rpc, code, lineId, 400, shippedLate);
  const { despatchNo } = await shipLine(rpc, code, lineId, 100);

  // The address it had before it joined BOLs still opens it, filters and all.
  await page.goto(`/despatch/history?customer=${code}`);
  await expect(page).toHaveURL(/\/despatches\?.*view=lines/);
  await expect(page.getByRole("heading", { name: "BOLs", level: 1 })).toBeVisible();
  const rows = rowWith(page, `PO-${code}`);
  await expect(rows).toHaveCount(2);
  // Shipped is not arrived: early only once somebody says the customer has it.
  const summary = page.getByTestId("timing-summary");
  await expect(summary).toContainText("0 early, 0 on time, 1 late, 1 not delivered");
  // Nothing is due yet, so there is no share to give.
  const share = page.getByTestId("on-time-share");
  await expect(share).toBeHidden();
  await rpc.setProofOnFile({ despatchNos: [despatchNo], onFile: true });
  await page.reload();
  await expect(summary).toContainText("1 early, 0 on time, 1 late");
  await expect(share).toContainText("100% · 1 of 1 on or before due");
  const late = rows.filter({ hasText: "Late" });
  await says(late, "400", "2 days", "On no trip yet", "$600.00");

  await page.getByRole("checkbox", { name: "Late only" }).check();
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/late=true/);

  await choose(page, "Show", "Weight");
  await expect(page.getByRole("columnheader", { name: "Weight (lb)" })).toBeVisible();
  await expect(rows.first()).toContainText("400");

  await page.getByRole("checkbox", { name: "Bought-in only" }).check();
  await expect(page.getByText("No shipped lines match.")).toBeVisible();

  // By BOL keeps the customer: both BOLs, a row each.
  await page.getByRole("radio", { name: "By BOL" }).click();
  await expect(page.getByRole("columnheader", { name: "Proof of delivery" })).toBeVisible();
  await expect(rowWith(page, code)).toHaveCount(2);
});
