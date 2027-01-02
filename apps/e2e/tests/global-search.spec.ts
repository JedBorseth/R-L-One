import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

/** The ⌘K menu: screens first, then the records `globalSearch` finds. Made-up ZZ records. */

test.use({ storageState: STAFF_STATE });

async function newCustomer(request: APIRequestContext, name: string) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `${name} ${code}` });
  return { code, name: `${name} ${code}` };
}

/** A ZZ customer with an order placed under its own PO number. */
async function newOrder(request: APIRequestContext) {
  const { code, name } = await newCustomer(request, "ZZ Search");
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ search shipper",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 0.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const customerPo = `ZZPO${code}`;
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 0.5,
    dueOn: businessDaysFromToday(15),
    customerPo,
  });
  return { code, name, customerPo, orderNo: created.order.orderNo };
}

test("screens come before records: “produ” opens Production", async ({ page, request }) => {
  const customer = await newCustomer(request, "ZZ Produce");
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);
  // The shortcut closes it and opens it again, now that the page is listening.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(menu).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("produ");

  const first = menu.getByRole("option").first();
  await expect(first).toHaveText("Production");
  await expect(first).toHaveAttribute("aria-selected", "true");

  // The customer is found too, under the screens, and leaves the highlight where it was.
  await expect(
    menu.getByRole("group", { name: "Customers" }).getByRole("option").filter({
      hasText: customer.name,
    }),
  ).toBeVisible();
  await expect(menu.getByRole("group").first()).toHaveAccessibleName("Screens");
  await expect(first).toHaveText("Production");
  await expect(first).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/production$/);
  await expect(menu).toBeHidden();
});

test("finds an order by the customer's PO number, and offers it again as a recent", async ({
  page,
  request,
}) => {
  const { customerPo, orderNo } = await newOrder(request);
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);
  await input.fill(customerPo.toLowerCase());

  // No screen matches, so the first record is highlighted once it arrives.
  const row = menu.getByRole("group", { name: "Sales orders" }).getByRole("option");
  await expect(row).toContainText(String(orderNo));
  await expect(row).toContainText(
    `Ordered ${shownDate(businessToday())} · Due ${shownDate(businessDaysFromToday(15))}`,
  );
  await expect(row).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(menu).toBeHidden();

  await page.goto("/customers");
  await openCommandMenu(page);
  const recent = menu.getByRole("group", { name: "Recent" }).getByRole("option").first();
  await expect(recent).toContainText(String(orderNo));
  await expect(recent).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
});

test("a prefix looks for one kind of record", async ({ page, request }) => {
  const { code, name } = await newOrder(request);
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);

  await input.fill(`customer ${code}`);
  await expect(menu.getByText("Only customers")).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu.getByRole("group", { name: "Customers" })).toContainText(name);
});

// The database offers names at 0.6 likeness or more until the search lowers that to 0.4 for
// itself. "merdian" is 0.545 like "Meridian", so it is found only if the settings the server
// sends reach the search. Server tests can't tell: their database client isn't the worker's.
test("offers a customer whose name is misspelled", async ({ page, request }) => {
  const { name } = await newCustomer(request, "ZZ Meridian Coffee");
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);
  await input.fill("customer merdian");
  await expect(menu.getByRole("group", { name: "Similar names" })).toContainText(name);
});

test("leaves out records the user can't open", async ({ browser, request }) => {
  const { code, customerPo, orderNo } = await newOrder(request);
  // The shop floor sees orders but not customers.
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto("/");
    const { menu, input } = await openCommandMenu(page);
    await input.fill(customerPo);
    await expect(menu.getByRole("group", { name: "Sales orders" })).toContainText(String(orderNo));

    await input.fill(`customer ${code}`);
    await expect(menu.getByText("Nothing matches.")).toBeVisible();
    await expect(menu.getByRole("option")).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("Enter never opens results for text that has changed", async ({ page, request }) => {
  const { code, name } = await newCustomer(request, "ZZ Late");
  await page.goto("/");

  // Holds every search for a longer text back until the test lets it go.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes('"globalSearch"') && body.includes("nosuch")) await held;
    await route.continue();
  });

  const { menu, input } = await openCommandMenu(page);
  await input.fill(code);
  const row = menu.getByRole("option").filter({ hasText: name });
  await expect(row).toHaveAttribute("aria-selected", "true");

  await input.fill(`${code} nosuch`);
  await expect(row).toHaveAttribute("aria-disabled", "true");
  await expect(row).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(page).toHaveURL(/\/$/);

  release();
  // Whatever the new search found (nothing, or similar names) is open to pick again.
  await expect(menu.locator('[aria-disabled="true"]')).toHaveCount(0);
});

test("Enter pressed before the results are in opens the record with that number, not a name", async ({
  page,
  request,
}) => {
  const { name, orderNo } = await newOrder(request);
  let release = () => {};
  let held = Promise.resolve();
  const hold = () => {
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"globalSearch"')) await held;
    await route.continue();
  });
  await page.goto("/");
  const { menu, input } = await openCommandMenu(page);
  const waits = menu.getByText("Opens as soon as it is found");

  // A name is read first, whatever it finds.
  hold();
  await input.fill(name.replace(/\s\S+$/, ""));
  await input.press("Enter");
  release();
  await expect(menu.getByRole("group", { name: "Customers" })).toBeVisible();
  await expect(menu).toBeVisible();

  // Typing on takes the Enter back.
  hold();
  await input.fill(String(orderNo).slice(0, -1));
  await input.press("Enter");
  await expect(waits).toBeVisible();
  await input.press("End");
  await expect(waits).toBeHidden();
  await input.press("Enter");
  await expect(waits).toBeVisible();
  await input.pressSequentially(String(orderNo).slice(-1));
  await expect(waits).toBeHidden();
  release();
  const row = menu.getByRole("group", { name: "Sales orders" }).getByRole("option").first();
  await expect(row).toContainText(String(orderNo));
  await expect(page).toHaveURL(/\/$/);

  // Left alone, it opens the order.
  await input.fill("");
  hold();
  await input.fill(`so ${orderNo}`);
  await input.press("Enter");
  await expect(waits).toBeVisible();
  release();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(menu).toBeHidden();
});
