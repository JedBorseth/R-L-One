import { expect, test } from "./fixtures.ts";
import { openJob, openOnJob } from "./jobs.ts";
import { makeMany, newBay, sheetOf, signedInAs } from "./office-helpers.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { addCode, addStock } from "./records.ts";
import { createShipment, readyToShip, toShipOf } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

test("starts the stock location from the user's preferences", async ({ browser, rpc }) => {
  const location = await newBay(rpc);
  const { woNo } = await newJob(rpc);

  // A user of their own, so no other test sees these preferences.
  const email = `zz-e2e-defaults-${Date.now()}@rlpackaging.ca`;
  const user = await signedInAs(browser, email, ["admin"]);
  const staff = await rpc.listStaffMembers();
  const userId = staff.find((s) => s.email === email)?.id;
  if (!userId) throw new Error(`${email} is not listed`);
  await rpc.setStaffPreferences({
    userId,
    defaultLocationCode: location,
    printImmediately: false,
    listPageSize: 10,
    accessHours: null,
  });

  // Lists load their number of rows at a time (OrderlineBOX "Max Search Results"): here as many
  // tens as fill the window, not the standard 50, which would be every one of these.
  const tag = testCode("R");
  await makeMany(45, (i) => rpc.createSupplier({ code: testCode(), name: `ZZ Rows ${tag} ${i}` }));
  await user.goto(`/suppliers?q=${tag}`);
  await expect(user.getByTestId("list-count")).toHaveText(/^First [1-4]0 of 45 suppliers$/);

  // Booking to stock starts at their location.
  await openJob(user, woNo);
  const stock = await openOnJob(user, "Book to stock");
  await expect(stock.getByRole("combobox", { name: "Stock location", exact: true })).toContainText(
    `ZZ e2e bay ${location}`,
  );
  await user.keyboard.press("Escape");
  await expect(stock).toBeHidden();
  await user.context().close();
});

test("says what a BOL's empty pallets weigh beside its gross weight", async ({ page, rpc }) => {
  const palletType = testCode("P");
  await addCode(rpc, "pallet_type", palletType, "ZZ e2e pallet", { weightKg: 20 });
  const { code, ref } = await readyToShip(rpc, 1000, { palletTypeCode: palletType });
  const dialog = await createShipment(page, code, ref);

  // With a pallet count, the pallets' weight in pounds (4 x 20 kg).
  await dialog.getByLabel("Pallets", { exact: true }).fill("4");
  await expect(dialog.getByText(`4 ${palletType} pallets weigh 176 lb empty.`)).toBeVisible();
  // The gross weight stays what was typed.
  await expect(dialog.getByLabel("Gross weight (lb)", { exact: true })).toHaveValue("");
});

test("starts a BOL's gross weight from the board's weight until one is typed", async ({
  page,
  rpc,
}) => {
  // 376 x 1022 sixteenths of board at 125 lb per 1,000 ft2: 1.303 lb a box.
  const board = await rpc.createMaterial({
    grade: `${testCode()}W`,
    description: "ZZ e2e weighed board",
    lbsPerMsf: 125,
  });
  const sheet = await sheetOf(rpc, board.id, { chop16ths: 1040 });
  await addStock(rpc, sheet.id, 1000);
  const { woNo, code, ref } = await newJob(rpc, { stockBoardPartId: sheet.id });
  // A job with board takes it before anything is booked to stock.
  await rpc.issueMaterial({ woNo, partId: sheet.id, quantity: 1000 });
  await rpc.bookToStock({ woNo, quantity: 1000 });
  const dialog = await createShipment(page, code, ref);
  const gross = dialog.getByLabel("Gross weight (lb)", { exact: true });

  await expect(gross).toHaveValue("1303");
  await expect(dialog.getByText("Estimated from the board.")).toBeVisible();
  // It follows the quantity, and stops once a weight is typed.
  const quantity = toShipOf(dialog, ref);
  await quantity.fill("500");
  await expect(gross).toHaveValue("652");
  await gross.fill("700");
  await quantity.fill("1000");
  await expect(gross).toHaveValue("700");
});
