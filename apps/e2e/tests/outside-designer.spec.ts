import { expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE, signIn } from "./auth.ts";
import { testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Someone outside the company who draws for us (docs/auth.md, "People outside the company"): an
 * admin adds their own address, which can hold the Outside designer role and no other, and they
 * see the design requests we send them and nothing else. Made-up ZZ data only.
 */

test("an admin adds an outside address with the outside role, and it signs in to the design requests", async ({
  page,
  browser,
}) => {
  const email = `zz-e2e-designer-${Date.now()}@zz-outside.example`;
  const outsider = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    await page.goto("/setup/users");
    await expect(page.getByText("Not signed in yet")).toBeVisible();
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Add someone" }).click({ timeout: 2_000 });
      await expect(dialog).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await dialog.getByLabel("Email", { exact: true }).fill(email);
    // An address that isn't the company's is offered the outside role alone.
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await dialog.getByLabel("Outside designer").check();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("row").filter({ hasText: email }).getByText("Outside designer"),
    ).toBeVisible();

    // Now they sign in, and land on the design requests with their role.
    const theirs = await outsider.newPage();
    await signIn(theirs.request, email, []);
    await theirs.goto("/");
    await expect(theirs).toHaveURL(/\/design-requests(\?|$)/);
    await expect(theirs.getByRole("heading", { name: "Design requests", level: 1 })).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await outsider.close();
  }
});

test("a design request goes to the outside designer and back, and they open nothing else", async ({
  browser,
  page: ours,
}) => {
  const title = `ZZ jar tray ${testCode()}`;
  await ours.goto("/design-requests");
  const add = ours.getByRole("dialog", { name: "New design request" });
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    if (!(await add.isVisible())) await ours.getByRole("button", { name: "New request" }).click();
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await add.getByRole("button", { name: "Send request" }).click();
  await expect(add.getByRole("alert")).toContainText("Say what to draw");
  await add.getByLabel("What to draw").fill(title);
  await add.getByLabel("Company").fill("ZZ Jam Co");
  await add.getByLabel("Inside size (L × W × D)").fill("12 x 9 x 4");
  await add.getByRole("button", { name: "Send request" }).click();
  await expect(ours).toHaveURL(/\/design-requests\/\d+$/);
  const requestNo = ours.url().split("/").pop()!;

  const page = await pageAs(browser, ["designer"]);
  // Everything their page asks the server for is theirs to ask.
  const refused: Array<string> = [];
  page.on("response", async (response) => {
    if (!response.url().includes("/rpc")) return;
    const body = await response.text().catch(() => "");
    if (body.includes('"Forbidden"')) refused.push(body);
  });
  try {
    await page.goto("/");
    await expect(page).toHaveURL(/\/design-requests(\?|$)/);
    // No menu and no search: the one page.
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Jump to/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New request" })).toHaveCount(0);
    await page
      .getByRole("row")
      .filter({ hasText: title })
      .getByRole("link", { name: requestNo, exact: true })
      .click({ timeout: 30_000 });
    await expect(page.getByText("12 x 9 x 4")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Ask a question" }).click();
    const ask = page.getByRole("dialog", { name: "Ask a question" });
    await ask.getByLabel("Your question").fill("ZZ which flute?");
    await ask.getByRole("button", { name: "Ask a question" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("On hold");
    await expect(page.getByTestId("comment")).toContainText("ZZ which flute?");

    await page
      .getByLabel("Files to upload")
      .setInputFiles({ name: "ZZ tray.ard", mimeType: "", buffer: Buffer.from("ZZ drawing") });
    await expect(page.getByText("ZZ tray.ard").first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Send for checking" }).click();
    const send = page.getByRole("dialog", { name: "Send for checking" });
    await send.getByLabel("CAD number").fill("ZZ-CAD-7");
    await send.getByRole("button", { name: "Send for checking" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("To check");

    for (const closed of ["/specs", "/tooling/dies", "/quotes", "/customers", "/setup/users"]) {
      await page.goto(closed);
      await expect(page.getByTestId("no-access")).toBeVisible();
    }
    expect(refused).toEqual([]);
  } finally {
    await page.context().close();
  }

  await ours.goto(`/design-requests/${requestNo}`);
  await expect(ours.getByText("ZZ-CAD-7")).toBeVisible({ timeout: 30_000 });
  await ours.getByRole("button", { name: "Mark done" }).click();
  await ours
    .getByRole("dialog", { name: "Mark done" })
    .getByRole("button", { name: "Mark done" })
    .click();
  await expect(ours.getByRole("heading", { level: 1 })).toContainText("Done");
});

test("the warehouse receives and ships without quotes or prices", async ({ browser }) => {
  const page = await pageAs(browser, ["warehouse"]);
  try {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Items", exact: true })).toBeVisible({
      timeout: 30_000,
    });
    for (const hidden of ["Quotes", "Customers", "Invoices", "Customer prices"]) {
      await expect(nav.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
    }
    await page.goto("/quotes");
    await expect(page.getByTestId("no-access")).toBeVisible();
    await page.goto("/stock");
    await expect(page.getByRole("button", { name: "Adjust stock" })).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await page.context().close();
  }
});
