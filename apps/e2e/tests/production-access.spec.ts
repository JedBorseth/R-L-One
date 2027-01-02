import { nextMonday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOn } from "./jobs.ts";
import { findUnplanned, planDrawer, rowOf } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import { openPage } from "./screen.ts";

// Wide enough for the planning week and its drawer side by side.
test.use({ viewport: { width: 1800, height: 1000 } });

/** A job whose one step, on a machine of its own, is planned on no day. */
async function newJob(rpc: Rpc) {
  const machineCode = await createTestMachine(rpc, { description: "ZZ access press" });
  return jobOn(rpc, machineCode, "ZZ Access");
}

test("the shop floor books jobs but can't change the route or the plan", async ({
  rpc,
  pageAs,
}) => {
  const { woNo, machineCode } = await newJob(rpc);
  const page = await pageAs(["shopfloor"]);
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
  await openPage(page, `/planning?layout=calendar&week=${nextMonday()}&all=true`, "Planning");
  await expect(await findUnplanned(page, woNo)).toHaveAttribute("aria-disabled", "true");
  await expect(rowOf(page, machineCode)).toBeVisible();
  await expect(page.getByRole("button", { name: `Crew for ${machineCode}` })).toHaveCount(0);
  const drawer = planDrawer(page);
  await drawer.getByRole("tab", { name: "Crew" }).click();
  await expect(drawer.getByRole("button", { name: "Copy last week" })).toHaveCount(0);
});

test("read-only staff see a job with no booking or edit controls", async ({ rpc, pageAs }) => {
  const { woNo, machineCode } = await newJob(rpc);
  const page = await pageAs(["readonly"]);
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
});

test("the shop floor reads the die register but can't add or change dies", async ({ pageAs }) => {
  const page = await pageAs(["shopfloor"]);
  await openPage(page, "/tooling/dies", "Dies");
  await expect(page.getByRole("searchbox").or(page.getByLabel("Search")).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "New die" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retire" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});
