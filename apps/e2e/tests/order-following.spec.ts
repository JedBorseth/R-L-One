import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { type Role, STAFF_STATE, signIn } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * Following orders from PO to delivery (docs/sales.md, "Following orders"): starring an order
 * from a list and seeing it on the dashboard, and narrowing production and despatch to one
 * rep's customers. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 120_000 });

// A cold dev server compiles each page on its first visit.
const FIRST_LOAD = 30_000;

/** Someone of this test's own, so their stars and rep are nobody else's. */
async function someone(browser: Browser, role: Role = "sales", phone = false) {
  const email = `zz-e2e-follow-${testCode("", 8).toLowerCase()}@rlpackaging.ca`;
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    ...(phone
      ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
      : { viewport: { width: 1440, height: 900 } }),
  });
  const page = await context.newPage();
  await signIn(page.request, email, [role]);
  return { email, page, context };
}

/** A made-up rep, with a customer of theirs who has an order and its job. */
async function repWithOrder(request: APIRequestContext) {
  const rep = testCode("R");
  await rpc(request, "upsertReferenceCode", {
    kind: "rep",
    code: rep,
    description: `ZZ Rep ${rep}`,
  });
  const job = await newJob(request);
  await rpc(request, "updateCustomer", { code: job.code, repCode: rep });
  return { rep, repName: `ZZ Rep ${rep}`, ...job };
}

/** Links someone to a rep on Setup › Users and roles, as an admin does. */
async function linkRep(page: Page, email: string, repName: string) {
  await page.goto("/setup/users");
  await page
    .getByRole("button", { name: `Preferences for ${email}` })
    .click({ timeout: FIRST_LOAD });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Sales rep" }).click();
  await page.getByRole("option", { name: new RegExp(repName) }).click();
  await dialog.getByRole("button", { name: "Save preferences" }).click();
  await expect(dialog).toBeHidden();
}

test("a star on a list follows the order everywhere, and on the dashboard to delivery", async ({
  browser,
  request,
}) => {
  const { code, orderNo, woNo } = await newJob(request);
  const { page, context } = await someone(browser);
  const star = page.getByRole("button", { name: `Star order ${orderNo}`, exact: true });

  // Nothing starred yet: the panel says what a star does.
  await page.goto("/");
  await expect(page.getByText("Star an order to follow it here")).toBeVisible({
    timeout: FIRST_LOAD,
  });

  // From the order book, by keyboard, without opening the order.
  await page.goto(`/orders?q=${orderNo}`);
  await expect(star).toHaveAttribute("aria-pressed", "false", { timeout: FIRST_LOAD });
  await star.focus();
  await page.keyboard.press("Enter");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/orders\?q=/);
  await expect(page.locator("tr[data-starred]")).toHaveCount(1);

  // The same star on its other rows, and on its own page.
  await page.goto(`/order-lines?customer=${code}`);
  await expect(star).toHaveAttribute("aria-pressed", "true", { timeout: FIRST_LOAD });
  await page.goto(`/production?q=${code}`);
  await expect(
    page.getByRole("button", { name: `Star order ${orderNo}, job ${woNo}` }),
  ).toHaveAttribute("aria-pressed", "true", { timeout: FIRST_LOAD });
  await page.goto(`/despatch/requirements?customer=${code}`);
  await expect(star).toHaveAttribute("aria-pressed", "true", { timeout: FIRST_LOAD });
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("button", { name: "Watching order" })).toBeVisible({
    timeout: FIRST_LOAD,
  });
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("button", { name: "Watching", exact: true })).toBeVisible({
    timeout: FIRST_LOAD,
  });

  // On the dashboard: what, whose, how many, and where it has got to.
  await page.goto("/");
  const line = page.getByTestId("followed-line");
  await expect(line).toHaveCount(1, { timeout: FIRST_LOAD });
  await expect(line).toContainText(`ZZ Print ${code}`);
  await expect(line).toContainText(`PO-${code}`);
  await expect(line).toContainText("1,000");
  await expect(line).toContainText("Waiting for");
  await expect(line).not.toContainText("$");

  // Made and partly shipped, it moves on; the bell says so.
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  const [ready] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  await page.reload();
  await expect(line).toContainText("Ready to ship", { timeout: FIRST_LOAD });
  const { despatchNo } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: ready?.salesOrderLineId, quantity: 400 }],
  });
  await page.reload();
  await expect(line).toContainText("Part shipped: 400 of 1,000", { timeout: FIRST_LOAD });
  await page.getByRole("button", { name: /^Notifications \(\d+ unread\)/ }).click();
  await expect(page.getByRole("list", { name: "Notifications" })).toContainText(
    `Shipped on BOL ${despatchNo}`,
  );
  await page.keyboard.press("Escape");

  // Its row opens the order; the star takes it off, and Undo puts it back.
  await line.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await page.goto("/");
  await expect(line).toHaveCount(1, { timeout: FIRST_LOAD });
  await line.getByRole("button", { name: `Star order ${orderNo}` }).click();
  await expect(page.getByText(`Stopped following order ${orderNo}`)).toBeVisible();
  await expect(line).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(line).toHaveCount(1);
  await context.close();
});

