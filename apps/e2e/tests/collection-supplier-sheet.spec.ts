import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { sundryPo } from "./office-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { choose, contains, press } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** A PO of one line to collect, from a supplier of its own. */
const toCollect = (rpc: Rpc, description: string) =>
  sundryPo(rpc, "ZZ Supplier", {
    description,
    quantity: 10,
    price: 1,
    dueOn: businessDaysFromToday(3),
  });

/**
 * OrderlineBOX's collection trips print a supplier's own collection sheet (SupplierSheet):
 * the collection sheet page makes the whole trip's PDF, or one supplier's picked on the page.
 */
test("a collection trip prints one supplier's own collection sheet", async ({
  page,
  rpc,
  newTruck,
}) => {
  const first = await toCollect(rpc, "ZZ first to collect");
  const second = await toCollect(rpc, "ZZ second to collect");
  const { truckCode } = await newTruck();
  const { tripNo } = await rpc.createCollectionTrip({
    tripDate: businessDaysFromToday(3),
    truckCode,
    poLineIds: [...first.lineIds, ...second.lineIds],
  });

  await page.goto(`/trips/collections/${tripNo}/print`);
  await expect(page.getByRole("heading", { name: `Collection sheet RT-${tripNo}` })).toBeVisible();
  // The whole trip's sheet: both suppliers, in calling order.
  const whole = await downloadPdf(page);
  expect(whole.pages).toHaveLength(1);
  contains(whole.text, "Collect in this order.", "ZZ first to collect", "ZZ second to collect");
  expect(whole.text.indexOf("ZZ first to collect")).toBeLessThan(
    whole.text.indexOf("ZZ second to collect"),
  );
  expect(whole.text).toContain("2 calls · 2 lines");

  // The second supplier's own sheet: only what the truck collects from them, still call 2.
  await choose(page, "Sheet for", second.supplierName);
  await expect(page).toHaveURL(new RegExp(`supplier=${second.supplierCode}`));
  const sheet = await downloadPdf(page);
  expect(sheet.fileName).toBe(`Collection sheet RT-${tripNo} ${second.supplierName}.pdf`);
  contains(sheet.text, `To collect from ${second.supplierName}.`, `${second.poNo}/1`);
  expect(sheet.text).not.toContain("ZZ first to collect");
  expect(sheet.text).toContain("1 call · 1 line");
  expect(sheet.text).toMatch(new RegExp(`Handed over by\\s*2\\s*${second.supplierName}`));

  // Back to the whole trip.
  await choose(page, "Sheet for", "Whole trip");
  await expect(page).not.toHaveURL(/supplier=/);
  expect((await downloadPdf(page)).text).toContain("ZZ first to collect");

  // A link to a supplier the truck no longer calls at says so, and leads back to the trip's.
  await page.goto(`/trips/collections/${tripNo}/print?supplier=ZZNOTONIT`);
  await expect(page.getByText("collects nothing from ZZNOTONIT.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await press(page, "Show the whole trip");
  await expect(page).not.toHaveURL(/supplier=/);
  expect((await downloadPdf(page)).text).toContain("2 calls · 2 lines");
});
