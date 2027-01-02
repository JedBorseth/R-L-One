import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { holdCalls } from "./lost-answer.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { addStock, orderItem } from "./records.ts";
import { choose, openDialog, press, says } from "./screen.ts";
import {
  createShipment,
  newSite,
  readyToShip,
  restChoice,
  restFollows,
  shipLine,
  toShipOf,
} from "./shipping-helpers.ts";

test.describe.configure({ timeout: 180_000 });

/**
 * The Create BOL form when things go wrong: someone else ships a ticked line, the network is
 * slow, a box is half filled, the screen is a phone. And small faults on the screens around it.
 * Every record is a made-up ZZ one.
 */

/** Another order of the same item for the same customer, all of it in stock. */
async function secondLine(rpc: Rpc, job: { code: string; specNo: string }, quantity: number) {
  const po2 = { price: 1.5, customerPo: `PO2-${job.code}`, dueIn: 12 };
  const { woNo, order, line } = await orderItem(rpc, job.specNo, quantity, po2);
  await rpc.bookToStock({ woNo, quantity });
  return { lineId: line.id, ref: `${order.orderNo}/${line.lineNo}` };
}

test("keeps each line's quantity when someone else ships another ticked line", async ({
  page,
  rpc,
}) => {
  const a = await readyToShip(rpc);
  const b = await secondLine(rpc, a, 500);
  const dialog = await createShipment(page, a.code, a.ref, b.ref);
  await toShipOf(dialog, a.ref).fill("120");
  const quantity = toShipOf(dialog, b.ref);
  await expect(quantity).toHaveValue("500");

  await shipLine(rpc, a.code, a.lineId, 1000);
  // Without a live connection the lists are read again every 10 seconds.
  await expect(dialog.getByText(`Line ${a.ref} is no longer ready to ship`)).toBeVisible({
    timeout: 25_000,
  });
  await expect(quantity).toHaveValue("500");

  // The last line goes too: the dialog says so instead of emptying.
  await shipLine(rpc, a.code, b.lineId, 500);
  await expect(dialog.getByText("Nothing here is left to ship.")).toBeVisible({ timeout: 25_000 });
  // The × is also named Close.
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(dialog).toBeHidden();
});

test("says what is wrong in view, and stays open until the shipment is saved", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc, 400);
  const dialog = await createShipment(page, code, ref);
  const shipIt = dialog.getByRole("button", { name: "Ship and invoice" });
  const draft = dialog.getByRole("button", { name: "Save as draft" });
  await restFollows(dialog, ref);

  // Half a row of the pallet breakdown is refused, not dropped, and the reason is in view.
  await press(dialog, "Pallet breakdown");
  await dialog.getByRole("spinbutton", { name: "Pallets in group 1" }).fill("2");
  await shipIt.click();
  await expect(dialog.getByRole("alert")).toContainText("enter the quantity on each pallet");
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await press(dialog, "Remove pallet group 1");

  // Half a pallet is named, not "Something went wrong".
  const pallets = dialog.getByRole("spinbutton", { name: `Pallets for line ${ref}` });
  await pallets.fill("1.5");
  await draft.click();
  await expect(dialog.getByRole("alert")).toContainText("Pallets must be a whole number");
  await pallets.fill("2");

  // What was typed is not thrown away by Escape.
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
  await press(discard, "Keep editing");
  await expect(pallets).toHaveValue("2");

  // While it saves, nothing closes the dialog or starts a second shipment.
  const held = await holdCalls(page, "createDespatch");
  await shipIt.click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(draft).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(discard).toBeHidden();
  held.release();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
});

test("fits a phone, and so do the filters of the lists around it", async ({ page, rpc }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { code, ref } = await readyToShip(rpc, 400);
  const dialog = await createShipment(page, code, ref);
  const edge = (await dialog.boundingBox())!;
  for (const name of [`Quantity to ship for line ${ref}`, `Pallets for line ${ref}`]) {
    const box = (await dialog.getByRole("spinbutton", { name }).boundingBox())!;
    expect(box.width).toBeGreaterThan(40);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width);
  }
  const rest = (await restChoice(dialog, ref).boundingBox())!;
  expect(rest.x + rest.width).toBeLessThanOrEqual(edge.x + edge.width);

  // The frozen filters have room under them, so they don't cover the column headings.
  await page.goto("/trips/list");
  const head = page.locator("[data-list-head]").first();
  await expect(head).toBeVisible();
  const gap = () =>
    head.evaluate((el) => {
      const next = el.nextElementSibling;
      return next ? next.getBoundingClientRect().top - el.getBoundingClientRect().bottom : null;
    });
  await expect.poll(gap).toBeGreaterThanOrEqual(8);

  // Orders due: the buttons of one filter stay off the next.
  await page.goto("/reports/orders-due");
  const choice = page.locator('[data-slot="toggle-group"]').first();
  await expect(choice).toBeVisible();
  const spill = await choice.evaluate((el) => {
    const slot = el.closest("[data-filter-row] > *")!;
    return el.getBoundingClientRect().right - slot.getBoundingClientRect().right;
  });
  expect(spill).toBeLessThanOrEqual(1);
});