test("starring works on a phone and doesn't open the row", async ({ browser, request }) => {
  const { orderNo } = await newJob(request);
  const { page, context } = await someone(browser, "sales", true);
  await page.goto(`/orders?q=${orderNo}`);
  const star = page.getByRole("button", { name: `Star order ${orderNo}`, exact: true });
  await star.tap({ timeout: FIRST_LOAD });
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/orders\?q=/);
  await context.close();
});

test("a rep narrows production and despatch to their own customers", async ({
  page: admin,
  browser,
  request,
}) => {
  const mine = await repWithOrder(request);
  const other = await repWithOrder(request);
  for (const { woNo } of [mine, other]) {
    await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  }
  const { email, page, context } = await someone(browser);

  // Nobody is a rep until an admin says so.
  await page.goto("/production");
  const rep = page.getByRole("combobox", { name: "Rep" });
  await expect(rep).toHaveText(/Everyone/, { timeout: FIRST_LOAD });
  await rep.click();
  await expect(page.getByRole("option", { name: mine.repName })).toBeVisible();
  await expect(page.getByRole("option", { name: "My customers" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await linkRep(admin, email, mine.repName);

  await page.goto("/production");
  await expect(rep).toBeVisible({ timeout: FIRST_LOAD });
  await rep.click();
  await page.getByRole("option", { name: "My customers" }).click();
  await expect(page).toHaveURL(/[?&]rep=mine/);
  await expect(page.getByTestId("list-count")).toHaveText("1 job");
  await expect(page.getByRole("row").filter({ hasText: String(mine.woNo) })).toBeVisible();

  // Despatch: the same choice, then another rep's, kept through a reload.
  await page.goto("/despatch?rep=mine");
  const rows = page.getByRole("button", { name: /^Star order/ });
  const row = (orderNo: number) =>
    page.getByRole("button", { name: `Star order ${orderNo}`, exact: true });
  await expect(rows).toHaveCount(1, { timeout: FIRST_LOAD });
  await expect(row(mine.orderNo)).toBeVisible();
  await rep.click();
  await page.getByRole("option", { name: other.repName }).click();
  await expect(row(other.orderNo)).toBeVisible();
  await expect(rows).toHaveCount(1);
  await page.reload();
  await expect(rows).toHaveCount(1, { timeout: FIRST_LOAD });
  await expect(page).toHaveURL(new RegExp(`rep=${other.rep}`));

  // With nothing of that rep's starred, Starred only leaves nothing; a star brings it in.
  await row(other.orderNo).click();
  await page.getByRole("button", { name: "Starred only" }).click();
  await expect(rows).toHaveCount(1);
  await page.goto("/despatch?rep=mine&starred=true");
  await expect(page.getByText("None of these is ready to ship")).toBeVisible({
    timeout: FIRST_LOAD,
  });

  // The delivery schedule takes the same filters.
  await page.goto(`/trips/schedule?rep=mine&to=${businessDaysFromToday(12)}`);
  const schedule = page.getByRole("table", { name: "Delivery schedule" });
  await expect(schedule).toContainText(String(mine.orderNo), { timeout: FIRST_LOAD });
  await expect(schedule).not.toContainText(String(other.orderNo));

  // Their dashboard shows their customers' orders, starred or not.
  await page.goto("/");
  await page.getByRole("radio", { name: "My customers" }).click({ timeout: FIRST_LOAD });
  const line = page.getByTestId("followed-line");
  await expect(line).toHaveCount(1);
  await expect(line).toContainText(`PO-${mine.code}`);

  // And they can watch their customers' new orders from now on.
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Notification settings" }).click();
  const settings = page.getByRole("dialog", { name: "Notification settings" });
  const auto = settings.getByRole("switch", {
    name: "Get a new sales order from one of my customers",
  });
  await expect(auto).not.toBeChecked();
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/rpc") && !!r.request().postData()?.includes("setNotificationSettings"),
  );
  await auto.click();
  await saved;
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: mine.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(20),
  });
  const stars = await rpc<{ orderNos: ReadonlyArray<number> }>(page.request, "listStars", null);
  expect(stars.orderNos).toContain(order.orderNo);
  await context.close();
});
