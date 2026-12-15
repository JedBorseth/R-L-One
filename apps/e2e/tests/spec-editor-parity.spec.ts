import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The spec editor's OrderlineBOX fields (PCKt001): delivery address, contact, classification,
 * price unit, trims and scores, hand holes and packing on the edit sheet; an additional
 * charge's amount per quantity break; and a kit's bought-in part costed per break from its
 * minimum order and set-up. Made-up ZZ data only. The sizes and scores are the quoting
 * engine's score layout for an 18 5/16 x 12 1/2 x 10 1/2 RSC.
 */
test.use({ storageState: STAFF_STATE });

interface SpecDetail {
  readonly specNo: string;
  readonly deliveryAddressId: number | null;
  readonly contactId: number | null;
  readonly classificationCode: string | null;
  readonly priceUnitCode: string;
  readonly trimDeckle16ths: number;
  readonly millScores16ths: ReadonlyArray<number>;
  readonly crossScores16ths: ReadonlyArray<number>;
  readonly handHoles: string;
  readonly palletQty: number;
  readonly palletQtyFixed: boolean;
  readonly labelsPerPallet: number;
  readonly straps: number;
  readonly maxPalletHeight16ths: number;
  readonly shrinkWrap: boolean;
  readonly shroud: string;
}

async function newItem(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Item fields ${code}` });
  const address = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: `ZZ Dock ${code}`,
  });
  const contact = await rpc<{ id: number }>(request, "createContact", {
    customerCode: code,
    forename: "Zed",
    surname: `ZZBuyer${code}`,
  });
  const classification = `ZZC${code.slice(-5)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "classification",
    code: classification,
    description: "ZZ cartons",
    attributes: { marginFromPct: 20, marginToPct: 30 },
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ RSC ${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 377,
    blankLength16ths: 1022,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 2 },
      { quantity: 1000, priceEach: 1.5 },
    ],
  });
  return { code, specNo: spec.specNo, address, contact, classification };
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("sets an item's delivery, codes, trims, scores, hand holes and packing on screen", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code, specNo, address, contact, classification } = await newItem(request);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await choose(page, "Deliver to", `1 · ZZ Dock ${code}`);
  await choose(page, "Contact", `Zed ZZBuyer${code}`);
  await choose(page, "Classification", `${classification} · ZZ cartons`);
  await choose(page, "Selling price unit", "THO · Per thousand");
  await sheet.getByLabel("Trim across, deckle (in)").fill("1");
  await sheet.getByLabel("Trim along, chop (in)").fill("1");
  // Scores divide the blank, so they must add up to it.
  await sheet.getByLabel("Mill scores (in)").fill("6 3/8, 10 7/8, 6 3/8");
  await sheet.getByLabel("Cross scores (in)").fill("1 5/8, 12 11/16, 18 1/2, 12 11/16, 18 3/8");
  await choose(page, "Hand holes", "Slits");
  await sheet.getByLabel("Quantity per pallet").fill("300");
  await sheet.getByLabel("Fixed pallet quantity").check();
  await sheet.getByLabel("Labels per pallet").fill("2");
  await sheet.getByLabel("Straps").fill("4");
  await sheet.getByLabel("Max pallet height (in)").fill("60");
  await sheet.getByLabel("Shrink wrap").check();
  await choose(page, "Shroud", "Base and top");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByRole("alert")).toContainText("The mill scores add up to 23.625");
  await sheet.getByLabel("Mill scores (in)").fill("6 3/8, 10 7/8, 6 5/16");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  await expect(page.getByText(/^Mill scores 6\.375 – 10\.875 – 6\.3125″/)).toBeVisible();
  await expect(page.getByText("Slits", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "fixed quantity · 2 labels · 4 straps · max 60″ high · shrink wrap · base and top shroud",
    ),
  ).toBeVisible();
  await expect(page.getByText(classification, { exact: true })).toBeVisible();
  const saved = await rpc<SpecDetail>(request, "getSpec", { specNo });
  expect(saved).toMatchObject({
    deliveryAddressId: address.id,
    contactId: contact.id,
    classificationCode: classification,
    priceUnitCode: "THO",
    trimDeckle16ths: 16,
    millScores16ths: [102, 174, 101],
    crossScores16ths: [26, 203, 296, 203, 294],
    handHoles: "slits",
    palletQty: 300,
    palletQtyFixed: true,
    labelsPerPallet: 2,
    straps: 4,
    maxPalletHeight16ths: 960,
    shrinkWrap: true,
    shroud: "both",
  });
});

