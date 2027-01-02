import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { pickCustomer } from "./pickers.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/** A finished part (made by a ZZ customer's order) and a bought-in part, both at one new bay. */
async function stockAtOneBay(rpc: Rpc) {
  const location = testCode("FS", 10);
  await rpc.upsertReferenceCode({
    kind: "location",
    code: location,
    description: `ZZ e2e bay ${location}`,
  });

  const code = testCode("C");
  await rpc.createCustomer({ code, name: `ZZ Finished ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ finished stock carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const [finished] = await rpc.listParts({
    customerCode: code,
    kind: "finished",
  });
  if (finished === undefined) throw new Error("the order made no finished part");

  const material = await rpc.createPart({
    kind: "other",
    partNo: testCode("FSM-", 14),
    description: "ZZ e2e bought-in widget",
  });
  for (const part of [finished, material]) {
    await rpc.adjustStock({
      partId: part.id,
      quantityDelta: 40,
      locationCode: location,
      reasonText: "ZZ e2e finished stock",
      confirmSharedStock: true,
    });
  }
  return { code, location, finished: finished.partNo, material: material.partNo };
}

/** Wait for a client-rendered list: nothing is busy any more. */
async function settled(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("a pin saved for the Pallets screen opens Finished stock", async ({ page }) => {
  // Pins are a cookie of screen addresses (nav-pins.ts); the screen kept its address.
  await page.goto("/");
  await page.evaluate(() => {
    const pins = encodeURIComponent(JSON.stringify(["/stock/pallets"]));
    // biome-ignore lint/suspicious/noDocumentCookie: the sidebar keeps its pins in this cookie.
    document.cookie = `rl-one-nav-pins=${pins}; Path=/; SameSite=Lax`;
  });
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Main" });
  const links = nav.getByRole("link");
  await expect(links.nth(0)).toHaveAccessibleName("Dashboard");
  await expect(links.nth(1)).toHaveAccessibleName("Finished stock");
  await links.nth(1).click();
  await expect(page).toHaveURL(/\/stock\/pallets$/);
  await expect(page.getByRole("heading", { name: "Finished stock", level: 1 })).toBeVisible();
});

test("Finished stock lists finished boxes; board and material are one filter away", async ({
  page,
  rpc,
}) => {
  const { location, finished, material } = await stockAtOneBay(rpc);

  await page.goto(`/stock/pallets?location=${location}`);
  await expect(page.getByRole("heading", { name: "Finished stock", level: 1 })).toBeVisible();
  await settled(page);
  const rowOf = (partNo: string) => page.getByRole("row").filter({ hasText: partNo });
  await expect(rowOf(finished)).toBeVisible();
  await expect(rowOf(material)).toHaveCount(0);
  await expect(rowOf(finished).getByRole("button", { name: /^Split pallet/ })).toBeVisible();
  await expect(rowOf(finished).getByRole("button", { name: /^Move pallet/ })).toBeVisible();

  const stock = page.getByRole("combobox", { name: "Stock" });
  await expect(stock).toHaveText("Finished boxes");
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    await stock.click();
    await page.getByRole("option", { name: "Board and material" }).click({ timeout: 2_000 });
    await expect(page).toHaveURL(/stock=material/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await settled(page);
  await expect(rowOf(material)).toBeVisible();
  await expect(rowOf(finished)).toHaveCount(0);

  await stock.click();
  await page.getByRole("option", { name: "All stock" }).click();
  await expect(page).toHaveURL(/stock=all/);
  await settled(page);
  await expect(rowOf(material)).toBeVisible();
  await expect(rowOf(finished)).toBeVisible();

  // A part's own link names the part, so it shows that part's pallets whatever its kind.
  await page.goto(`/stock/locations?q=${material}`);
  await page
    .getByRole("row")
    .filter({ hasText: location })
    .getByRole("link", { name: location })
    .click();
  await expect(page).toHaveURL(/\/stock\/pallets\?/);
  await settled(page);
  await expect(rowOf(material)).toBeVisible();
});

test("Finished stock narrows to a customer and prints the ticked pallets' load tags together", async ({
  page,
  rpc,
}) => {
  const { code, finished } = await stockAtOneBay(rpc);
  const [part] = await rpc.listParts({
    customerCode: code,
    kind: "finished",
  });
  await rpc.adjustStock({
    partId: part?.id,
    quantityDelta: 25,
    reasonText: "ZZ e2e second pallet",
    confirmSharedStock: true,
  });

  await page.goto("/stock/pallets");
  await pickCustomer(page, code);
  await settled(page);
  const rows = page.getByRole("row").filter({ hasText: finished });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(`ZZ Finished ${code}`);
  await page.getByRole("checkbox", { name: "Tick every pallet shown" }).check();
  await page.getByRole("link", { name: "Print 2 load tags" }).click();
  await expect(page).toHaveURL(/\/stock\/load-tags\?pallets=(%22)?\d+(,|%2C)\d+/);
});

test("the forklift driver puts a pallet away by its number", async ({ page, rpc }) => {
  const { location, finished } = await stockAtOneBay(rpc);
  const [pallet] = await rpc.listPallets({
    locationCode: location,
    stockClass: "finished",
  });
  const bay = testCode("FT", 10);
  await rpc.upsertReferenceCode({
    kind: "location",
    code: bay,
    description: `ZZ e2e bay ${bay}`,
  });

  await page.goto("/forklift");
  await page.getByRole("button", { name: "Move a pallet" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Move a pallet" });
  // As a scanner does it: the load tag's number, then Enter.
  await dialog.getByLabel("Pallet number").fill(String(pallet!.id));
  await dialog.getByLabel("Pallet number").press("Enter");
  const found = page.getByRole("dialog", { name: `Move pallet #${pallet!.id}` });
  await expect(found).toContainText(`40 of ${finished}`);
  await expect(found).toContainText(`Now at ${location}`);
  await found.getByPlaceholder("Location code or name").fill(bay);
  await found.getByRole("button", { name: bay }).click();
  // Ready for the next pallet, without closing.
  await expect(dialog.getByRole("status")).toContainText(`Pallet #${pallet!.id} is at ${bay}`);
  await expect(dialog.getByLabel("Pallet number")).toHaveValue("");

  // A location is found however it is typed.
  await page.goto(`/stock/pallets?location=${bay.toLowerCase()}`);
  await expect(page.getByRole("row").filter({ hasText: finished })).toBeVisible();
});

/** Three pallets of a ZZ customer's box on one bay, and an empty bay to move them to. */
async function threePallets(rpc: Rpc) {
  const { code, location } = await stockAtOneBay(rpc);
  const [part] = await rpc.listParts({
    customerCode: code,
    kind: "finished",
  });
  for (const quantityDelta of [25, 30]) {
    await rpc.adjustStock({
      partId: part?.id,
      quantityDelta,
      locationCode: location,
      reasonText: "ZZ e2e more pallets",
    });
  }
  const pallets = await rpc.listPallets({ partId: part?.id });
  const bay = testCode("FT", 10);
  await rpc.upsertReferenceCode({
    kind: "location",
    code: bay,
    description: `ZZ e2e bay ${bay}`,
  });
  /** Where each pallet is now, by location. */
  const whereabouts = async () =>
    (await rpc.listPallets({ partId: part?.id })).map((p) => p.locationCode);
  return { code, location, bay, ids: pallets.map((p) => p.id), whereabouts };
}

test("moves the ticked pallets together, and puts them back with Undo", async ({ page, rpc }) => {
  const { code, location, bay, whereabouts } = await threePallets(rpc);
  await page.goto(`/stock/pallets?customer=${code}`);
  await settled(page);
  await page.getByRole("checkbox", { name: "Tick every pallet shown" }).check({ timeout: 30_000 });
  await page.getByRole("button", { name: "Move 3 pallets" }).click();
  const dialog = page.getByRole("dialog", { name: "Move 3 pallets" });
  await dialog.getByPlaceholder("Location code or name").fill(bay);
  await dialog.getByRole("button", { name: bay }).click();
  await expect(dialog).toBeHidden();
  expect(await whereabouts()).toEqual([bay, bay, bay]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/put back$/)).toBeVisible();
  expect(await whereabouts()).toEqual([location, location, location]);
});

