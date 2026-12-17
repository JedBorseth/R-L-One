import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Screens that start from what is set up elsewhere: a user's default stock location and
 * sales coordinator (Setup › Users and roles › Preferences, OrderlineBOX UTLm001), and what a
 * pallet type weighs empty beside a BOL's gross weight. Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

test("starts the stock location and sales coordinator from the user's preferences", async ({
  page,
  browser,
}) => {
  const location = testCode("L");
  const coordinator = testCode("S");
  await rpc(page.request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: `ZZ Bay ${location}`,
  });
  await rpc(page.request, "upsertReferenceCode", {
    kind: "sales_coordinator",
    code: coordinator,
    description: `ZZ Coordinator ${coordinator}`,
  });
  const { woNo } = await newJob(page.request);

  // A user of their own, so no other test sees these preferences.
  const email = `zz-e2e-defaults-${Date.now()}@rlpackaging.ca`;
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const user = await context.newPage();
  await signIn(user.request, email, ["admin"]);
  const staff = await rpc<ReadonlyArray<{ id: string; email: string }>>(
    page.request,
    "listStaffMembers",
    null,
  );
  const userId = staff.find((s) => s.email === email)?.id;
  if (!userId) throw new Error(`${email} is not listed`);
  await rpc(page.request, "setStaffPreferences", {
    userId,
    defaultLocationCode: location,
    salesCoordinatorCode: coordinator,
    printImmediately: false,
    listPageSize: 10,
    accessHours: null,
  });

  // Lists load their number of rows at a time (OrderlineBOX "Max Search Results"): here as many
  // tens as fill the window, not the standard 50, which would be every one of these.
  const tag = testCode("R");
  for (let from = 0; from < 45; from += 15) {
    await Promise.all(
      Array.from({ length: 15 }, (_, k) =>
        rpc(page.request, "createSupplier", {
          code: testCode(),
          name: `ZZ Rows ${tag} ${from + k}`,
        }),
      ),
    );
  }
  await user.goto(`/suppliers?q=${tag}`);
  await expect(user.getByTestId("list-count")).toHaveText(/^First [1-4]0 of 45 suppliers$/, {
    timeout: 30_000,
  });

  // Booking to stock starts at their location.
  await user.goto(`/production/${woNo}`);
  await expect(user.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await user.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = user.getByRole("dialog");
  await expect(stock.getByRole("heading", { name: "Book to stock" })).toBeVisible();
  await expect(stock.getByRole("combobox", { name: "Location", exact: true })).toContainText(
    `ZZ Bay ${location}`,
  );
  await user.keyboard.press("Escape");
  await expect(stock).toBeHidden();

  // A new customer starts with their sales coordinator.
  await user.goto("/customers");
  await user.getByRole("button", { name: "New customer" }).click();
  const dialog = user.getByRole("dialog", { name: "New customer" });
  const field = dialog.getByRole("combobox", { name: "Sales coordinator", exact: true });
  await expect(field).toContainText(`ZZ Coordinator ${coordinator}`);
  const code = testCode();
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Coordinated Prospect");
  await dialog.getByRole("combobox", { name: "Type", exact: true }).click();
  await user.getByRole("option", { name: "Prospect", exact: true }).click();
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await expect(user).toHaveURL(new RegExp(`/customers/${code}$`));
  const created = await rpc<{ salesCoordinatorCode: string | null }>(page.request, "getCustomer", {
    code,
  });
  expect(created.salesCoordinatorCode).toBe(coordinator);
  await context.close();
});

test("says what a BOL's empty pallets weigh beside its gross weight", async ({ page }) => {
  const palletType = testCode("P");
  await rpc(page.request, "upsertReferenceCode", {
    kind: "pallet_type",
    code: palletType,
    description: "ZZ e2e pallet",
    attributes: { weightKg: 20 },
  });
  const job = await newJob(page.request, { palletTypeCode: palletType });
  await rpc(page.request, "bookToStock", { woNo: job.woNo, quantity: 1000 });
  const [line] = await rpc<ReadonlyArray<{ orderNo: number; lineNo: number }>>(
    page.request,
    "listDespatchableLines",
    { customerCode: job.code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const ref = `${line.orderNo}/${line.lineNo}`;

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(job.code);
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Create despatch…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });

  // No pallet count, no hint; with one, the pallets' weight in pounds (4 x 20 kg).
  await expect(dialog.getByText(/pallets? weighs? .* lb empty/)).toHaveCount(0);
  await dialog.getByLabel("Pallets", { exact: true }).fill("4");
  await expect(dialog.getByText(`4 ${palletType} pallets weigh 176 lb empty.`)).toBeVisible();
  // The gross weight stays what was typed.
  await expect(dialog.getByLabel("Gross weight (lb)", { exact: true })).toHaveValue("");
});
