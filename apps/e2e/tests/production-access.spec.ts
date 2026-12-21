import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";

// Wide enough for the planning week and its drawer side by side.
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });

/** A made-up code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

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

/** An admin raises a ZZ order line's works order with one unplanned operation on a new machine. */
async function newJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Access ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ access carton",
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
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ access press" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  return { woNo, machineCode };
}

/** Monday of next week. */
const nextMonday = () => {
  const today = new Date(`${businessToday()}T00:00:00Z`);
  const dow = today.getUTCDay();
  return businessDaysFromToday(dow === 0 ? 1 : 8 - dow);
};

test("the shop floor books jobs but can't change the route or the plan", async ({
  browser,
  request,
}) => {
  const { woNo, machineCode } = await newJob(request);
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Book production" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Book to stock" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Print job sheet" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark sheet printed" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add step" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Change step 10 (${machineCode})` })).toHaveCount(
      0,
    );

    await page.goto("/bookings");
    await expect(page.getByRole("heading", { name: "Production bookings" })).toBeVisible();

    // The board is there to read: no dragging, crew picker or crew copying.
    await page.goto(`/planning?layout=calendar&week=${nextMonday()}&all=true`);
    await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();
    const drawer = page.getByRole("complementary", { name: "Planning drawer" });
    await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
    await expect(
      drawer.getByRole("button", { name: `Unscheduled job ${woNo}`, exact: false }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator(`tr[data-machine="${machineCode}"]`)).toBeVisible();
    await expect(page.getByRole("button", { name: `Crew for ${machineCode}` })).toHaveCount(0);
    await drawer.getByRole("tab", { name: "Crew" }).click();
    await expect(drawer.getByRole("button", { name: "Copy last week" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("read-only staff see a job with no booking or edit controls", async ({ browser, request }) => {
  const { woNo, machineCode } = await newJob(request);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Job status" })).toBeVisible();
    await expect(page.getByText("Nothing booked yet")).toBeVisible();
    for (const name of ["Book production", "Book to stock", "More actions", "Add step"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    // Looking is all they can do, so Open item is a button rather than a menu of one.
    await expect(page.getByRole("link", { name: "Open item" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Book", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Change step 10 (${machineCode})` })).toHaveCount(
      0,
    );
  } finally {
    await page.context().close();
  }
});

test("the shop floor reads the die register but can't add or change dies", async ({ browser }) => {
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto("/tooling/dies");
    await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("searchbox").or(page.getByLabel("Search")).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "New die" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retire" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