test("a Ship box keeps its number under the mouse wheel, and takes whole boxes only", async ({
  page,
  rpc,
}) => {
  const { code, ref } = await readyToShip(rpc, 100);
  const dialog = await createShipment(page, code, ref);
  const box = toShipOf(dialog, ref);
  await box.fill("20");
  await box.hover();
  await page.mouse.wheel(0, 200);
  await page.mouse.wheel(0, 200);
  await expect(box).toHaveValue("20");

  await box.fill("2.5");
  await box.press("Tab");
  await expect(page.getByRole("alert").filter({ hasText: "Enter a whole number" })).toBeVisible();
  await expect(box).toHaveValue("2.5");
});

test("a balance list quantity can be typed over", async ({ page, rpc }) => {
  const { code, ref } = await readyToShip(rpc, 100);
  await page.goto(`/despatch/balance-list?customer=${code}&dueBy=${businessDaysFromToday(30)}`);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  const box = page.getByRole("spinbutton", { name: `Ship quantity for line ${ref}` });
  // It starts at what is in stock, not at all 1,000 owed.
  await expect(box).toHaveValue("100");
  await box.press("ControlOrMeta+a");
  await box.press("Backspace");
  await expect(box).toHaveValue("");
  await box.pressSequentially("250");
  await expect(box).toHaveValue("250");
});

test("a BOL shows the whole address and its quantity, and refuses an impossible return", async ({
  page,
  rpc,
}) => {
  const { code, lineId } = await readyToShip(rpc, 400);
  const site = await newSite(rpc, code, { region: "WA", postcode: "98230", country: "US" });
  const toSite = { deliveryAddressId: site.id, moveOrdersToAddress: true };
  const { despatchNo } = await shipLine(rpc, code, lineId, 10, toSite);

  await page.goto(`/despatches/${despatchNo}/print`);
  expect(between((await downloadPdf(page)).text, `PO-${code}`, "Total")).toContain("10");

  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByText("Othertown WA 98230")).toBeVisible();

  const dialog = await openDialog(page, "Record return", `Record a return on BOL ${despatchNo}`);
  await dialog.getByRole("spinbutton").first().fill("5");
  await choose(dialog, "Reason", "Damaged");
  const record = dialog.getByRole("button", { name: "Record return" });
  await dialog.getByLabel("Returned on").fill("2020-01-02");
  await record.click();
  await expect(dialog.getByRole("alert")).toContainText("on or after the ship date");
  await dialog.getByLabel("Returned on").fill("2099-01-02");
  await record.click();
  await expect(dialog.getByRole("alert")).toContainText("in the future");
});

test("gives stock two orders want to the one due first, and never ships more than there is", async ({
  page,
  rpc,
}) => {
  const job = await newJob(rpc);
  const po2 = { price: 1.5, customerPo: `PO2-${job.code}`, dueIn: 12 };
  const second = await orderItem(rpc, job.specNo, 1000, po2);
  // Free stock, for neither order's job: enough for part of one.
  await addStock(rpc, second.line.partId, 700);
  const a = job.ref;
  const b = `${second.order.orderNo}/1`;

  await page.goto(`/orders/${job.orderNo}`);
  await expect(page.getByRole("status", { name: "Next step" })).toContainText("700 ready to ship");

  // The order due later can still go first, when whoever ships says so.
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(job.code);
  const waiting = page
    .getByRole("row")
    .filter({ has: page.getByRole("checkbox", { name: `Select line ${b}` }) });
  await expect(waiting).toContainText("of 700 in stock");

  const dialog = await createShipment(page, job.code, a, b);
  const ofA = toShipOf(dialog, a);
  const ofB = toShipOf(dialog, b);
  await expect(ofA).toHaveValue("700");
  await expect(ofB).toHaveValue("");
  await says(dialog.getByTestId("despatch-blocked-reason"), `is left in stock for line ${b}`);

  const shipIt = dialog.getByRole("button", { name: "Ship and invoice" });
  await ofB.fill("300");
  await shipIt.click();
  await expect(dialog.getByRole("alert")).toContainText("but only 700 are in stock");
  await ofA.fill("400");
  await restFollows(dialog, a);
  await restFollows(dialog, b);
  await shipIt.click();
  await expect(page.getByRole("dialog", { name: /^BOL \d+$/ })).toBeVisible();
});

test("Drafts in a draft note's breadcrumb goes to the draft notes", async ({ page }) => {
  await page.goto("/despatches/drafts");
  await expect(page).toHaveURL(/\/despatch\?tab=/);
  await expect(page.getByRole("tab", { name: /Draft notes/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
