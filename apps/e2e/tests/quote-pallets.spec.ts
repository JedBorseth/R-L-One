import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import {
  acquireQuotingSettingsLock,
  newCustomer,
  newQuote,
  openMore,
  openQuote,
  openQuoteTab,
  rpc,
} from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

// The test pins the boxes rate table's pallet and C-flute rows so it knows the numbers: it
// holds the shared quoting settings lock (like quoting-rates.spec.ts) and puts the table back.
test.describe.configure({ mode: "serial" });

const getBoxesRates = async (request: APIRequestContext) =>
  (await rpc<{ readonly rates: Record<string, unknown> }>(request, "getQuotingSetup", null)).rates
    .boxes as Record<string, unknown> | undefined;

let releaseLock: (() => void) | undefined;
let restoreBoxesRates: { readonly value: unknown } | undefined;

test.afterEach(async ({ request }) => {
  try {
    if (restoreBoxesRates !== undefined) {
      const before = restoreBoxesRates.value;
      restoreBoxesRates = undefined;
      await rpc(request, "setQuotingRates", { ratesKey: "boxes", value: before ?? {} });
    }
  } finally {
    releaseLock?.();
    releaseLock = undefined;
  }
});

test("works out the boxes per pallet and per truck, in whole bundles, and a typed quantity wins", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  releaseLock = await acquireQuotingSettingsLock(test.info().project.use.baseURL);
  const before = await getBoxesRates(request);
  restoreBoxesRates = { value: before };
  const allow = (before?.allow ?? {}) as Record<string, unknown>;
  await rpc(request, "setQuotingRates", {
    ratesKey: "boxes",
    value: {
      ...before,
      allow: { ...allow, C: { l: 0.1875, w: 0.1875, d: 0.375, cal: 0.15625 } },
      truckLengthIn: 636,
      truckWidthIn: 98,
      palletsHigh: 1,
      palletWidthIn: 40,
      palletLengthIn: 48,
      palletOverhangIn: 2,
      palletLoadHeightIn: 48,
      bundleQtyFolded: 0,
      bundleQtyFlat: 25,
    },
  });

  // A glued RSC on C flute with a 22 × 43 15/32 blank: knocked down it is 22 × 21, two
  // calipers (5/16 in) thick. 2 × 2 a layer (turned: 42 × 44, 1 in over each side), ⌊48 ÷ 5/16⌋
  // = 153 layers: 612 a pallet. Loaded pallets 42 × 48: 2 across × 15 = 30 a truck, 18,360 boxes.
  const customer = await newCustomer(request);
  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: customer.code,
    title: "ZZ pallet box",
  });
  await rpc(request, "saveQuote", {
    quoteNo: quote.quoteNo,
    inputs: {
      L: 12,
      W: 8.625,
      D: 12.8125,
      flaps: "RSC",
      glueTab: 1.625,
      board: { wall: "SW", flute: "C", grade: "ECT32", liner: "kraft", upgrades: {} },
      machines: { gluing: true },
      freight: { truck: 0, perPallet: 0, orderQty: null },
      columns: { mode: "qty", values: [1000, 5000] },
    },
  });

  await openQuote(page, quote);
  await openMore(page, "Pallets and freight");
  const perPallet = page.getByRole("textbox", { name: "Qty per pallet" });
  await expect(perPallet).toHaveValue("");
  await expect(perPallet).toHaveAttribute("placeholder", "auto 612");

  // The pallet card shows with no truck rate typed.
  const card = page.getByRole("region", { name: "Pallet and truck" });
  // The conclusion only; the layer sums wait behind "How", closed.
  const conclusion = card.locator("b").first();
  await expect(conclusion).toHaveText("612 per pallet");
  const sums = card.getByText(/^Worked out:/);
  await expect(sums).toBeHidden();
  await card.getByText("How", { exact: true }).click();
  await expect(sums).toHaveText(
    "Worked out: 4 per layer (2 × 2 turned) × 153 layers = 612 per pallet",
  );
  await expect(card).toContainText("Ships knocked down 22 × 21 in");
  await expect(card).toContainText("1 in over each side");
  await expect(
    card.getByRole("img", {
      name: "Top view of one layer: 4 boxes (2 × 2 turned) on a 40 × 48 pallet",
    }),
  ).toBeVisible();
  await expect(card).toContainText("Truck: 30 pallets (2 across × 15) · 18,360 boxes");
  const perColumn = card.getByRole("list", { name: "Pallets per quantity" }).getByRole("listitem");
  // ⌈1,000 ÷ 612⌉ = 2 and 1,000 ÷ 18,360 = 0.05; ⌈5,000 ÷ 612⌉ = 9 and 0.27.
  await expect(perColumn).toHaveText([
    "1,000 boxes: 2 pallets, 0.05 truck",
    "5,000 boxes: 9 pallets, 0.27 truck",
  ]);
  // The cost breakdown's Shipping rows.
  await openQuoteTab(page, "Board and costing");
  const palletsRow = page.getByRole("row", { name: /^Pallets \(612 per pallet\)/ });
  await expect(palletsRow.getByRole("cell")).toHaveText(["2", "9"]);
  await openQuoteTab(page, "Quote");

  // A typed quantity wins: 300 a pallet is 9,000 a truck.
  await perPallet.fill("300");
  await expect(card).toContainText("300 per pallet (typed)");
  await expect(card).toContainText("Worked out: 4 per layer (2 × 2 turned) × 153 layers = 612");
  await expect(perColumn).toHaveText([
    "1,000 boxes: 4 pallets, 0.11 truck",
    "5,000 boxes: 17 pallets, 0.56 truck",
  ]);

  // And back to the worked-out quantity.
  await page.getByRole("button", { name: "Use the worked-out 612" }).click();
  await expect(perPallet).toHaveValue("");
  await expect(card).toContainText("= 612 per pallet");
  await expect(card).not.toContainText("(typed)");

  // Bundles: a knocked-down box is not bundled until the quote says. In 25s, 612 rounds down to
  // 600 (24 bundles): ⌈1,000 ÷ 600⌉ = 2 and ⌈5,000 ÷ 600⌉ = 9 pallets, 30 × 600 = 18,000 a truck.
  const bundle = page.getByRole("textbox", { name: "Bundle qty" });
  const bundlesOf = page.getByRole("group", { name: "Bundles of" });
  await expect(bundle).toHaveValue("");
  await expect(bundle).toHaveAttribute("placeholder", "none");
  await bundlesOf.getByRole("button", { name: "25", exact: true }).click();
  await expect(bundle).toHaveValue("25");
  await expect(conclusion.locator("..")).toHaveText("600 per pallet (24 bundles of 25)");
  await expect(card).toContainText(
    "4 per layer (2 × 2 turned) × 153 layers = 612, rounded down to 600 per pallet (24 bundles of 25)",
  );
  await expect(perPallet).toHaveAttribute("placeholder", "auto 600");
  await expect(card).toContainText("Truck: 30 pallets (2 across × 15) · 18,000 boxes");
  await expect(perColumn).toHaveText([
    "1,000 boxes: 2 pallets, 0.06 truck",
    "5,000 boxes: 9 pallets, 0.28 truck",
  ]);

  // A typed bundle: 17 bundles of 35 is 595.
  await bundle.fill("35");
  await expect(card).toContainText("= 612, rounded down to 595 per pallet (17 bundles of 35)");

  // A typed quantity per pallet stays as typed, with a warning when it is not whole bundles.
  await perPallet.fill("610");
  await expect(card).toContainText("610 per pallet (typed)");
  await expect(page.getByText("610 is not a whole number of bundles of 35.")).toBeVisible();
  await perPallet.fill("595");
  await expect(card).toContainText("595 per pallet (typed, 17 bundles of 35)");
  await expect(page.getByText(/not a whole number of bundles/)).toHaveCount(0);
  await page.getByRole("button", { name: "Use the worked-out 595" }).click();

  // No bundles: back to 612.
  await bundlesOf.getByRole("button", { name: "None", exact: true }).click();
  await expect(bundle).toHaveValue("0");
  await expect(card).toContainText("= 612 per pallet");
  await expect(card).not.toContainText("bundles of");
});
