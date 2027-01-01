/**
 * A job's page laid out as the old system's Job Status screen (PCKt024): the item and customer
 * facts in two columns, then one table with material in, a row per machine step and book to
 * stock, showing what was planned, loaded and booked and which steps are done. Empty lists are
 * one line each.
 */
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

// Wide enough for every column of the job status table: a narrower screen leaves some out.
test.use({ storageState: STAFF_STATE, viewport: { width: 1680, height: 900 } });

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

/** A machine with a code as short as the plant's own, made once: only its code matters here. */
async function shortCodeMachine(request: APIRequestContext) {
  const code = "ZZW";
  try {
    await rpc(request, "createMachine", { code, description: "ZZ short code press" });
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('"AlreadyExists"'))) throw error;
  }
  return code;
}

/**
 * A ZZ customer's order line for 1,000 boxes, its job routed over two made-up machines, the first
 * of them `onPress` when given.
 */
async function newJob(request: APIRequestContext, onPress?: string) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Job Status ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ job status carton",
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
  const press = onPress ?? (await createTestMachine(request, { description: "ZZ status press" }));
  const gluer = await createTestMachine(request, { description: "ZZ status gluer" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode: press });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: gluer });
  return { code, woNo, press, gluer };
}

test("shows the job as a status table: facts, a row a step, and which steps are done", async ({
  page,
  request,
}) => {
  const { code, woNo, press, gluer } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });

  // The item and customer, sizes in inches.
  const facts = page.getByRole("region", { name: "Job facts" });
  await expect(facts).toContainText(`ZZ Job Status ${code}`);
  await expect(facts).toContainText("18.3125″");
  await expect(facts).toContainText("12.5″");
  await expect(facts).toContainText("10.5″");
  await expect(facts).toContainText("To print");
  await expect(facts).not.toContainText("mm");

  // One table: material in, each machine step in order, then book to stock.
  const status = page.getByRole("table", { name: "Job status" });
  for (const name of [
    "Seq",
    "Machine",
    "Step",
    "Planned",
    "Planned qty",
    "Issued / loaded",
    "Good booked",
    "Scrap",
    "Status",
    "Done",
  ]) {
    await expect(status.getByRole("columnheader", { name, exact: true })).toBeVisible();
  }
  const rows = status.locator("tr[data-row]");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Material in");
  await expect(rows.nth(1)).toContainText(press);
  await expect(rows.nth(1)).toContainText("1,000");
  await expect(rows.nth(2)).toContainText(gluer);
  await expect(rows.nth(3)).toContainText("Book to stock");
  await expect(rows.nth(3)).toContainText("Not yet");

  // Nothing booked, issued, received or palletised yet: one line each, not a block.
  for (const empty of [
    "Nothing booked yet",
    "No material issued",
    "Nothing in stock yet",
    "No pallets yet",
  ]) {
    await expect(page.getByRole("cell", { name: empty })).toBeVisible();
  }

  // Ticking the press done marks its row complete; the gluer is the step to run now.
  const tick = status.getByRole("button", { name: `Complete step 10 (${press})` });
  await expect(tick).toHaveAttribute("aria-pressed", "false");
  await tick.click();
  await expect(page.getByText("Step 10 complete")).toBeVisible();
  await expect(status.getByRole("button", { name: `Reopen step 10 (${press})` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(rows.nth(1)).toContainText("Complete");
  await expect(rows.nth(2).getByTitle("Step 2 of 2, the current step")).toContainText("Current");
});

test("keeps which step is next on a late job, on the office's smaller screens", async ({
  page,
  request,
}) => {
  // A three-letter machine code, as the plant's are, and one of six, the longest there is.
  const jobs = [await newJob(request, await shortCodeMachine(request)), await newJob(request)];
  for (const { woNo } of jobs) {
    const { operations } = await rpc<{
      operations: ReadonlyArray<{ id: number; machineCode: string }>;
    }>(request, "getWorksOrder", { woNo });
    for (const [i, { id }] of operations.entries()) {
      await rpc(request, "planOperation", {
        operationId: id,
        plannedOn: businessDaysFromToday(40 + i),
      });
    }
  }
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
  ]) {
    await page.setViewportSize(size);
    for (const { woNo, press } of jobs) {
      await page.goto(`/production/${woNo}`);
      const status = page.getByRole("table", { name: "Job status" });
      // Said whole, not cut: which is the step to run, and the machine the gluer waits for.
      for (const [title, words] of [
        ["Step 1 of 2, the current step", "Current"],
        [`Step 2 of 2, after step 1, ${press}`, `After ${press}`],
      ] as const) {
        const said = status.getByTitle(title).getByText(words, { exact: true });
        await expect(said).toBeVisible({ timeout: 30_000 });
        await expect
          .poll(() => said.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(0);
      }
      await expect(status.getByRole("columnheader", { name: "Turn", exact: true })).toBeVisible();
      const over = () =>
        status.evaluate((el) => {
          const box = el.closest("[data-fit]");
          return box === null ? Number.NaN : box.scrollWidth - box.clientWidth;
        });
      await expect.poll(over).toBeLessThanOrEqual(1);
    }
  }
});
