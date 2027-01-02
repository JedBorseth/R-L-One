import type { Locator, Page } from "@playwright/test";
import { businessToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { firstStep, jobOf, jobToBook, operatorFor } from "./jobs.ts";
import { holdCalls, RPC } from "./lost-answer.ts";
import { boughtPart, newBay, stockIn, sundryPo } from "./office-helpers.ts";
import { newJob } from "./print-helpers.ts";
import { closeWith, stockSheet } from "./records.ts";
import { handOver, scan, typeByHand } from "./scanner.ts";
import { openDialog, press, signOn } from "./screen.ts";
import { delivery, testDate } from "./transport-helpers.ts";

/**
 * The screens used with a scanner or a finger (docs/ui.md, "Screens for a finger or a scanner"). A
 * scanner types a code and Enter in a few hundredths of a second and doesn't wait for a save: nothing
 * it sends may be dropped, run into the next code, or land in a box it was not meant for.
 */
test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

/** A ZZ location, and a pallet of each of these quantities of one part there. */
async function palletsAt(rpc: Rpc, quantities: ReadonlyArray<number>) {
  const from = await newBay(rpc);
  const part = await boughtPart(rpc);
  const ids: Array<number> = [];
  for (const quantityDelta of quantities) {
    ids.push((await stockIn(rpc, from, part.id, quantityDelta)).id);
  }
  const whereabouts = async () =>
    new Map((await rpc.listPallets({ partId: part.id })).map((p) => [p.id, p.locationCode]));
  return { from, to: await newBay(rpc), ids, whereabouts, partId: part.id };
}

/** The buttons a message on the page covers any part of. */
const coveredButtons = (page: Page) =>
  page.evaluate(() => {
    const messages = [...document.querySelectorAll("[data-sonner-toast]")].map((m) =>
      m.getBoundingClientRect(),
    );
    return [...document.querySelectorAll("button, a[href]")]
      .filter((b) => b.closest("[data-sonner-toast]") === null)
      .filter((b) => {
        const at = b.getBoundingClientRect();
        // What is under a window, or scrolled away, is not there to be pressed.
        const top = document
          .elementsFromPoint(at.x + at.width / 2, at.y + at.height / 2)
          .find((e) => e.closest("[data-sonner-toast]") === null);
        return (
          at.width > 0 &&
          (b.contains(top ?? null) || top?.contains(b)) &&
          messages.some(
            (m) => m.left < at.right && m.right > at.left && m.top < at.bottom && m.bottom > at.top,
          )
        );
      })
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
  });

/** What Move a pallet says it has moved. */
const isAt = (dialog: Locator) => dialog.getByRole("status").filter({ hasText: "is at" });

test("a number tapped is typed over, and far too many sheets are asked about once", async ({
  page,
  rpc,
}) => {
  const own = await stockSheet(rpc, { quantity: 2000 });
  const other = await stockSheet(rpc, { quantity: 2000 });
  // Sixteen boxes two up: 8 sheets, 9 with the extra 5%.
  const { woNo, machineCode } = await newJob(
    rpc,
    { stockBoardPartId: own.partId, numberOutDeckle: 2 },
    { quantity: 16 },
  );
  const issued = async () =>
    (await rpc.getWorksOrder({ woNo })).materialIssues
      .map((i) => i.quantity)
      .toSorted((a, b) => a - b);
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
  await scan(page, woNo);

  // What says that there is no board has the button to issue it, and it is there once.
  const stock = await holdCalls(page, "listPallets");
  const stuck = page.getByTestId("cant-start");
  await expect(stuck).toContainText("has not been issued");
  await expect(page.getByRole("button", { name: "Issue board" })).toHaveCount(1);
  await stuck.getByRole("button", { name: "Issue board" }).tap();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  await expect(sheets).toHaveValue("9");

  // Tapped before the stock is in, and typed once it is.
  await sheets.tap();
  stock.release();
  await expect(issue.getByText("2,000 available").first()).toBeVisible();
  await page.keyboard.type("12");
  await expect(sheets).toHaveValue("12");
  // A second tap is to put the cursor somewhere.
  await sheets.tap();
  await page.keyboard.type("5");
  await expect(sheets).toHaveValue("125");
  // Typed before the tap is done with, the 1 is not marked for the 2 to replace.
  await issue.getByLabel("Notes").tap();
  await sheets.evaluate((box: HTMLInputElement) => {
    box.focus();
    box.click();
    document.execCommand("insertText", false, "1");
  });
  await page.keyboard.type("2");
  await expect(sheets).toHaveValue("12");
  await issue.getByLabel("Notes").tap();
  await sheets.tap();
  await page.keyboard.type("912");
  await expect(sheets).toHaveValue("912");

  // The question, which a stray Enter doesn't answer. Going back leaves the window as it was.
  const question = page.getByRole("alertdialog", { name: "Is that right?" });
  const goBack = question.getByRole("button", { name: "Go back and change it" });
  const issueAll = () => issue.getByRole("button", { name: "Issue", exact: true }).tap();
  await issueAll();
  await expect(question).toContainText(`Job ${woNo} needs 9 sheets. This makes 912 issued.`);
  await page.keyboard.press("Enter");
  await scan(page, woNo);
  await expect(question).toBeVisible();
  await goBack.tap();
  await expect(question).toBeHidden();
  await expect(sheets).toHaveValue("912");
  expect(await issued()).toEqual([]);

  // Asked about the second board: the first has gone to the job, and isn't sent again.
  await sheets.tap();
  await page.keyboard.type("12");
  await issue.getByRole("button", { name: "Add board" }).tap();
  // Letters are a scanner's here: on a list that is searched they open nothing.
  const second = issue.getByRole("combobox", { name: "Board 2" });
  await second.focus();
  await page.keyboard.type("zz", { delay: 120 });
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await second.tap();
  await page.getByRole("option", { name: new RegExp(other.grade) }).tap();
  await issue.getByRole("spinbutton", { name: "Sheets 2" }).tap();
  await page.keyboard.type("900");
  await issueAll();
  await expect(question).toContainText("This makes 912 issued.");
  await goBack.tap();
  await expect(issue.getByText("Issued", { exact: true })).toHaveCount(1);
  await expect(issue.getByRole("spinbutton", { name: "Sheets 2" })).toHaveValue("900");
  expect(await issued()).toEqual([12]);
  await issueAll();
  await question.getByRole("button", { name: "Yes, save it" }).tap();
  // The window is out of reach under the question too: what says it is done is its message.
  await expect(page.getByText(`Issued 912 to job ${woNo}`)).toBeVisible();
  await expect(issue).toBeHidden();
  expect(await issued()).toEqual([12, 900]);
});

test("a job sheet scanned over Issue board changes nothing, before or while it saves", async ({
  page,
  rpc,
}) => {
  const board = await stockSheet(rpc, { quantity: 2000 });
  const { woNo, machineCode } = await newJob(rpc, { stockBoardPartId: board.partId });

  // Scanned before the machine has loaded, the job opens once it has.
  const loading = await holdCalls(page, "floorMachine");
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();
  await scan(page, woNo);
  loading.release();
  await expect(page.getByRole("article", { name: `Job ${woNo}` })).toBeVisible();
  const issue = await openDialog(page, "Issue board", "Issue material");
  const sheets = issue.getByRole("spinbutton", { name: "Sheets 1" });
  await expect(sheets).toHaveValue("1050");

  // No box has the cursor: a tablet's keyboard stays down, and a scan has nowhere to be typed.
  await expect(issue).toBeFocused();
  await scan(page, woNo);
  await scan(page, woNo);
  const percent = issue.getByLabel("Extra percent");
  await expect(percent).toHaveValue("5");
  // Nor is it typed in the box that was tapped last.
  await percent.click();
  await scan(page, woNo);
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(percent).toHaveValue("5");
  await expect(sheets).toHaveValue("1050");

  const held = await holdCalls(page, "issueMaterial");
  await press(issue, "Issue", { exact: true });
  await expect.poll(held.calls).toBe(1);
  await scan(page, woNo);
  await scan(page, woNo);
  held.release();
  await expect(issue).toBeHidden();
  const { materialIssues } = await rpc.getWorksOrder({ woNo });
  expect(materialIssues.map((i) => i.quantity)).toEqual([1050]);
});

test("no key starts or books anything on the tablet, and a scan is never a count", async ({
  page,
  rpc,
}) => {
  const { woNo, machineCode, operationId, operatorCode } = await jobToBook(rpc);
  await rpc.startTimer({ machineCode, operationId, kind: "run", operatorCode });
  await page.goto(`/floor?machine=${machineCode}`);
  const clock = page.getByRole("region", { name: "Running timer" });
  await expect(clock.getByRole("heading")).toHaveText("Run");
  const dialog = page.getByRole("dialog");
  const said = page.getByText("That was a scan, not a count");

  // A window of buttons only: nothing in it has the focus, for a scan or a stray Enter to press.
  await press(page, "Downtime");
  await expect(dialog).toBeFocused();
  await page.keyboard.press("Enter");
  await scan(page, "GL1", woNo, "7");
  await page.keyboard.press("Space");
  await expect(dialog).toBeVisible();
  await closeWith(dialog, "Close");
  // Nor the button pressed last, which has the focus again.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(clock.getByRole("heading")).toHaveText("Run");

  await press(page, "Stop");
  const good = dialog.getByRole("textbox", { name: "Good" });
  await expect(good).toBeFocused();
  await scan(page, woNo);
  await expect(said).toBeVisible();
  await expect(good).toHaveValue("");
  expect(await coveredButtons(page)).toEqual([]);
  await good.fill("12");
  await dialog.getByRole("textbox", { name: "Scrap" }).click();
  await scan(page, `P${woNo}`, woNo);
  await expect(dialog.getByRole("textbox", { name: "Scrap" })).toHaveValue("");
  await expect(good).toHaveValue("12");
  await expect(dialog).toBeVisible();
  expect((await jobOf(rpc, woNo)).bookings).toEqual([]);
});

test("the tablet's keypad types as real keys do, over what is marked and at the cursor", async ({
  page,
  rpc,
}) => {
  const { woNo, machineCode, code } = await newJob(rpc, { palletQty: 10 }, { quantity: 16 });
  const { operatorCode } = await operatorFor(rpc, code);
  const operationId = (await firstStep(rpc, woNo)).id;
  await rpc.startTimer({ machineCode, operationId, kind: "run", operatorCode });
  await page.goto(`/floor?machine=${machineCode}`);
  await page.getByRole("button", { name: "Add count" }).tap({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Add a count" });
  const good = dialog.getByRole("textbox", { name: "Good" });
  const scrap = dialog.getByRole("textbox", { name: "Scrap" });
  const keypad = dialog.getByRole("group", { name: "Keypad" });
  const tap = async (...keys: ReadonlyArray<string>) => {
    for (const name of keys) await keypad.getByRole("button", { name, exact: true }).tap();
  };
  await expect(good).toBeFocused();
  await tap("3");
  await expect(good).toHaveValue("3");

  // Tapped, the 3 is marked: the first key replaces it and the next goes on from there.
  await good.tap();
  await tap("4", "0");
  await expect(good).toHaveValue("40");
  // The digit it was already, which changes nothing in the box.
  await scrap.tap();
  await tap("7");
  await good.tap();
  await scrap.tap();
  await tap("7", "5");
  await expect(scrap).toHaveValue("75");
  await good.tap();
  await scrap.tap();
  await tap("Delete last digit");
  await expect(scrap).toHaveValue("");
  await expect(good).toHaveValue("40");

  // A second tap puts the cursor somewhere: here it is moved between the 4 and the 0.
  await good.tap();
  await good.tap();
  await good.evaluate((box: HTMLInputElement) => box.setSelectionRange(1, 1));
  await tap("2", "3");
  await expect(good).toHaveValue("4230");
  await tap("Delete last digit");
  await expect(good).toHaveValue("420");

  // What a button fills in is there to be replaced, by either kind of key. Pallets still add up.
  await dialog.getByRole("button", { name: "All 16 left" }).tap();
  await expect(good).toHaveValue("16");
  await tap("1", "4");
  await expect(good).toHaveValue("14");
  await dialog.getByRole("button", { name: "All 16 left" }).tap();
  await page.keyboard.type("5", { delay: 120 });
  await expect(good).toHaveValue("5");
  await tap("Clear");
  const pallet = dialog.getByRole("button", { name: "Pallet of 10" });
  await pallet.tap();
  await pallet.tap();
  await expect(good).toHaveValue("20");
  await tap("1", "2");
  await expect(good).toHaveValue("12");

  // A scan is still no count, and the box keeps its mark, or its cursor where it was.
  await scrap.tap();
  await good.tap();
  await scan(page, woNo);
  await expect(page.getByText("That was a scan, not a count")).toBeVisible();
  await expect(good).toHaveValue("12");
  await tap("4", "0");
  await expect(good).toHaveValue("40");
  await good.evaluate((box: HTMLInputElement) => box.setSelectionRange(1, 1));
  await scan(page, woNo);
  await expect(good).toHaveValue("40");
  await tap("2");
  await expect(good).toHaveValue("420");
  // What was typed is booked.
  await tap("Clear", "1", "2");
  await dialog.getByRole("button", { name: "Book and keep running" }).tap();
  await expect(dialog).toBeHidden();
  expect((await jobOf(rpc, woNo)).bookings).toMatchObject([{ goodQty: 12, scrapQty: 0 }]);
});

test("five pallets are moved by ten scans, whatever still loads or saves", async ({
  page,
  rpc,
}) => {
  const { from, to, ids, whereabouts } = await palletsAt(rpc, [11, 12, 13, 14, 15]);
  const other = await palletsAt(rpc, []);
  // Tag, label, tag, label, with nothing touched in between.
  const places = ids.map((_, i) => (i % 2 === 0 ? to : other.to));
  const codes = ids.flatMap((id, i) => [id, places[i]!]);
  const locations = await holdCalls(page, "listReferenceCodes", '"kind":"location"');
  const moves = await holdCalls(page, "movePallets");
  await page.goto("/forklift");
  const dialog = await openDialog(page, "Move a pallet", undefined, { timeout: 30_000 });
  await expect(dialog.getByLabel("Pallet number")).toBeFocused();
  await scan(page, ...codes.slice(0, 4));
  await expect(dialog).toContainText("Waiting for the locations to load");
  locations.release();
  await expect.poll(moves.calls).toBe(1);
  await scan(page, ...codes.slice(4));
  await expect(dialog.getByRole("status").filter({ hasText: "Saving" })).toContainText(
    `#${ids[4]} to ${places[4]}`,
  );
  expect(await whereabouts()).toEqual(new Map(ids.map((id) => [id, from])));
  moves.release();
  await expect(dialog.getByRole("status")).toContainText(`#${ids[4]} is at ${places[4]}`);
  // Each of them once.
  expect(moves.calls()).toBe(5);
  expect(await whereabouts()).toEqual(new Map(ids.map((id, i) => [id, places[i]!])));
});

test("a load tag scanned on the Forklift screen opens Move a pallet on it", async ({
  page,
  rpc,
}) => {
  const { from, to, ids, whereabouts } = await palletsAt(rpc, [11, 12]);
  const [first, second] = ids as [number, number];
  await page.goto("/forklift");
  await expect(page.getByRole("button", { name: "Move a pallet" })).toBeVisible();
  const dialog = page.getByRole("dialog");
  // The tag and its label one right after the other, with no window open yet.
  await scan(page, `P${first}`, to);
  await expect(isAt(dialog)).toContainText(`#${first} is at ${to}`);
  await closeWith(dialog, "Close");
  // A tag printed before the barcode said P.
  await scan(page, second);
  await expect(page.getByRole("dialog", { name: `Move pallet #${second}` })).toContainText(
    `Now at ${from}`,
  );
  await scan(page, to);
  await expect(isAt(dialog)).toContainText(`#${second} is at ${to}`);
  expect(await whereabouts()).toEqual(new Map(ids.map((id) => [id, to])));
  await closeWith(dialog, "Close");
  // A label by itself moves nothing.
  await scan(page, to);
  await expect(page.getByText(`${to} was scanned, and not used`)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("a tag and a location's label are told apart in either box", async ({ page, rpc }) => {
  const { from, to, ids, whereabouts } = await palletsAt(rpc, [11, 12, 13]);
  const [first, second, third] = ids as [number, number, number];
  const locations = await holdCalls(page, "listReferenceCodes", '"kind":"location"');
  await page.goto("/forklift");
  const dialog = await openDialog(page, "Move a pallet", undefined, { timeout: 30_000 });
  const number = dialog.getByLabel("Pallet number");
  const where = dialog.getByLabel("Where to");
  const moving = (id: number) => page.getByRole("dialog", { name: `Move pallet #${id}` });

  await number.fill(String(first));
  await number.press("Enter");
  await expect(moving(first)).toContainText(`Now at ${from}`);
  await expect(dialog).toContainText("Loading the locations");
  await expect(dialog.getByText("No location matches.")).toHaveCount(0);
  locations.release();
  await expect(dialog.getByRole("button", { name: to })).toBeVisible();

  // The next tag, scanned where the location goes: the one before stays, and is one press away.
  await where.click();
  await scan(page, second);
  await expect(moving(second)).toContainText(`Now at ${from}`);
  await expect(number).toHaveValue(String(second));
  // A location's label, scanned where the pallet goes.
  await number.click();
  await scan(page, to);
  await expect(isAt(dialog)).toContainText(`#${second} is at ${to}`);
  await press(dialog, `#${first}`, { exact: true });
  await expect(moving(first)).toContainText(`Now at ${from}`);
  await press(dialog, `Put at ${to} again`);
  await expect(isAt(dialog)).toContainText(`#${first} is at ${to}`);

  // What is no pallet and no location is said, and the next ones still go.
  await scan(page, "ZZ-NOT-ONE");
  await expect(dialog.getByRole("alert")).toContainText("neither a pallet nor a location");
  await scan(page, 999_999_999, to, third, to);
  await expect(dialog.getByRole("alert")).toContainText("No pallet #999999999 in stock");
  await expect(isAt(dialog)).toContainText(`#${third} is at ${to}`);
  expect(await whereabouts()).toEqual(new Map(ids.map((id) => [id, to])));
});

test("a transfer takes the load tag and the location's label with the cursor in Quantity", async ({
  page,
  rpc,
}) => {
  const { to, ids, partId } = await palletsAt(rpc, [11, 12]);
  await page.goto(`/stock/${partId}`);
  const form = await openDialog(page, "Transfer", "Transfer stock", { timeout: 30_000 });
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText("Choose");
  const quantity = form.getByLabel("Quantity");
  await quantity.fill("3");
  await expect(form.getByRole("combobox", { name: "To location" })).toBeVisible();
  await scan(page, `P${ids[1]}`);
  await expect(page.getByText(`From pallet #${ids[1]}`)).toBeVisible();
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText(`#${ids[1]}`);
  // A tag from before the P. Three digits of it, or a new database's #29 would be a count.
  await scan(page, String(ids[0]).padStart(3, "0"), to);
  await expect(page.getByText(`Going to ${to}`)).toBeVisible();
  await expect(form.getByRole("combobox", { name: "From pallet" })).toContainText(`#${ids[0]}`);
  await expect(form.getByRole("combobox", { name: "To location" })).toContainText(to);
  await expect(quantity).toHaveValue("3");
});

test("a location's label scanned while receiving is where the goods go, and no quantity", async ({
  page,
  rpc,
}) => {
  const { to, partId } = await palletsAt(rpc, []);
  const { poNo } = await sundryPo(rpc, "ZZ Mill", { partId, quantity: 40, price: 1 });
  await page.goto(`/purchasing/${poNo}`);
  const receive = await openDialog(page, "Receive goods", "Receive goods", { timeout: 30_000 });
  const quantity = receive.getByLabel("Quantity received for line 1");
  await expect(receive.getByRole("combobox", { name: "Put in" })).toBeVisible();
  await quantity.fill("25");
  await scan(page, to);
  await expect(page.getByText(`Going to ${to}`)).toBeVisible();
  await expect(receive.getByRole("combobox", { name: "Put in" })).toContainText(to);
  await expect(quantity).toHaveValue("25");
  await expect(receive).toBeVisible();
});

test("the batch takes jobs scanned at once, Enter and Ctrl+Enter, and no typing while it saves", async ({
  page,
  rpc,
}) => {
  const [one, two, three] = [await newJob(rpc), await newJob(rpc), await newJob(rpc)] as const;
  const { operator } = await operatorFor(rpc, one.code);
  await page.goto("/bookings/batch");
  // The list of operators comes with the page's own code: once it opens, the page can be used.
  await expect(async () => {
    await page.getByRole("combobox", { name: "Operator", exact: true }).click();
    await page.getByRole("option", { name: operator }).click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

  const good = (woNo: number) => page.getByLabel(`Good, job ${woNo} step 10`);
  const looked = await holdCalls(page, "getWorksOrder");
  const jobNo = page.getByLabel("Job no.");
  await jobNo.click();
  await scan(page, one.woNo);
  await scan(page, two.woNo);
  looked.release();
  await expect(good(one.woNo)).toBeVisible();
  await expect(good(two.woNo)).toBeVisible();
  await expect(jobNo).toHaveValue("");
  await page.unroute(RPC);

  await good(one.woNo).fill("1");
  await good(one.woNo).press("Enter");
  await expect(page.getByLabel(`Complete, job ${one.woNo} step 10`)).toBeFocused();
  const held = await holdCalls(page, "bookProductionBatch");
  await good(one.woNo).press("Control+Enter");
  await expect.poll(held.calls).toBe(1);
  await good(one.woNo).pressSequentially("7");
  await expect(good(one.woNo)).toHaveValue("1");
  // The next sheet off the pile, scanned meanwhile with the cursor still in a count.
  await handOver(page);
  await scan(page, three.woNo);
  await expect(page.getByRole("status").filter({ hasText: "Next:" })).toContainText(
    String(three.woNo),
  );
  await expect(good(one.woNo)).toHaveValue("1");
  held.release();
  await expect(good(one.woNo)).toBeHidden();
  await expect(good(three.woNo)).toBeVisible();
  const { bookings } = await rpc.getWorksOrder({ woNo: one.woNo });
  expect(bookings.map((b) => b.goodQty)).toEqual([1]);
});

test("a stocktake takes two scans made while the first count saves", async ({ page, rpc }) => {
  const { from, ids } = await palletsAt(rpc, [20, 30]);
  const { id } = await rpc.createStocktake({ scope: "material", locationCode: from });
  await page.goto(`/stock/stocktakes/${id}/count`);
  await expect(page.getByLabel("Part or pallet number")).toBeFocused();
  const held = await holdCalls(page, "recordStocktakeCount");
  const [code, quantity] = [
    page.getByLabel("Part or pallet number"),
    page.getByLabel("Quantity counted"),
  ];
  for (const [i, palletId] of ids.entries()) {
    await scan(page, `P${palletId}`);
    await expect(quantity).toBeFocused();
    // Two digits rolled on the keys come as fast as a scan, and are the count all the same.
    await (i === 0 ? typeByHand(page, 21) : scan(page, 31));
  }
  await expect.poll(held.calls).toBe(1);
  held.release();
  await expect(page.getByRole("status").filter({ hasText: "Counted 31 ×" })).toBeVisible();

  // Scanned where the count goes, a pallet is the one to count, and never how many.
  await scan(page, `P${ids[0]}`, `P${ids[1]}`);
  await expect(code).toHaveValue(`P${ids[1]}`);
  await expect(quantity).toHaveValue("");
  await expect(page.getByText(`Counting P${ids[1]}`)).toBeVisible();
  await quantity.fill("5");
  await scan(page, `P${ids[0]}`);
  await expect(page.getByRole("alert")).toContainText("Add the count of 5");
  await expect(code).toHaveValue(`P${ids[1]}`);
  await expect(quantity).toHaveValue("5");
  const counts = await rpc.listStocktakeCounts({ stocktakeId: id });
  expect(new Map(counts.map((c) => [c.scannedCode, c.quantity]))).toEqual(
    new Map(ids.map((palletId, i) => [`P${palletId}`, 21 + i * 10])),
  );
  await rpc.cancelStocktake({ id });
});

test("on the driver's phone no keyboard covers the reasons, and a delivery being sent takes no typing", async ({
  page,
  rpc,
  newTruckAndDriver,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { driverCode, truckCode } = await newTruckAndDriver({ maxWeightLb: 5000 });
  const drop = await delivery(rpc, testDate(), { lat: 49.1, lng: -122.3 });
  await rpc.createTrip({ tripDate: businessToday(), truckCode, despatchNos: [drop.despatchNo] });
  await page.goto(`/driver?driver=${driverCode}`);
  const stop = page.getByRole("listitem", { name: `Stop 1: ${drop.name}` });
  const failed = await openDialog(stop, /^Not delivered/, undefined, { timeout: 30_000 });
  await expect(failed).toBeFocused();
  await press(failed, "Cancel");

  await press(stop, /^Deliver/);
  const receiver = page.getByLabel("Received by");
  await receiver.fill("ZZ Dana Dock");
  await receiver.press("Enter");
  await expect(receiver).not.toBeFocused();
  const note = page.getByLabel("Note (optional)");
  await note.fill("dock 3");
  await signOn(page.getByLabel(/^Signature: sign/));
  const held = await holdCalls(page, "recordDelivery");
  await press(page, "Confirm delivery");
  await expect.poll(held.calls).toBe(1);
  await note.pressSequentially(" late");
  await expect(note).toHaveValue("dock 3");
  held.release();
  await expect(page.getByText("Signed and sent to the office.")).toBeVisible();
});
