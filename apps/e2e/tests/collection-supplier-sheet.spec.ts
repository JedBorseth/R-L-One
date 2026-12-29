import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { printCount, rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A made-up ZZ supplier with a PO of one line to collect. */
async function supplierWithPo(request: APIRequestContext, description: string) {
  const code = testCode("", 10);
  const name = `ZZ Supplier ${code}`;
  await rpc(request, "createSupplier", { code, name });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "sundry",
      supplierCode: code,
      lines: [
        {
          description,
          quantity: 10,
          unitCode: "EAC",
          price: 1,
          dueOn: businessDaysFromToday(3),
        },
      ],
    },
  );
  const lineId = po.lines[0]?.id;
  if (lineId === undefined) throw new Error("the purchase order has no line");
  return { code, name, poNo: po.poNo, lineId };
}

/**
 * OrderlineBOX's collection trips print a supplier's own collection sheet (SupplierSheet):
 * the collection sheet page prints the whole trip's, or one supplier's picked on the page.
 */
test("a collection trip prints one supplier's own collection sheet", async ({ page, request }) => {
  const first = await supplierWithPo(request, "ZZ first to collect");
  const second = await supplierWithPo(request, "ZZ second to collect");
  const truckCode = testCode("", 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 4,
    maxWeightLb: 5000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createCollectionTrip", {
    tripDate: businessDaysFromToday(3),
    truckCode,
    poLineIds: [first.lineId, second.lineId],
  });

  await stubPrint(page);
  await page.goto(`/trips/collections/${trip.tripNo}/print`);
  // The whole trip's sheet: both suppliers, in calling order.
  const whole = page.getByRole("article", { name: "Collection sheet", exact: true });
  await expect(whole).toContainText("ZZ first to collect", { timeout: 30_000 });
  await expect(whole).toContainText("ZZ second to collect");
  await expect(whole).toContainText("2 calls · 2 lines");

  // The second supplier's own sheet: only what the truck collects from them, still call 2.
  await page.getByRole("combobox", { name: "Sheet for" }).click();
  await page.getByRole("option", { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`supplier=${second.code}`));
  const sheet = page.getByRole("article", { name: `Collection sheet for ${second.name}` });
  await expect(sheet).toContainText(`To collect from ${second.name}.`);
  await expect(sheet.getByRole("cell", { name: `${second.poNo}/1` })).toBeVisible();
  await expect(sheet).not.toContainText("ZZ first to collect");
  await expect(sheet).toContainText("1 call · 1 line");
  await expect(sheet.getByRole("row").nth(1).getByRole("cell").first()).toHaveText("2");
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);

  // Back to the whole trip.
  await page.getByRole("combobox", { name: "Sheet for" }).click();
  await page.getByRole("option", { name: "Whole trip" }).click();
  await expect(whole).toContainText("ZZ first to collect");
  await expect(page).not.toHaveURL(/supplier=/);

  // A link to a supplier the truck no longer calls at says so, and leads back to the trip's.
  await page.goto(`/trips/collections/${trip.tripNo}/print?supplier=ZZNOTONIT`);
  await expect(page.getByText("collects nothing from ZZNOTONIT.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Show the whole trip" }).click();
  await expect(whole).toContainText("2 calls · 2 lines");
  await expect(page).not.toHaveURL(/supplier=/);
});
