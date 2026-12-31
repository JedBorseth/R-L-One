import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { drop } from "./drag.ts";
import { createTestMachine } from "./print-helpers.ts";
import { showEveryColumn } from "./table-helpers.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A ZZ customer with an approved spec and an order line, which raises a works order. */
async function newJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Production ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ production carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  // A made-up machine for the job's one operation.
  const machineCode = await createTestMachine(request, { description: "ZZ test press" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  // Every booking names an operator.
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${code.slice(-4)}`,
    description: `ZZ Operator ${code}`,
  });
  return { code, woNo, machineCode };
}

test("lists outstanding jobs and opens one", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await page.goto("/production");
  await expect(page.getByRole("heading", { name: "Production" })).toBeVisible();
  await expect(page.getByText("Job sheets to print")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  // The search reaches the server (and the URL) after a pause.
  await expect(page).toHaveURL(new RegExp(`[?&]q=${code}`));
  const row = page.getByRole("row").filter({ hasText: String(woNo) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`ZZ Production ${code}`);
  await expect(row).toContainText("Open");
  await expect(row).toContainText("To print");
  // "Due in" gives way to the description at this width; it comes back when asked for.
  await showEveryColumn(page);
  await expect(row).toContainText("in 10 days");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Job status" })).toBeVisible();
  const status = page.getByRole("table", { name: "Job status" });
  await expect(status.locator('tr[data-row="material"]')).toContainText("Material in");
  await expect(status.locator('tr[data-row="step"]')).toHaveCount(1);
  await expect(status.locator('tr[data-row="stock"]')).toContainText("Not yet");
});

test("books production, then to stock, and marks the job sheet printed", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByText("Nothing booked yet")).toBeVisible();

  // Less used actions wait under More.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Mark sheet printed" }).click();
  await expect(page.getByText(/Printed .*\d/)).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit job" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Mark sheet printed" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Book production" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Book production" })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Operation" })).toContainText(machineCode);
  await dialog.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("250");
  await dialog.getByRole("spinbutton", { name: "Run hours" }).fill("0.5");
  // A partial run: the box starts ticked, says how short it is, and is unticked by hand.
  const complete = dialog.getByRole("checkbox", { name: "Operation complete" });
  await expect(complete).toBeChecked();
  const short = dialog.getByText("750 short of the 1,000 planned.");
  await expect(short).toBeVisible();
  await complete.click();
  await expect(short).toBeHidden();
  // Set by hand, it no longer follows the quantity.
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("0");
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("250");
  await expect(complete).not.toBeChecked();
  await dialog.getByRole("button", { name: "Book" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("In progress");
  // The booking (half an hour's run) is listed, and the step shows it booked.
  await expect(
    page.getByRole("row").filter({ hasText: "0.5h" }).filter({ hasNotText: "to go" }),
  ).toContainText("250");
  await expect(
    page.getByRole("table", { name: "Job status" }).locator('tr[data-row="step"]'),
  ).toContainText("250");
  await expect(page.getByText("No pallets yet")).toBeVisible();

  // What came off the machine goes to stock.
  await expect(page.getByText("250 made and not booked to stock yet.")).toBeVisible();
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("heading", { name: "Book to stock" })).toBeVisible();
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("250");
  await stock.getByRole("button", { name: "Book to stock" }).click();

  await expect(stock).toBeHidden();
  await expect(page.getByText("25%")).toBeVisible();
  await expect(page.getByText("No pallets yet")).toHaveCount(0);
  await expect(page.getByText("Nothing in stock yet")).toHaveCount(0);
});

test("a booking completes the operation by default, but not one for time only", async ({
  page,
  request,
}) => {
  test.slow();
  const { code, woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  // A cold dev server can take a while to load the job.
  await expect(page.getByText("Nothing booked yet")).toBeVisible({ timeout: 30_000 });
  const heading = page.getByRole("heading", { name: `Job ${woNo}` });
  const dialog = page.getByRole("dialog", { name: "Book production" });
  const complete = dialog.getByRole("checkbox", { name: "Operation complete" });
  const open = async () => {
    await page.getByRole("button", { name: "Book production" }).first().click();
    await expect(complete).toBeChecked();
    await dialog.getByRole("combobox", { name: "Operator" }).click();
    await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  };

  // Setup time with nothing made leaves the step open.
  await open();
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("0");
  await dialog.getByRole("spinbutton", { name: "Setup hours" }).fill("0.5");
  await expect(complete).not.toBeChecked();
  await dialog.getByRole("button", { name: "Book" }).click();
  await expect(dialog).toBeHidden();
  await expect(heading).toContainText("In progress");

  // A short run books as complete unless somebody says otherwise: the note does not block it.
  await open();
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("600");
  await expect(complete).toBeChecked();
  await expect(
    dialog.getByText("400 short of the 1,000 planned. Untick if you are running the rest later."),
  ).toBeVisible();
  // The last operation is done, so the job is, and its stock is asked for in the same dialog;
  // 0 leaves it to Book to stock later.
  const toStock = dialog.getByRole("spinbutton", { name: "Quantity to stock" });
  await expect(toStock).toHaveValue("600");
  await toStock.fill("0");
  await dialog.getByRole("button", { name: "Book", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(heading).toContainText("Complete");
});

test("routes a job to another machine: add, change and remove a step", async ({
  page,
  request,
}) => {
  const { woNo, machineCode } = await newJob(request);
  const rotary = await createTestMachine(request, { description: "ZZ test rotary" });
  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("table", { name: "Job status" });
  await expect(route).toContainText(machineCode);

  // Add the rotary after the press.
  await page.getByRole("button", { name: "Add step" }).click();
  const add = page.getByRole("dialog");
  await expect(add.getByRole("heading", { name: "Add a step" })).toBeVisible();
  await expect(add.getByRole("combobox", { name: "Position" })).toContainText(
    `After 10 · ${machineCode}`,
  );
  await add.getByRole("combobox", { name: "Machine" }).click();
  await page.getByRole("option", { name: `${rotary} · ZZ test rotary` }).click();
  await add.getByRole("button", { name: "Add to route" }).click();
  await expect(add).toBeHidden();
  await expect(page.getByText("Material in, 2 operations, stock out")).toBeVisible();
  await expect(route.getByText("ZZ test rotary")).toBeVisible();

  // Move the new step back onto the press.
  await route.getByRole("button", { name: `Change step 20 (${rotary})` }).click();
  await page.getByRole("menuitem", { name: "Change machine" }).click();
  const move = page.getByRole("dialog");
  await move.getByRole("combobox", { name: "New machine" }).click();
  await page.getByRole("option", { name: new RegExp(`^${machineCode} · `) }).click();
  await move.getByRole("button", { name: "Change machine" }).click();
  await expect(move).toBeHidden();
  await expect(route.getByText("ZZ test rotary")).toHaveCount(0);

  // And take it off the route.
  await route.getByRole("button", { name: `Change step 20 (${machineCode})` }).click();
  await page.getByRole("menuitem", { name: "Remove step" }).click();
  const remove = page.getByRole("dialog");
  await remove.getByRole("button", { name: "Remove step" }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByText("Material in, 1 operation, stock out")).toBeVisible();
});

test("changes a step's operation, setup, speed and crew on the job", async ({ page, request }) => {
  // Wide enough for the reference columns (speed, setup, crew), left out of a narrower window.
  await page.setViewportSize({ width: 1680, height: 900 });
  const { code, woNo, machineCode } = await newJob(request);
  const operationCode = `ZZST${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operation_code",
    code: operationCode,
    description: "ZZ test operation",
  });
  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("table", { name: "Job status" });
  await expect(route).toContainText(machineCode);

  await route.getByRole("button", { name: `Change step 10 (${machineCode})` }).click();
  await page.getByRole("menuitem", { name: "Edit step" }).click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("heading", { name: "Edit step 10" })).toBeVisible();
  await edit.getByRole("combobox", { name: "Operation" }).click();
  await page.getByRole("option", { name: `${operationCode} · ZZ test operation` }).click();
  await edit.getByRole("spinbutton", { name: "Setup (min)" }).fill("45");
  await edit.getByRole("spinbutton", { name: "Run speed (/h)" }).fill("500");
  await edit.getByRole("spinbutton", { name: "Crew" }).fill("3");
  await edit.getByRole("button", { name: "Save step" }).click();
  await expect(edit).toBeHidden();
  // 45 min setup + 1,000 at 500/h x crew 3.
  const cell = (column: string) => route.locator(`tr[data-row="step"] td[data-col="${column}"]`);
  await expect(cell("operation")).toHaveText(operationCode);
  await expect(cell("speed")).toHaveText("500/h");
  await expect(cell("setup")).toHaveText("45 min");
  await expect(cell("crew")).toHaveText("3");
  await expect(cell("toGo")).toHaveText("~6.8h");

  // The dialog opens on what was saved.
  await route.getByRole("button", { name: `Change step 10 (${machineCode})` }).click();
  await page.getByRole("menuitem", { name: "Edit step" }).click();
  await expect(edit.getByRole("spinbutton", { name: "Setup (min)" })).toHaveValue("45");
  await expect(edit.getByRole("spinbutton", { name: "Crew" })).toHaveValue("3");
  await expect(edit.getByRole("combobox", { name: "Operation" })).toContainText(operationCode);
});