test("says a pallet has moved since it was looked at, and where it is now", async ({
  page,
  rpc,
}) => {
  const { location, bay, ids } = await threePallets(rpc);
  const yard = testCode("FY", 10);
  await rpc.upsertReferenceCode({
    kind: "location",
    code: yard,
    description: `ZZ e2e yard ${yard}`,
  });
  // Found by its number, wherever it is.
  await page.goto(`/stock/pallets?pallet=${ids[0]}`);
  await page.getByRole("button", { name: `Move pallet ${ids[0]}` }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Move pallet #${ids[0]}` });
  await expect(dialog).toContainText(`now at ${location}`);
  // Somebody else takes it to the yard while this is open.
  await rpc.movePallet({ palletId: ids[0], locationCode: yard });

  await dialog.getByPlaceholder("Location code or name").fill(bay);
  await dialog.getByRole("button", { name: bay }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `Pallet #${ids[0]} has moved since you opened it: it is now at ${yard}`,
  );
  const at = async () => (await rpc.listPallets({ palletId: ids[0] }))[0]?.locationCode;
  expect(await at()).toBe(yard);
  // Told where it is, moving it from there goes ahead.
  await dialog.getByRole("button", { name: bay }).click();
  await expect(dialog).toBeHidden();
  expect(await at()).toBe(bay);
});
