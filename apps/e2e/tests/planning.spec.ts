import type { Locator, Page } from "@playwright/test";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { drop } from "./drag.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

// Wide enough for the whole week and the drawer side by side.
test.use({ viewport: { width: 1800, height: 1000 } });

/**
 * A ZZ customer's order line (which raises a works order) with one operation on `machineCode`.
 * New jobs start unplanned, in the board's drawer.
 */
async function newJob(rpc: Rpc, machineCode: string) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Planning ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ planning carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(14),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc.addJobOperation({ woNo, seq: 10, machineCode });
  return woNo;
}

/** A made-up machine. */
const newMachine = (rpc: Rpc) =>
  createTestMachine(rpc, { description: "ZZ planning press", operators: 2 });

/** Monday of next week, so every day on the board is in the future. */
const nextMonday = () => {
  const today = new Date(`${businessToday()}T00:00:00Z`);
  const dow = today.getUTCDay();
  return businessDaysFromToday(dow === 0 ? 1 : 8 - dow);
};

/**
 * Drags with the mouse in small steps, as a person would (the board needs a 5px move to start).
 * It first waits for the board to settle: after a drop the board is busy until the server's
 * fresh plan has replaced the move, and the cards it re-renders then would go stale under
 * locators found earlier.
 */
async function drag(page: Page, source: Locator, target: Locator) {
  await expect(page.getByRole("region", { name: "Planning board" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  if ((await target.count()) > 0) await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  if (!from) throw new Error("drag source is not visible");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  // Measured once the drag has started: some targets only show while dragging.
  const to = await target.boundingBox();
  if (!to) throw new Error("drop target is not visible");
  await page.mouse.move(to.x + to.width / 2, to.y + Math.min(to.height / 2, 28), { steps: 12 });
  await drop(page);
}

const machineRow = (page: Page, machineCode: string) =>
  page.locator(`tr[data-machine="${machineCode}"]`);

/** Board cards in a cell, top to bottom, as job numbers. */
const jobsIn = async (cell: Locator) =>
  (await cell
    .locator('[data-operation] > [aria-roledescription="draggable"]')
    .evaluateAll((els) =>
      els.map((el) => /Job (\d+)/.exec(el.getAttribute("aria-label") ?? "")?.[1] ?? ""),
    )) as ReadonlyArray<string>;

test("plans jobs from the drawer by drag and drop, orders the day and unschedules", async ({
  page,
  rpc,
}) => {
  // Two jobs, five drags and a reload on a dev server.
  test.setTimeout(90_000);
  const machineCode = await newMachine(rpc);
  const first = await newJob(rpc, machineCode);
  const second = await newJob(rpc, machineCode);

  await page.goto(`/planning?layout=calendar&week=${nextMonday()}`);
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  const search = drawer.getByRole("textbox", { name: "Search unscheduled" });
  const row = machineRow(page, machineCode);
  await expect(row).toBeVisible();

  // The second working day of next week on this machine.
  const cell = row.locator("td[data-day]").filter({ hasNotText: "Closed" }).nth(1);
  const day = await cell.getAttribute("data-day");
  expect(day).not.toBeNull();

  await search.fill(String(first));
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${first}`, exact: false }),
    cell,
  );
  await expect(cell.getByRole("button", { name: `Job ${first} on ${machineCode}` })).toBeVisible();
  await expect(page.getByText(`Job ${first} planned on ${machineCode}`)).toBeVisible();

  // The second job dropped on the first runs before it.
  await search.fill(String(second));
  await drag(
    page,
    drawer.getByRole("button", { name: `Unscheduled job ${second}`, exact: false }),
    cell.getByRole("button", { name: `Job ${first} on ${machineCode}`, exact: false }),
  );
  await expect.poll(() => jobsIn(cell)).toEqual([String(second), String(first)]);

  // The plan is saved: it survives a reload.
  await page.reload();
  const saved = machineRow(page, machineCode).locator(`td[data-day="${day}"]`);
  await expect.poll(() => jobsIn(saved)).toEqual([String(second), String(first)]);

  // Back to the drawer.
  await drag(
    page,
    saved.getByRole("button", { name: `Job ${first} on ${machineCode}`, exact: false }),
    page.getByText("Drop here to unschedule"),
  );
  await expect(page.getByText(`Job ${first} is back in the drawer`)).toBeVisible();
  await expect.poll(() => jobsIn(saved)).toEqual([String(second)]);
  await page.getByRole("textbox", { name: "Search unscheduled" }).fill(String(first));
  await expect(
    page.getByRole("button", { name: `Unscheduled job ${first}`, exact: false }),
  ).toBeVisible();
});

test("crews a machine for the week and copies it to the next", async ({ page, rpc }) => {
  const machineCode = await newMachine(rpc);
  await newJob(rpc, machineCode);
  const operator = testCode();
  await rpc.upsertReferenceCode({
    kind: "operator",
    code: operator,
    description: `${operator} Tester`,
  });

  const week = nextMonday();
  await page.goto(`/planning?layout=calendar&week=${week}`);
  const row = machineRow(page, machineCode);
  await row.getByRole("button", { name: `Crew for ${machineCode}` }).click();
  await page.getByRole("option", { name: new RegExp(`${operator} Tester`) }).click();
  await page.keyboard.press("Escape");
  await expect(row.getByText(operator, { exact: true })).toBeVisible();
  // The machine needs two operators; one is on it.
  await expect(row.getByRole("button", { name: `Crew for ${machineCode}` })).toHaveText("1/2");

  // The week after starts empty; copy this week's crew into it.
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/week=/);
  const nextRow = machineRow(page, machineCode);
  await expect(nextRow.getByText(operator, { exact: true })).toHaveCount(0);
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("tab", { name: "Crew" }).click();
  await drawer.getByRole("button", { name: "Copy last week" }).click();
  // Another run may have crewed that week already: then it asks before replacing the crew.
  const replace = page.getByRole("alertdialog").getByRole("button", { name: "Replace crew" });
  const copied = nextRow.getByText(operator, { exact: true });
  await expect(replace.or(copied)).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await expect(copied).toBeVisible();
});