test("puts a step added in the wrong place where it belongs", async ({ page, request }) => {
  test.slow();
  // Wide enough for every column: at 1280 the table leaves out Turn, which says the current step.
  await page.setViewportSize({ width: 1680, height: 900 });
  const { woNo, machineCode } = await newJob(request);
  const gluer = await createTestMachine(request, { description: "ZZ test gluer" });
  const cutter = await createTestMachine(request, { description: "ZZ test cutter" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: gluer });
  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("table", { name: "Job status" });
  const step = (code: string) =>
    route.locator('tr[data-row="step"]').filter({ has: page.getByText(code, { exact: true }) });
  /**
   * The machines down the route, as the page shows them: top to bottom on screen (a dragged
   * row moves before the list does), read all at once, since a banner above the table can
   * still be pushing it down. Check it with `expect.poll`.
   */
  const order = () =>
    route.locator('tr[data-row="step"]').evaluateAll(
      (rows, codes) =>
        rows
          .map((row) => ({
            code: codes.find((code) =>
              [...row.querySelectorAll("*")].some((el) => el.textContent?.trim() === code),
            ),
            top: row.getBoundingClientRect().top,
          }))
          .filter((r) => r.code !== undefined)
          .sort((a, b) => a.top - b.top)
          .map((r) => r.code),
      [machineCode, gluer, cutter],
    );

  // Added after the gluer by mistake.
  await page.getByRole("button", { name: "Add step" }).click();
  const add = page.getByRole("dialog");
  await add.getByRole("combobox", { name: "Machine" }).click();
  await page.getByRole("option", { name: `${cutter} · ZZ test cutter` }).click();
  await add.getByRole("button", { name: "Add to route" }).click();
  await expect(add).toBeHidden();
  await expect(step(cutter)).toBeVisible();
  await expect.poll(order).toEqual([machineCode, gluer, cutter]);

  // Up one from its menu, with the keyboard.
  await step(cutter)
    .getByRole("button", { name: /^Change step/ })
    .press("Enter");
  await page.getByRole("menuitem", { name: "Move up" }).press("Enter");
  await expect(page.getByText(`${cutter} is now step 2 of 3`)).toBeVisible();
  await expect.poll(order).toEqual([machineCode, cutter, gluer]);

  // Then dragged to the front by its grip.
  const grip = step(cutter).locator('[data-slot="step-grip"]');
  await expect(grip).toBeVisible();
  await grip.scrollIntoViewIfNeeded();
  const from = (await grip.boundingBox())!;
  const onto = (await step(machineCode).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y - 20, { steps: 5 });
  await page.mouse.move(from.x + 8, onto.y + onto.height / 2, { steps: 10 });
  await drop(page);
  await expect(page.getByText(`${cutter} is now step 1 of 3`)).toBeVisible();
  await expect.poll(order).toEqual([cutter, machineCode, gluer]);

  // The server has it, and the first step is the one to run.
  await page.reload();
  await expect(step(cutter)).toContainText("Current step");
  await expect.poll(order).toEqual([cutter, machineCode, gluer]);

  // A finished step stays where it is, and nothing can go ahead of it.
  const job = await rpc<{ operations: ReadonlyArray<{ id: number; machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  const first = job.operations.find((o) => o.machineCode === cutter)!;
  await rpc(request, "completeOperation", { operationId: first.id });
  await page.reload();
  await expect(step(cutter)).toContainText("Complete");
  await expect(step(cutter).locator('[data-slot="step-grip"]')).toHaveCount(0);
  await step(machineCode)
    .getByRole("button", { name: /^Change step/ })
    .click();
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Move down" })).toBeEnabled();
});

test("explains a move when someone else changed the route", async ({ page, request }) => {
  test.slow();
  const { woNo, machineCode } = await newJob(request);
  const second = await createTestMachine(request, { description: "ZZ test gluer" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("table", { name: "Job status" });
  await route.getByRole("button", { name: `Change step 20 (${second})` }).click();
  const up = page.getByRole("menuitem", { name: "Move up" });
  await expect(up).toBeVisible();
  // Between reading the page and moving the step, another person adds one.
  let added = false;
  await page.route(/\/rpc\/?(\?.*)?$/, async (call) => {
    if (!added && call.request().postData()?.includes('"reorderJobOperations"')) {
      added = true;
      await rpc(request, "addJobOperation", { woNo, seq: 30, machineCode });
    }
    await call.continue();
  });
  await up.click();
  await expect(page.getByText(`Someone else changed the steps of job ${woNo}`)).toBeVisible();
  // The route shows as it is now.
  await expect(page.getByText("Material in, 3 operations, stock out")).toBeVisible();
  await expect(route.getByRole("button", { name: `Change step 20 (${second})` })).toBeVisible();
});

test("explains a booking the server refuses", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Book production" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  // Nothing good, scrapped or timed: the server rejects an empty booking.
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("0");
  await dialog.getByRole("button", { name: "Book" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("links to the planning board and explains an unknown job", async ({ page }) => {
  await page.goto("/production");
  await page.getByRole("link", { name: "Planning board" }).click();
  await expect(page).toHaveURL(/\/planning$/);
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();

  await page.goto("/production/999999999");
  await expect(page.getByText("Job 999999999 not found")).toBeVisible();
});
