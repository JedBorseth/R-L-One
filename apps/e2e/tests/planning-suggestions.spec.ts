import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

// Wide enough for the week and the drawer side by side.
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });

/** A made-up machine (codes are at most 6 characters). */
async function newMachine(request: APIRequestContext, fields: Record<string, unknown> = {}) {
  const code = `ZZ${testCode(4)}`;
  await rpc(request, "createMachine", {
    code,
    description: "ZZ suggestion press",
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    ...fields,
  });
  return code;
}

/**
 * A ZZ customer's order line, due three weeks out, whose works order runs one operation on
 * `machineCode`. The spec's blank is 25" x 50", one out, so the sheet is 25" x 50".
 */
async function newJob(request: APIRequestContext, machineCode: string) {
  const code = testCode(8);
  await rpc(request, "createCustomer", { code, name: `ZZ Suggest ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ suggested carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 25 * 16,
    blankLength16ths: 50 * 16,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(21) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  return woNo;
}

test("suggests a day for an unplanned job and plans it from the drawer", async ({
  page,
  request,
}) => {
  const machineCode = await newMachine(request);
  const woNo = await newJob(request, machineCode);

  await page.goto("/planning?layout=calendar");
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  const card = drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false });
  await expect(card).toBeVisible();
  const bar = drawer.locator("[data-suggestion]");
  await expect(bar).toContainText("Suggested");
  await expect(bar).not.toContainText("Behind");

  await bar.getByRole("button", { name: `Plan job ${woNo} on its suggested days` }).click();
  await expect(page.getByText("Planned 1 operation of 1 job on suggested days")).toBeVisible();
  await expect(card).toHaveCount(0);

  // The job screen shows the planned day.
  await page.goto(`/production/${woNo}`);
  await expect(
    page
      .getByRole("button", { name: /^Planned date for step \d+ \(\w+\): \d\d\/\d\d\/\d\d$/ })
      .first(),
  ).toBeVisible();
});

test("warns when a job's sheet does not fit its machine and names one it fits", async ({
  page,
  request,
}) => {
  // Takes sheets up to 20" wide; the machine it carries takes any size.
  const small = await newMachine(request, {
    isPlanningResource: true,
    maxSheetWidth16ths: 20 * 16,
  });
  const big = await newMachine(request, { planningResourceCode: small });
  const woNo = await newJob(request, small);

  await page.goto("/planning?layout=calendar");
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  await expect(drawer.getByText(`Sheet doesn't fit ${small} · fits ${big}`)).toBeVisible();

  // The job's route says the same, and plans it on the suggested day.
  await page.goto(`/production/${woNo}`);
  const warning = page.getByRole("alert").filter({ hasText: "sheet is" });
  await expect(warning).toContainText(`25" × 50" sheet is wider than 20" for ${small}`);
  await expect(warning).toContainText(`It fits ${big}.`);
  await page.getByRole("button", { name: "Plan on suggested days" }).click();
  await expect(page.getByText("Planned 1 step on suggested days")).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan on suggested days" })).toHaveCount(0);
});

test("plans a new job from its item's route on the suggested days", async ({ page, request }) => {
  const first = await newMachine(request);
  const second = await newMachine(request);
  const code = testCode(8);
  await rpc(request, "createCustomer", { code, name: `ZZ Auto plan ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ auto-planned carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    route: [
      { seq: 10, machineCode: first },
      { seq: 20, machineCode: second },
    ],
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const dueOn = businessDaysFromToday(21);
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");

  // Both steps are planned before the due date, the second after the first.
  const job = await rpc<{ operations: ReadonlyArray<{ plannedOn: string | null }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  const [one = "", two = ""] = job.operations.map((o) => o.plannedOn ?? "");
  expect(one).not.toBe("");
  expect(one < two && two < dueOn).toBe(true);

  // The job screen shows the days, with nothing left to accept.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: /^Planned date for step \d+ \(\w+\): \d\d\/\d\d\/\d\d$/ }),
  ).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Plan on suggested days" })).toHaveCount(0);

  // Not waiting in the planning drawer.
  await page.goto("/planning?layout=calendar");
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  await expect(
    drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
  ).toHaveCount(0);
});