test("charges an additional charge by quantity break", async ({ page, request }) => {
  test.setTimeout(60_000);
  const { specNo } = await newItem(request);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit charges" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add charge" }).click();
  await dialog.getByLabel("Charge 1 description").fill("ZZ packing");
  await dialog.getByLabel("Charge 1 price").fill("0.08");
  await dialog.getByLabel("Charge 1 at 500").fill("0.06");
  await dialog.getByLabel("Charge 1 at 1,000").fill("0.05");
  await dialog.getByRole("button", { name: "Save charges" }).click();
  await expect(dialog).toBeHidden();

  const charges = page.locator("section").filter({ hasText: "Additional charges" });
  await expect(charges).toContainText("ZZ packing");
  await expect(charges).toContainText("500+ $0.06 · 1,000+ $0.05");
  const saved = await rpc<{
    charges: ReadonlyArray<{ amounts: ReadonlyArray<{ quantity: number; amount: number }> }>;
  }>(request, "getSpec", { specNo });
  expect(saved.charges[0]!.amounts).toEqual([
    { quantity: 500, amount: 0.06 },
    { quantity: 1000, amount: 0.05 },
  ]);
});

test("costs a kit's bought-in part per break from its minimum order and set-up", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Kit costs ${code}` });
  const kit = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ insert kit",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: kit.specNo,
    breaks: [
      { quantity: 100, priceEach: 9 },
      { quantity: 1000, priceEach: 4 },
    ],
  });
  const partNo = `ZZ-INSERT-${code}`;
  await rpc(request, "createPart", { kind: "other", partNo, description: "ZZ insert" });

  await page.goto(`/specs/${kit.specNo}`);
  const panel = page.locator("section").filter({ hasText: "Kit components" });
  await panel.getByRole("button", { name: "Add components" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove component 1" }).click();
  await dialog.getByRole("button", { name: "Add bought-in part" }).click();
  await dialog.getByRole("combobox").filter({ hasText: "Choose bought-in part 1" }).click();
  await page
    .getByPlaceholder(/Search/)
    .last()
    .fill(partNo);
  await page.getByRole("option", { name: partNo }).click();
  await dialog.getByRole("spinbutton", { name: "Component 1 per kit" }).fill("2");
  await dialog.getByRole("spinbutton", { name: "Component 1 cost each" }).fill("0.25");
  await dialog.getByRole("spinbutton", { name: "Component 1 minimum order" }).fill("500");
  await dialog.getByRole("spinbutton", { name: "Component 1 set-up" }).fill("20");
  await dialog.getByRole("button", { name: "Save components" }).click();
  await expect(dialog).toBeHidden();

  const row = panel.getByRole("table", { name: "Components" }).getByRole("row");
  await expect(row.filter({ hasText: partNo })).toContainText("min. 500");
  await expect(row.filter({ hasText: partNo })).toContainText("$20.00 set-up");
  // 100 kits need 200 but buy the minimum of 500: (500 x 0.25 + 20) / 100 = 1.45.
  // 1,000 kits buy 2,000: (2,000 x 0.25 + 20) / 1,000 = 0.52.
  const costs = panel.getByRole("table", { name: "Kit cost" }).getByRole("row");
  await expect(costs.filter({ hasText: /^100/ })).toContainText("$1.45");
  await expect(costs.filter({ hasText: /^1,000/ })).toContainText("$0.52");
});
