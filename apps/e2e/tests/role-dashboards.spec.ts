import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Each role's dashboard (docs/auth.md, "Dashboards"): the queues and panels that member of
 * staff acts on, tabs for someone with several roles, and every dashboard for an admin.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });

const queues = (page: Page) => page.getByRole("list", { name: "Waiting on you" });

test("accounts open on invoices to issue and post, the period and who's on stop", async ({
  browser,
}) => {
  const page = await pageAs(browser, ["accounts"]);
  try {
    await page.goto("/");
    await expect(queues(page).getByRole("link", { name: /^Invoices to issue: / })).toBeVisible({
      timeout: 15_000,
    });
    await expect(queues(page).getByRole("link", { name: /^Invoices to post: / })).toBeVisible();
    await expect(
      queues(page).getByRole("link", { name: /^Supplier invoices to post: / }),
    ).toBeVisible();
    for (const panel of ["Accounting period", "On stop", "Net sales", "Top customers"]) {
      await expect(page.getByRole("heading", { level: 2, name: panel })).toBeVisible();
    }
    await expect(page.getByText("Sales this month", { exact: true })).toBeVisible();
    for (const panel of ["Production load", "Recent orders", "Morning numbers"]) {
      await expect(page.getByRole("heading", { name: panel })).toHaveCount(0);
    }
    // One role, one dashboard: no tabs.
    await expect(page.getByRole("tablist", { name: "Dashboards" })).toHaveCount(0);

    await queues(page)
      .getByRole("link", { name: /^Invoices to issue: / })
      .click();
    await expect(page).toHaveURL(/\/invoices\?view=issue$/);
  } finally {
    await page.context().close();
  }
});

