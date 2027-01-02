import { expect, type Rpc, test } from "./fixtures.ts";
import { boughtPart, loaded, newBay, openLoaded, sidebar, stockIn } from "./office-helpers.ts";
import { pickCustomer } from "./pickers.ts";
import { addStock, closeWith, orderedItem } from "./records.ts";
import { choose, isRefused, openDialog, openPage, press, rowWith, says } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** A finished part (made by a ZZ customer's order) and a bought-in part, both at one new bay. */
async function stockAtOneBay(rpc: Rpc) {
  const location = await newBay(rpc);
  const { code, partId, partNo } = await orderedItem(rpc, "ZZ Finished", { quantity: 100 });
  const material = await boughtPart(rpc);
  for (const id of [partId!, material.id]) await stockIn(rpc, location, id, 40);
  return { code, location, partId: partId!, finished: partNo!, material: material.partNo! };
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
  const links = sidebar(page).getByRole("link");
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

  await openPage(page, `/stock/pallets?location=${location}`, "Finished stock");
  await loaded(page);
  const boxes = rowWith(page, finished);
  const widgets = rowWith(page, material);
  await expect(boxes).toBeVisible();
  await expect(widgets).toHaveCount(0);
  await expect(boxes.getByRole("button", { name: /^Split pallet/ })).toBeVisible();
  await expect(boxes.getByRole("button", { name: /^Move pallet/ })).toBeVisible();

  const stock = page.getByRole("combobox", { name: "Stock" });
  await expect(stock).toHaveText("Finished boxes");
  // The page is server-rendered: retry until the click lands after hydration.
  await expect(async () => {
    await stock.click();
    await page.getByRole("option", { name: "Board and material" }).click({ timeout: 2_000 });
    await expect(page).toHaveURL(/stock=material/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await loaded(page);
  await expect(widgets).toBeVisible();
  await expect(boxes).toHaveCount(0);

  await choose(page, "Stock", "All stock");
  await expect(page).toHaveURL(/stock=all/);
  await loaded(page);
  await expect(widgets).toBeVisible();
  await expect(boxes).toBeVisible();

  // A part's own link names the part, so it shows that part's pallets whatever its kind.
  await page.goto(`/stock/locations?q=${material}`);
  await rowWith(page, location).getByRole("link", { name: location }).click();
  await expect(page).toHaveURL(/\/stock\/pallets\?/);
  await loaded(page);
  await expect(widgets).toBeVisible();
});

test("Finished stock narrows to a customer and prints the ticked pallets' load tags together", async ({
  page,
  rpc,
}) => {
  const { code, partId, finished } = await stockAtOneBay(rpc);
  await addStock(rpc, partId, 25);

  await page.goto("/stock/pallets");
  await pickCustomer(page, code);
  await loaded(page);
  const rows = rowWith(page, finished);
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(`ZZ Finished ${code}`);
  await page.getByRole("checkbox", { name: "Tick every pallet shown" }).check();
  await page.getByRole("link", { name: "Print 2 load tags" }).click();
  await expect(page).toHaveURL(/\/stock\/load-tags\?pallets=(%22)?\d+(,|%2C)\d+/);
});

test("the forklift driver puts a pallet away by its number", async ({ page, rpc }) => {
  const { location, finished } = await stockAtOneBay(rpc);
  const [pallet] = await rpc.listPallets({ locationCode: location, stockClass: "finished" });
  const bay = await newBay(rpc);

  await page.goto("/forklift");
  const dialog = await openDialog(page, "Move a pallet", "Move a pallet", { timeout: 30_000 });
  // As a scanner does it: the load tag's number, then Enter.
  await dialog.getByLabel("Pallet number").fill(String(pallet!.id));
  await dialog.getByLabel("Pallet number").press("Enter");
  const found = page.getByRole("dialog", { name: `Move pallet #${pallet!.id}` });
  await says(found, `40 of ${finished}`, `Now at ${location}`);
  await found.getByPlaceholder("Location code or name").fill(bay);
  await press(found, bay);
  // Ready for the next pallet, without closing.
  await expect(dialog.getByRole("status")).toContainText(`Pallet #${pallet!.id} is at ${bay}`);
  await expect(dialog.getByLabel("Pallet number")).toHaveValue("");

  // A location is found however it is typed.
  await page.goto(`/stock/pallets?location=${bay.toLowerCase()}`);
  await expect(rowWith(page, finished)).toBeVisible();
});

/** Three pallets of a ZZ customer's box on one bay, and an empty bay to move them to. */
async function threePallets(rpc: Rpc) {
  const { code, location, partId } = await stockAtOneBay(rpc);
  for (const quantity of [25, 30]) await stockIn(rpc, location, partId, quantity);
  const pallets = await rpc.listPallets({ partId });
  const bay = await newBay(rpc);
  /** Where each pallet is now, by location. */
  const whereabouts = async () => (await rpc.listPallets({ partId })).map((p) => p.locationCode);
  return { code, location, bay, ids: pallets.map((p) => p.id), whereabouts };
}

test("moves the ticked pallets together, and puts them back with Undo", async ({ page, rpc }) => {
  const { code, location, bay, whereabouts } = await threePallets(rpc);
  await openLoaded(page, `/stock/pallets?customer=${code}`);
  await page.getByRole("checkbox", { name: "Tick every pallet shown" }).check({ timeout: 30_000 });
  const dialog = await openDialog(page, "Move 3 pallets", "Move 3 pallets");
  await dialog.getByPlaceholder("Location code or name").fill(bay);
  await closeWith(dialog, bay);
  expect(await whereabouts()).toEqual([bay, bay, bay]);
  await press(page, "Undo");
  await expect(page.getByText(/put back$/)).toBeVisible();
  expect(await whereabouts()).toEqual([location, location, location]);
});

test("says a pallet has moved since it was looked at, and where it is now", async ({
  page,
  rpc,
}) => {
  const { location, bay, ids } = await threePallets(rpc);
  const yard = await newBay(rpc);
  // Found by its number, wherever it is.
  await page.goto(`/stock/pallets?pallet=${ids[0]}`);
  const dialog = await openDialog(page, `Move pallet ${ids[0]}`, `Move pallet #${ids[0]}`, {
    timeout: 30_000,
  });
  await expect(dialog).toContainText(`now at ${location}`);
  // Somebody else takes it to the yard while this is open.
  await rpc.movePallet({ palletId: ids[0], locationCode: yard });

  await dialog.getByPlaceholder("Location code or name").fill(bay);
  await isRefused(
    dialog,
    bay,
    `Pallet #${ids[0]} has moved since you opened it: it is now at ${yard}`,
  );
  const at = async () => (await rpc.listPallets({ palletId: ids[0] }))[0]?.locationCode;
  expect(await at()).toBe(yard);
  // Told where it is, moving it from there goes ahead.
  await closeWith(dialog, bay);
  expect(await at()).toBe(bay);
});
