import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";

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
 * the collection sheet page makes the whole trip's PDF, or one supplier's picked on the page.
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

  await page.goto(`/trips/collections/${trip.tripNo}/print`);
  await expect(
    page.getByRole("heading", { name: `Collection sheet RT-${trip.tripNo}` }),
  ).toBeVisible({
    timeout: 30_000,
  });
  // The whole trip's sheet: both suppliers, in calling order.
  const whole = await downloadPdf(page);
  expect(whole.pages).toHaveLength(1);
  expect(whole.text).toContain("Collect in this order.");
  expect(whole.text).toContain("ZZ first to collect");
  expect(whole.text).toContain("ZZ second to collect");
  expect(whole.text.indexOf("ZZ first to collect")).toBeLessThan(
    whole.text.indexOf("ZZ second to collect"),
  );
  expect(whole.text).toContain("2 calls · 2 lines");

  // The second supplier's own sheet: only what the truck collects from them, still call 2.
  await page.getByRole("combobox", { name: "Sheet for" }).click();
  await page.getByRole("option", { name: second.name }).click();
  await expect(page).toHaveURL(new RegExp(`supplier=${second.code}`));
  const sheet = await downloadPdf(page);
  expect(sheet.fileName).toBe(`Collection sheet RT-${trip.tripNo} ${second.name}.pdf`);
  expect(sheet.text).toContain(`To collect from ${second.name}.`);
  expect(sheet.text).toContain(`${second.poNo}/1`);
  expect(sheet.text).not.toContain("ZZ first to collect");
  expect(sheet.text).toContain("1 call · 1 line");
  expect(sheet.text).toMatch(new RegExp(`Handed over by\\s*2\\s*${second.name}`));

  // Back to the whole trip.
  await page.getByRole("combobox", { name: "Sheet for" }).click();
  await page.getByRole("option", { name: "Whole trip" }).click();
  await expect(page).not.toHaveURL(/supplier=/);
  expect((await downloadPdf(page)).text).toContain("ZZ first to collect");

  // A link to a supplier the truck no longer calls at says so, and leads back to the trip's.
  await page.goto(`/trips/collections/${trip.tripNo}/print?supplier=ZZNOTONIT`);
  await expect(page.getByText("collects nothing from ZZNOTONIT.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Show the whole trip" }).click();
  await expect(page).not.toHaveURL(/supplier=/);
  expect((await downloadPdf(page)).text).toContain("2 calls · 2 lines");
});
