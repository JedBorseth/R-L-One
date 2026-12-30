import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Screens that start from what is set up elsewhere: a user's default stock location (Setup ›
 * Users and roles › Preferences, OrderlineBOX UTLm001), and what a pallet type weighs empty beside a BOL's gross weight. Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

test("starts the stock location from the user's preferences", async ({ page, browser }) => {
  const location = testCode("L");
  await rpc(page.request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: `ZZ Bay ${location}`,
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
  await expect(stock.getByRole("combobox", { name: "Stock location", exact: true })).toContainText(
    `ZZ Bay ${location}`,
  );
  await user.keyboard.press("Escape");
  await expect(stock).toBeHidden();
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
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });

  // With a pallet count, the pallets' weight in pounds (4 x 20 kg).
  await dialog.getByLabel("Pallets", { exact: true }).fill("4");
  await expect(dialog.getByText(`4 ${palletType} pallets weigh 176 lb empty.`)).toBeVisible();
  // The gross weight stays what was typed.
  await expect(dialog.getByLabel("Gross weight (lb)", { exact: true })).toHaveValue("");
});

test("starts a BOL's gross weight from the board's weight until one is typed", async ({ page }) => {
  // 376 x 1022 sixteenths of board at 125 lb per 1,000 ft2: 1.303 lb a box.
  const board = await rpc<{ id: number }>(page.request, "createMaterial", {
    grade: `${testCode()}W`,
    description: "ZZ e2e weighed board",
    lbsPerMsf: 125,
  });
  const sheet = await rpc<{ id: number }>(page.request, "createPart", {
    kind: "board",
    materialId: board.id,
    deckle16ths: 480,
    chop16ths: 1040,
    sheetCost: 1.25,
  });
  await rpc(page.request, "adjustStock", {
    partId: sheet.id,
    quantityDelta: 1000,
    reasonText: "ZZ e2e board",
    confirmSharedStock: true,
  });
  const job = await newJob(page.request, { stockBoardPartId: sheet.id });
  // A job with board takes it before anything is booked to stock.
  await rpc(page.request, "issueMaterial", { woNo: job.woNo, partId: sheet.id, quantity: 1000 });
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
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  const gross = dialog.getByLabel("Gross weight (lb)", { exact: true });

  await expect(gross).toHaveValue("1303");
  await expect(dialog.getByText("Estimated from the board.")).toBeVisible();
  // It follows the quantity, and stops once a weight is typed.
  const quantity = dialog.getByLabel(`Quantity to ship for line ${ref}`);
  await quantity.fill("500");
  await expect(gross).toHaveValue("652");
  await gross.fill("700");
  await quantity.fill("1000");
  await expect(gross).toHaveValue("700");
});
