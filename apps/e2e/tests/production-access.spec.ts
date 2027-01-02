import { pageAs } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

// Wide enough for the planning week and its drawer side by side.
test.use({ viewport: { width: 1800, height: 1000 } });

/** An admin raises a ZZ order line's works order with one unplanned operation on a new machine. */
async function newJob(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Access ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ access carton",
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
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc.createMachine({ code: machineCode, description: "ZZ access press" });
  await rpc.addJobOperation({ woNo, seq: 10, machineCode });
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
  rpc,
}) => {
  const { woNo, machineCode } = await newJob(rpc);
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Book production" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Book to stock" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Print job sheet" })).toBeVisible();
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

test("read-only staff see a job with no booking or edit controls", async ({ browser, rpc }) => {
  const { woNo, machineCode } = await newJob(rpc);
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
    await expect(page.getByRole("heading", { name: "Dies", level: 1 })).toBeVisible();
    await expect(page.getByRole("searchbox").or(page.getByLabel("Search")).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "New die" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retire" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
