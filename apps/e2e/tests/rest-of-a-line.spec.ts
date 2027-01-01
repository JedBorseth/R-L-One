import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday, nextMonday, shownDate } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** What the page reads again without a live connection, every 10 seconds. */
const CATCH_UP = { timeout: 30_000 };

test("promises no day for a rest nothing will make, and closes it short from the order", async ({
  page,
  request,
  browser,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 400 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const { token } = await rpc<{ token: string }>(request, "createStatusLink", { orderNo });

  const baseURL = test.info().project.use.baseURL;
  const customer = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const view = await customer.newPage();
    const order = view.getByRole("region", { name: `Order ${orderNo}` });
    // The job still makes the other 600: they are expected the day the line is due.
    await view.goto(`/s/${token}`);
    await expect(order).toContainText("Rest expected");
    await expect(order).not.toContainText("To be confirmed");

    // The job ends short, with nothing in stock: no day is promised.
    await rpc(request, "completeWorksOrder", { woNo });
    await view.goto(`/s/${token}`);
    await expect(order).toContainText("400 of 1,000 shipped");
    await expect(order).toContainText("To be confirmed");
  } finally {
    await customer.close();
  }

  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click(CATCH_UP);
  await page.getByRole("menuitem", { name: "Close the rest short…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close line 1 600 short?" });
  await dialog.getByRole("button", { name: "Close 600 short" }).click();
  await expect(dialog).toBeHidden(CATCH_UP);
  const closed = await rpc<{
    status: string;
    lines: ReadonlyArray<{ status: string; quantity: number }>;
  }>(request, "getSalesOrder", { orderNo });
  // What was ordered stays on the line, and its history says how it ended.
  expect(closed.status).toBe("complete");
  expect(closed.lines[0]).toMatchObject({ status: "complete", quantity: 1000 });
  await expect(page.getByText("Closed 600 short of 1,000").first()).toBeVisible(CATCH_UP);
  await expect(page.getByText("400 of 1,000 shipped, closed short")).toBeVisible();
  // The order itself never says it shipped in full.
  await expect(page.getByText("Closed short", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Shipped in full", { exact: true })).toHaveCount(0);
  await expect(page.getByText("100% shipped")).toHaveCount(0);
  // The order's bar, and the line's own: neither is full.
  for (const bar of await page.getByRole("progressbar", { name: "Shipped" }).all()) {
    await expect(bar).toHaveAttribute("aria-valuenow", "40");
  }
  await page.goto(`/s/${token}`);
  await expect(page.getByRole("region", { name: `Order ${orderNo}` })).toContainText(
    "400 of 1,000 shipped, and no more to come",
  );
});

test("says an order is due on a weekend, or a holiday on its machine, when nothing can finish", async ({
  page,
  request,
}) => {
  const { orderNo, woNo, machineCode } = await newJob(request);
  const said = page.getByTestId("planned-after-due");
  const saturday = addDays(nextMonday(), 12);
  await rpc(request, "updateWorksOrder", { woNo, dueOn: saturday });
  await page.goto(`/orders/${orderNo}`);
  await expect(said).toContainText(
    `Line 1 is due ${shownDate(saturday)}, a day the plant is closed.`,
    CATCH_UP,
  );
  // A Tuesday the plant works, kept as a holiday on the job's own machine.
  const tuesday = addDays(nextMonday(), 8);
  await rpc(request, "setCalendarDay", {
    machineCode,
    day: tuesday,
    hours: 0,
    dayClass: "holiday",
  });
  await rpc(request, "updateWorksOrder", { woNo, dueOn: tuesday });
  await page.goto(`/orders/${orderNo}`);
  await expect(said).toContainText(
    `Line 1 is due ${shownDate(tuesday)}, a holiday on ZZ test press.`,
    CATCH_UP,
  );
});

test("says a job is planned past its due date, on the order, the job and At risk", async ({
  page,
  request,
}) => {
  const { orderNo, woNo } = await newJob(request);
  // A Tuesday: due on a weekend, the order says that too.
  await rpc(request, "updateWorksOrder", { woNo, dueOn: addDays(nextMonday(), 8) });
  const job = await rpc<{ dueOn: string; operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByTestId(`line-job-${woNo}`)).toBeVisible(CATCH_UP);
  await expect(page.getByTestId("planned-after-due")).toHaveCount(0);

  // So late it tops At risk, whatever else the tests have planned.
  await rpc(request, "planOperation", {
    operationId: job.operations[0]!.id,
    plannedOn: businessDaysFromToday(300),
  });
  const { lateFinish } = await rpc<{ lateFinish: { on: string } }>(request, "getWorksOrder", {
    woNo,
  });
  const said = `planned to finish on ZZ test press ${shownDate(lateFinish.on)}`;
  await expect(page.getByTestId("planned-after-due")).toContainText(
    `Line 1 is due ${shownDate(job.dueOn)}, but job ${woNo} is ${said}`,
    CATCH_UP,
  );
  await page.goto(`/production/${woNo}`);
  await expect(page.getByTestId("planned-after-due")).toContainText(
    `Due ${shownDate(job.dueOn)}, but ${said}`,
    CATCH_UP,
  );
  await page.goto("/");
  await expect(
    page.getByRole("table", { name: "Will be late" }).getByRole("link", { name: String(woNo) }),
  ).toBeVisible(CATCH_UP);
});