test("the On stop panel lists active customers on stop, and no others", async ({
  browser,
  request,
}) => {
  const [active, inactive, clear] = [testCode(), testCode(), testCode()];
  await rpc(request, "createCustomer", {
    code: inactive,
    name: `ZZ Inactive ${inactive}`,
    creditStatus: "on_stop",
  });
  await rpc(request, "updateCustomer", { code: inactive, inactive: true });
  await rpc(request, "createCustomer", { code: clear, name: `ZZ Clear ${clear}` });
  await rpc(request, "createCustomer", {
    code: active,
    name: `ZZ Active ${active}`,
    creditStatus: "on_stop",
  });

  const page = await pageAs(browser, ["accounts"]);
  try {
    await page.goto("/");
    const panel = page.getByRole("list", { name: "Customers on stop" });
    await expect(panel.getByRole("link", { name: active })).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole("link", { name: inactive })).toHaveCount(0);
    await expect(panel.getByRole("link", { name: clear })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("production open on the plan's arrears, late jobs, load and low stock", async ({
  browser,
}) => {
  const page = await pageAs(browser, ["production"]);
  try {
    await page.goto("/");
    await expect(queues(page).getByRole("link", { name: /^Overdue steps: / })).toBeVisible({
      timeout: 15_000,
    });
    await expect(queues(page).getByRole("link", { name: /^Jobs with no route: / })).toBeVisible();
    // Raising board POs is purchasing's: not their queue.
    await expect(queues(page).getByRole("link", { name: /^Jobs needing board: / })).toHaveCount(0);
    for (const panel of [
      "Late",
      "At risk",
      "Production load",
      "Below minimum stock",
      "Needs attention",
    ]) {
      await expect(page.getByRole("heading", { level: 2, name: panel })).toBeVisible();
    }
    await expect(page.getByRole("region", { name: "Morning numbers" })).toBeVisible();
    for (const panel of ["Net sales", "Recent orders", "Accounting period"]) {
      await expect(page.getByRole("heading", { name: panel })).toHaveCount(0);
    }
  } finally {
    await page.context().close();
  }
});

test("the count of jobs with no route opens on their list, though the plan above loads later", async ({
  page,
  request,
}) => {
  const { woNo } = await newJob(request);
  const { operations } = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  await rpc(request, "deleteJobOperation", { operationId: operations[0]!.id });
  // The machines' plan, which the board above the list is made of, comes once the test says so.
  // The page asks for both in one request, answered a line at a time: only the plan's is held.
  await page.addInitScript(() => {
    const real = window.fetch;
    const planLoads = new Promise<void>((resolve) => {
      window.addEventListener("zz-plan-loads", () => resolve(), { once: true });
    });
    window.fetch = async (input, init) => {
      const sent = init?.body ? await new Response(init.body).text() : "";
      const answer = await real(input, init);
      const plan = sent.split("\n").find((line) => line.includes('"tag":"machineSchedule"'));
      if (!plan || !answer.body) return answer;
      const planId = String(JSON.parse(plan).id);
      let rest = "";
      const held: Array<string> = [];
      const lines = new TransformStream<string, string>({
        transform(text, out) {
          const whole = (rest + text).split("\n");
          rest = whole.pop() ?? "";
          for (const line of whole) {
            const ofPlan = line !== "" && String(JSON.parse(line).requestId) === planId;
            if (ofPlan) held.push(line);
            else out.enqueue(`${line}\n`);
          }
        },
        async flush(out) {
          await planLoads;
          for (const line of held) out.enqueue(`${line}\n`);
          out.enqueue(rest);
        },
      });
      const body = answer.body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(lines)
        .pipeThrough(new TextEncoderStream());
      return new Response(body, { status: answer.status, headers: answer.headers });
    };
  });
  // Tall enough that the page can't scroll until the plan is there: Chrome keeps its place by
  // itself only on a page that has already scrolled.
  await page.setViewportSize({ width: 1440, height: 2000 });
  await page.goto("/?dashboard=production");
  // A busy plan, however little the tests beside this one have planned.
  await page.addStyleTag({
    content: '[aria-label="Planning board"] { min-height: 5000px }',
  });
  await queues(page)
    .getByRole("link", { name: /^Jobs with no route: / })
    .click();
  const list = page.locator("#no-route");
  const board = page.getByRole("region", { name: "Planning board" });
  await expect(list).toBeInViewport();
  await expect(board).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("zz-plan-loads")));
  await expect(board).toHaveCount(1);
  await expect(list).toBeInViewport();
});

test("purchasing sees the goods due in today and what to order", async ({ browser }) => {
  const page = await pageAs(browser, ["purchasing"]);
  try {
    await page.goto("/");
    const due = queues(page).getByRole("link", { name: /^Goods due in today: / });
    await expect(due).toBeVisible({ timeout: 15_000 });
    for (const queue of [/^Jobs needing board: /, /^Supplier follow-ups: /]) {
      await expect(queues(page).getByRole("link", { name: queue })).toBeVisible();
    }
    await expect(
      page.getByRole("heading", { level: 2, name: "Below minimum stock" }),
    ).toBeVisible();

    await due.click();
    // Today's only: the day it counted, not every delivery to come.
    await expect(page).toHaveURL(new RegExp(`/expected-deliveries\\?.*day=${businessToday()}`));
    await expect(page.getByRole("heading", { name: "Expected deliveries" })).toBeVisible();
  } finally {
    await page.context().close();
  }
});

test("someone in sales and production switches between their two dashboards", async ({
  browser,
}) => {
  const page = await pageAs(browser, ["sales", "production"]);
  try {
    await page.goto("/");
    const tabs = page.getByRole("tablist", { name: "Dashboards" });
    await expect(tabs.getByRole("tab")).toHaveText(["Sales", "Production"]);
    await expect(tabs.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    const followUps = queues(page).getByRole("link", { name: /^My follow-ups due: / });
    await expect(followUps).toBeVisible({ timeout: 15_000 });
    await expect(queues(page).getByRole("link", { name: /^Quotes out: / })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Orders taken" })).toBeVisible();

    // The tabs work once the page has hydrated: retry the click until it lands.
    await expect(async () => {
      await tabs.getByRole("tab", { name: "Production" }).click();
      await expect(page).toHaveURL(/\?dashboard=production$/, { timeout: 1000 });
    }).toPass();
    await expect(queues(page).getByRole("link", { name: /^Overdue steps: / })).toBeVisible();
    await expect(queues(page).getByRole("link", { name: /^My follow-ups due: / })).toHaveCount(0);

    // The tab they picked is the one RL One opens on next time.
    await page.goto("/");
    await expect(tabs.getByRole("tab", { name: "Production" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await tabs.getByRole("tab", { name: "Sales" }).click();
    await expect(tabs.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");

    // A dashboard the user doesn't have falls back to their first.
    await page.goto("/?dashboard=accounts");
    await expect(tabs.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");
    await expect(followUps).toBeVisible();
    await followUps.click();
    await expect(page).toHaveURL(/\/crm\?.*assignedTo=/);
  } finally {
    await page.context().close();
  }
});

test("an admin can open any role's dashboard", async ({ page }) => {
  await page.goto("/");
  const tabs = page.getByRole("tablist", { name: "Dashboards" });
  await expect(tabs.getByRole("tab")).toHaveText([
    "Overview",
    "Sales",
    "Quoting",
    "Production",
    "Shop floor",
    "Purchasing",
    "Accounts",
  ]);
  await expect(page.getByRole("heading", { name: "Recent orders" })).toBeVisible();

  await page.goto("/?dashboard=estimating");
  await expect(tabs.getByRole("tab", { name: "Quoting" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Weighted pipeline", { exact: true })).toBeVisible();
  await expect(queues(page).getByRole("link", { name: /^Samples to make: / })).toBeVisible();
});
