import { expect, type Locator, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * A job marked rush says so wherever it is worked on, and a date we move keeps the day first
 * promised with why and whether the customer knows. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });

/** Another screen's change can take a moment to arrive. */
const CATCH_UP = { timeout: 30_000 };

/** How many lines the text in `cell` takes: the height of all of it, over that of one line of it. */
const linesOfText = (cell: Locator) =>
  cell.evaluate((el) => {
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const boxes: Array<DOMRect> = [];
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      range.selectNodeContents(node);
      // One box for each line the text is on.
      boxes.push(...range.getClientRects());
    }
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return Math.round((bottom - top) / Math.max(...boxes.map((box) => box.height)));
  });

test("a job marked rush shows it on its order, the plan and its job sheet", async ({
  page,
  request,
}) => {
  test.slow();
  const { woNo, orderNo, machineCode } = await newJob(request);

  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Mark as rush" }).click();
  await expect(page.getByText(`Job ${woNo} is rush`)).toBeVisible();

  await page.goto(`/orders/${orderNo}`);
  const line = page.getByRole("row").filter({ hasText: "ZZ printed carton" });
  await expect(line).toContainText("Rush", CATCH_UP);

  await page.goto("/planning?layout=calendar");
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  await expect(
    drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
  ).toContainText("Rush", CATCH_UP);

  // And on the lanes, the layout Planning opens in.
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  const operationId = job.operations[0]!.id;
  await rpc(request, "planOperation", { operationId, plannedOn: businessDaysFromToday(3) });
  await page.goto("/planning");
  await expect(
    page
      .locator(`section[data-lane="${machineCode}"]`)
      .locator(`[data-operation="${operationId}"] [data-rush]`),
  ).toBeVisible(CATCH_UP);

  await page.goto(`/production/${woNo}/print`);
  // The sheet prints its headings in capitals.
  expect(squashed((await downloadPdf(page)).text)).toContain(squashed("RUSH · BOX DOCKET"));
});

test("a date we move keeps the promise, says why, and records telling the customer", async ({
  page,
  request,
}) => {
  const { woNo, orderNo } = await newJob(request);
  const promised = businessDaysFromToday(10);
  const later = businessDaysFromToday(15);

  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "New due date" }).click();
  const dialog = page.getByRole("dialog", { name: "New due date" });
  await dialog.getByLabel("New due date", { exact: true }).fill(later);
  const save = dialog.getByRole("button", { name: "Save new date" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Why it moves" }).click();
  await page.getByRole("option", { name: "Board late" }).click();
  await dialog.getByLabel("Note").fill("ZZ mill down");
  await save.click();
  await expect(dialog).toHaveCount(0);

  const notice = page.getByRole("status", { name: "Due date moved" });
  await expect(notice).toContainText(
    `Promised ${shownDate(promised)}, now ${shownDate(later)} · Board late · ZZ mill down`,
    CATCH_UP,
  );
  await expect(notice).toContainText("Customer not told");

  // The order line says the same, and telling the customer is recorded once for both.
  // Wide enough that no column is left out to fit.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/orders/${orderNo}`);
  const lines = page.getByRole("table").filter({
    has: page.getByRole("columnheader", { name: "Customer told" }),
  });
  const line = lines.getByRole("row").nth(1);
  await expect(line).toContainText(`${shownDate(promised)}Board late · ZZ mill down`);
  await expect(line).toContainText("Not told");
  // Each on one line. The row's own height doesn't say so: its Production cell ("Next: <machine>")
  // may take two lines, and does when the widths come out that way.
  await expect
    .poll(async () => ({
      promised: await linesOfText(line.locator('td[data-col="promised"]')),
      customerTold: await linesOfText(line.locator('td[data-col="customerTold"]')),
    }))
    .toEqual({ promised: 1, customerTold: 1 });
  await line.getByRole("button", { name: "Mark told" }).click();
  await expect(line.getByTitle(`Customer told ${shownDate(businessToday())}`)).toBeVisible(
    CATCH_UP,
  );
  await page.goto(`/production/${woNo}`);
  await expect(notice).toContainText("Customer told");
});

test("a job's CAD is marked ready on its page and shows on the plan", async ({ page, request }) => {
  test.slow();
  const { woNo } = await newJob(request);

  await page.goto(`/production/${woNo}`);
  await expect(page.getByText("Not marked ready")).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Mark CAD ready" }).click();
  await expect(page.getByText(`Job ${woNo}: CAD ready`)).toBeVisible();
  await expect(page.getByText("Not marked ready")).toHaveCount(0, CATCH_UP);

  await page.goto("/planning?layout=calendar");
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  await expect(
    drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
  ).toContainText("CAD ready", CATCH_UP);

  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "CAD not ready any more" }).click();
  await expect(page.getByText("Not marked ready")).toBeVisible(CATCH_UP);
});
