import { expect, type Page, type Request, test } from "@playwright/test";
import { STAFF_STATE, signIn, TEST_EMAIL } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newCustomer, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** Counts the browser's RPC requests that call `tag`. */
function countCalls(page: Page, tag: string) {
  const calls: Request[] = [];
  const isCall = (request: Request) =>
    /\/rpc\/?(\?.*)?$/.test(request.url()) && (request.postData() ?? "").includes(`"${tag}"`);
  page.on("request", (request) => {
    if (isCall(request)) calls.push(request);
  });
  return {
    count: () => calls.length,
    /** Resolves when a response to a call of `tag` arrives. */
    answered: () => page.waitForResponse((response) => isCall(response.request())),
  };
}

test("hovering a sidebar link loads the page's data before the click", async ({ page }) => {
  await page.goto("/suppliers");
  await expect(page.getByRole("heading", { name: "Suppliers", exact: true })).toBeVisible();
  // The supplier list renders in the browser only: once it shows, React has hydrated.
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 15_000 });

  const pageCustomers = countCalls(page, "pageCustomers");
  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", {
    name: "Customers",
  });
  const answered = pageCustomers.answered();
  await link.hover();
  await answered;
  expect(pageCustomers.count()).toBe(1);

  await link.click();
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible();
  // The page used the prefetched list instead of asking again.
  expect(pageCustomers.count()).toBe(1);
});

test("hovering a record link loads the record before the click", async ({ page, request }) => {
  const customer = await newCustomer(request);
  const type = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "crm_task_type",
    code: type,
    description: `ZZ Prefetch ${type}`,
  });
  await rpc(request, "createCrmTask", {
    customerCode: customer.code,
    taskTypeCode: type,
    dueOn: businessDaysFromToday(5),
    notes: `ZZ prefetch ${customer.code}`,
  });

  await page.goto(`/crm?assignedTo=${encodeURIComponent(TEST_EMAIL)}`);
  const row = page.getByRole("row").filter({ hasText: `ZZ prefetch ${customer.code}` });
  const link = row.getByRole("link", { name: customer.code, exact: true });
  await expect(link).toBeVisible({ timeout: 15_000 });

  const getCustomer = countCalls(page, "getCustomer");
  const answered = getCustomer.answered();
  await link.hover();
  await answered;

  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: customer.name })).toBeVisible();
  expect(getCustomer.count()).toBe(1);
});

test("hovering with an expired session stays put; following the link signs in", async ({
  page,
}) => {
  await page.goto("/suppliers");
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 15_000 });

  // The session goes (cookies dropped in this browser only), then a link is hovered.
  await page.context().clearCookies();
  const pageCustomers = countCalls(page, "pageCustomers");
  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", {
    name: "Customers",
  });
  const answered = pageCustomers.answered();
  await link.hover();
  expect((await (await answered).text()).includes("Unauthorized")).toBe(true);

  // The refused prefetch shows nothing and does not leave the page...
  await expect(page).toHaveURL(/\/suppliers$/);
  await expect(page.getByRole("table").first()).toBeVisible();

  // ...but following the link checks the session and goes to sign-in.
  await link.click();
  await expect(page).toHaveURL(/\/sign-in\?redirect=%2Fcustomers/);
});

test("signing out drops what was prefetched", async ({ page }) => {
  // Its own session: signing out revokes it, and the shared one is in use by other tests.
  await signIn(page.request);
  await page.goto("/suppliers");
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 15_000 });

  const pageCustomers = countCalls(page, "pageCustomers");
  const answered = pageCustomers.answered();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Customers" })
    .hover();
  await answered;

  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in/);

  // Signed in again, back to the staff pages without reloading: the customer list is asked
  // for afresh, not served from the registry the last session filled.
  await signIn(page.request);
  await page.goBack();
  await expect(page).toHaveURL(/\/suppliers$/);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Customers" })
    .click();
  await expect(page.getByRole("table").or(page.getByText("No customers yet"))).toBeVisible({
    timeout: 15_000,
  });
  expect(pageCustomers.count()).toBeGreaterThan(1);
});
