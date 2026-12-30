import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { createTestMachine, rpc, testCode } from "./print-helpers.ts";
import { newPriceBook, retirePriceBook } from "./quotes-helpers.ts";

/**
 * What the setup screens must not lose: a colleague's save, what is typed when a dialog or a
 * screen closes, a record that has the code already. The colleague is the same user over the
 * API. Made-up ZZ data only; nothing here changes a setting the plant shares.
 */
test.use({ storageState: STAFF_STATE });

/** The app's calls to the server, with or without the trailing slash. */
const RPC = /\/rpc\/?(\?.*)?$/;

/** Opens a setup screen and waits for its records, which load once the page runs. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

/** The row of a list `is` matches; the staff lists take no payload, not an empty one. */
const find = async <A>(request: APIRequestContext, tag: string, is: (row: A) => boolean) => {
  const rows = await rpc<ReadonlyArray<A>>(request, tag, /Staff/.test(tag) ? null : {});
  const row = rows.find(is);
  if (!row) throw new Error(`${tag} does not list it`);
  return row;
};

test("two people changing different fields of a setup record both keep their change", async ({
  page,
  request,
}) => {
  test.slow();
  const dialog = page.getByRole("dialog");

  // A truck: they change its weight while its spots are being typed here.
  const truck = testCode("T", 8);
  await rpc(request, "saveTruck", {
    code: truck,
    name: `ZZ Truck ${truck}`,
    floorSpots: 12,
    maxWeightLb: 10000,
  });
  await open(page, "/setup/transport");
  await page.getByRole("button", { name: `Edit ${truck}` }).click();
  await dialog.getByLabel("Floor spots").fill("10");
  const saved = await find<Record<string, unknown>>(request, "listTrucks", (t) => t.code === truck);
  await rpc(request, "saveTruck", {
    code: truck,
    name: saved.name,
    floorSpots: saved.floorSpots,
    maxWeightLb: 8000,
  });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  expect(
    await find(request, "listTrucks", (t: { code: string }) => t.code === truck),
  ).toMatchObject({ floorSpots: 10, maxWeightLb: 8000 });
  await rpc(request, "setTruckActive", { code: truck, active: false });

  // A machine's labour rate, and its description here.
  const machine = await createTestMachine(request, { description: "ZZ press", labourRate: 10 });
  await open(page, "/setup/machines");
  await page.getByRole("button", { name: `Edit ${machine}` }).click();
  await dialog.getByLabel("Description").fill("ZZ press, renamed");
  await rpc(request, "updateMachine", { code: machine, labourRate: 47 });
  await dialog.getByRole("button", { name: "Save machine" }).click();
  await expect(dialog).toBeHidden();
  expect(
    await find(request, "listMachines", (m: { code: string }) => m.code === machine),
  ).toMatchObject({ description: "ZZ press, renamed", labourRate: 47 });

  // A code's own fields.
  const unit = testCode();
  await rpc(request, "upsertReferenceCode", {
    kind: "unit",
    code: unit,
    description: "ZZ per thousand",
    attributes: { unitType: "quantity", perValue: 1000 },
  });
  await open(page, "/setup/codes?kind=unit");
  const row = page.getByRole("row").filter({ hasText: unit });
  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(unit);
  await page.getByLabel("Description").fill("ZZ renamed unit");
  await rpc(request, "upsertReferenceCode", {
    kind: "unit",
    code: unit,
    description: "ZZ per thousand",
    attributes: { unitType: "quantity", perValue: 500 },
  });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("ZZ renamed unit");
  await expect(row).toContainText("priced per 500");
  await row.getByRole("button", { name: "Retire" }).click();
  await expect(row).toHaveCount(0);
});

test("a style's route saved by a colleague is not put back, and odd figures are refused", async ({
  page,
  request,
}) => {
  const flute = testCode("", 6);
  await rpc(request, "upsertFlute", { code: flute });
  const press = await createTestMachine(request, { description: "ZZ press", setupMinutes: 40 });
  const step = { seq: 10, machineCode: press, setupMinutes: 40, runSpeed: 1000, operators: 2 };
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: testCode("", 6),
    fluteCode: flute,
    route: [step],
  });
  const operators = async () =>
    (
      await rpc<{ route: ReadonlyArray<{ operators: number; setupMinutes: number }> }>(
        request,
        "getStyle",
        { id: style.id },
      )
    ).route[0];
  try {
    await open(page, `/setup/styles/${style.id}`);
    await page.getByRole("button", { name: "Edit route" }).click();
    const crew = page.getByLabel("Step 1 operators");
    await crew.fill("2.5");
    await page.getByRole("button", { name: "Save route" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /whole number/i })).toBeVisible();
    expect(await operators()).toMatchObject({ operators: 2 });

    await crew.fill("3");
    await rpc(request, "setStyleRoute", { id: style.id, route: [{ ...step, setupMinutes: 61 }] });
    await page.getByRole("button", { name: "Save route" }).click();
    await expect(page.getByText(/Someone else changed this route/)).toBeVisible();
    expect(await operators()).toMatchObject({ operators: 2, setupMinutes: 61 });
  } finally {
    await rpc(request, "updateStyle", { id: style.id, live: false });
  }
});

test("adding a record that is already there says so and changes nothing", async ({
  page,
  request,
}) => {
  test.slow();
  const dialog = page.getByRole("dialog");
  const driver = testCode("D", 8);
  await rpc(request, "saveDriver", { code: driver, name: `ZZ First ${driver}` });
  await open(page, "/setup/transport");
  await page.getByRole("button", { name: "New driver" }).click();
  await dialog.getByLabel("Code").fill(driver);
  await dialog.getByLabel("Name").fill("ZZ Second");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText(driver);
  expect(
    await find(request, "listDrivers", (d: { code: string }) => d.code === driver),
  ).toMatchObject({ name: `ZZ First ${driver}` });
  await rpc(request, "setDriverActive", { code: driver, active: false });

  // A code that was retired says it is, instead of only "Saved".
  const area = testCode();
  await rpc(request, "upsertReferenceCode", { kind: "area", code: area, description: "ZZ First" });
  await rpc(request, "setReferenceCodeActive", { kind: "area", code: area, active: false });
  await open(page, "/setup/codes?kind=area");
  await page.getByLabel("Code", { exact: true }).fill(area);
  await page.getByLabel("Description").fill("ZZ Third");
  await page.getByRole("button", { name: "Save" }).click();
  const retired = page.getByRole("status").filter({ hasText: "it is retired" });
  await expect(retired).toContainText(area);
  await retired.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("row").filter({ hasText: area })).toContainText("ZZ Third");
  await rpc(request, "setReferenceCodeActive", { kind: "area", code: area, active: false });

  // The same code in small letters is the same code.
  await page.getByLabel("Code", { exact: true }).fill(area.toLowerCase());
  await page.getByLabel("Description").fill("ZZ Twin");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`is already in this table as ${area}`)).toBeVisible();
});

test("unsaved setup is not thrown away without asking, and deletes ask first", async ({
  page,
  request,
}) => {
  test.slow();
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await rpc(request, "upsertReferenceCode", { kind: "zone", code: zone, description: "ZZ zone" });
  await rpc(request, "saveDeliveryPostCode", { postcode, allCodes: true, zoneCode: zone });
  try {
    await open(page, "/setup/freight");
    const dialog = page.getByRole("dialog");
    // Only a pick, nothing typed: Escape still asks.
    await page.getByRole("button", { name: `Edit ${postcode}` }).click();
    await choose(page, "Colour on the schedules", "Green");
    await page.keyboard.press("Escape");
    const asks = page.getByRole("alertdialog", { name: "Discard changes?" });
    await expect(asks).toBeVisible();
    await asks.getByRole("button", { name: "Discard" }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: `Delete ${postcode}` }).click();
    const confirm = page.getByRole("alertdialog", { name: `Delete post code ${postcode}?` });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: `Edit ${postcode}` })).toBeVisible();
    await page.getByRole("button", { name: `Delete ${postcode}` }).click();
    await confirm.getByRole("button", { name: "Delete post code" }).click();
    await expect(page.getByRole("button", { name: `Edit ${postcode}` })).toHaveCount(0);
  } finally {
    await rpc(request, "deleteDeliveryPostCode", { postcode }).catch(() => undefined);
    await rpc(request, "setReferenceCodeActive", { kind: "zone", code: zone, active: false });
  }

  // A settings page asks before another screen replaces it, and keeps what was typed.
  await open(page, "/setup/company");
  const phone = page.getByLabel("Phone");
  await expect(phone).toBeVisible();
  await phone.fill("555-0199");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers" })
    .click();
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await leaving.getByRole("button", { name: "Stay" }).click();
  await expect(phone).toHaveValue("555-0199");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Suppliers" })
    .click();
  await leaving.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Suppliers" })).toBeVisible();
});

test("a price book saved by a colleague is not put back, and wrong prices are refused", async ({
  page,
  request,
}) => {
  test.slow();
  const book = await newPriceBook(request);
  const name = book.option.replace(" (CAD)", "");
  try {
    await open(page, `/setup/board-prices?book=${book.code}`);
    // A minus price is named in the preview, and can't be applied.
    await page.getByRole("button", { name: "Paste new prices" }).click();
    const paste = page.getByRole("dialog", { name: `Paste new prices — ${name}` });
    await paste.getByLabel("Paste from Excel").fill("ZZ 32\t-100.00\t95.00");
    await expect(paste.getByRole("alert")).toContainText("below zero");
    await expect(paste.getByRole("button", { name: "Apply and save" })).toBeDisabled();
    await paste.getByLabel("Paste from Excel").fill("");
    await page.keyboard.press("Escape");
    await expect(paste).toBeHidden();

    // They save the first tier while the second is being typed here.
    const second = page.getByRole("textbox", { name: "ZZ 32 10+ MSF" });
    await second.fill("111");
    const theirs = await find<Record<string, unknown> & { body: { grades: Array<object> } }>(
      request,
      "listPriceBooks",
      (b) => b.code === book.code,
    );
    const [grade] = theirs.body.grades;
    await rpc(request, "upsertPriceBook", {
      code: book.code,
      name,
      currency: "CAD",
      effectiveDate: theirs.effectiveDate,
      active: true,
      body: { ...theirs.body, grades: [{ ...grade, prices: [222, 150] }] },
    });
    const unsaved = page.getByRole("status").filter({ hasText: /Unsaved changes|Someone else/ });
    await unsaved.getByRole("button", { name: "Save prices" }).click();
    const save = page.getByRole("dialog", { name: `Save ${name}` });
    await save.getByLabel("Reason").fill("ZZ mine");
    await save.getByRole("button", { name: "Save prices" }).click();
    await expect(page.getByText(/Your prices are still here/)).toBeVisible();
    const after = await find<{ code: string; body: { grades: Array<{ prices: Array<number> }> } }>(
      request,
      "listPriceBooks",
      (b) => b.code === book.code,
    );
    expect(after.body.grades[0]?.prices).toEqual([222, 150]);
  } finally {
    await retirePriceBook(request, book.code);
  }
});

test("a supplier's price rise goes on once when its answer is lost", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Mill ${code}` });
  const material = await rpc<{ id: number }>(request, "createMaterial", { grade: `ZZ ${code} B` });
  const { id } = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: code,
    bands: [{ fromFt2: 0, toFt2: 4999, pricePerMsf: 100 }],
  });
  await open(page, `/setup/supplier-prices?supplier=${code}`);
  await expect(async () => {
    await page.getByLabel("%", { exact: true }).fill("10");
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(page.getByText(/1 grade of .* will change/)).toBeVisible({ timeout: 5_000 });
  }).toPass();
  await page.getByLabel("Reason").fill("ZZ letter");

  // The server applies it, and its answer never arrives.
  let lost = 0;
  await page.route(RPC, async (route) => {
    if (lost === 0 && route.request().postData()?.includes('"applySupplierPriceChange"')) {
      lost += 1;
      await route.fetch();
      await route.abort();
    } else await route.continue();
  });
  const apply = page.getByRole("button", { name: "Apply change" });
  await apply.click();
  await expect(page.getByText(/Couldn't reach the server/).first()).toBeVisible();
  expect(lost).toBe(1);
  await apply.click();
  // The second press gets the first one's answer (docs/saves-once.md).
  await expect(page.getByText(/Changed 1 grade for ZZ Mill/)).toBeVisible();
  const prices = await rpc<
    ReadonlyArray<{ id: number; bands: ReadonlyArray<{ pricePerMsf: number }> }>
  >(request, "listSupplierMaterials", { supplierCode: code });
  expect(prices.find((p) => p.id === id)?.bands[0]?.pricePerMsf).toBeCloseTo(110);
});

test("a setup number that can't be right is refused by its box", async ({ page }) => {
  test.slow();
  await open(page, "/setup/quoting-rates");
  const divisor = page.getByRole("textbox", { name: "US$ selling divisor" });
  await expect(divisor).toBeVisible({ timeout: 30_000 });
  const before = await divisor.inputValue();
  await expect(async () => {
    await divisor.fill("1,35");
    await divisor.press("Tab");
    // Not 135, and not put back without a word.
    await expect(divisor).toHaveValue("1,35", { timeout: 1_000 });
    await expect(divisor).toHaveAttribute("aria-invalid", "true", { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await divisor.fill(before);

  await open(page, "/setup/codes?kind=tax_code");
  await page.getByLabel("Code", { exact: true }).fill(testCode());
  await page.getByLabel("Description").fill("ZZ tax");
  await page.getByLabel("Rate (%)").first().fill("500");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/100/).first()).toBeVisible();
  await expect(page.getByText(/^Saved /)).toHaveCount(0);

  await open(page, "/setup/machines");
  await page.getByRole("button", { name: "New machine" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code").fill(testCode("", 6));
  await dialog.getByLabel("Description").fill("ZZ too fast");
  await dialog.getByLabel("Run speed (/h)").fill("99999999999");
  await dialog.getByRole("button", { name: "Add machine" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Check the run speed");
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
});

test("two admins giving one person a role both have it kept, and a removed role shows at once", async ({
  page,
  request,
  browser,
}) => {
  test.slow();
  const email = `zz-e2e-roles-${Date.now()}@rlpackaging.ca`;
  const worker = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await worker.newPage();
  await signIn(theirs.request, email, ["sales"]);
  const member = await find<{ id: string; email: string; roles: ReadonlyArray<string> }>(
    request,
    "listStaffMembers",
    (m) => m.email === email,
  );
  const dialog = page.getByRole("dialog");
  await open(page, "/setup/users");
  await page.getByRole("button", { name: `Edit roles for ${email}` }).click();
  await dialog.getByLabel("Accounts").check();
  await rpc(request, "setStaffRoles", { userId: member.id, roles: ["sales", "purchasing"] });
  await dialog.getByRole("button", { name: "Save roles" }).click();
  await expect(dialog).toBeHidden();
  const roles = async () =>
    (
      await find<{ email: string; roles: ReadonlyArray<string> }>(
        request,
        "listStaffMembers",
        (m) => m.email === email,
      )
    ).roles.toSorted();
  expect(await roles()).toEqual(["accounts", "purchasing", "sales"]);

  // Their open screen says they have no access, not that the server didn't answer.
  await theirs.goto("/orders");
  await expect(theirs.getByRole("heading", { level: 1 })).toBeVisible();
  await rpc(request, "setStaffRoles", { userId: member.id, roles: ["shopfloor"] });
  await theirs.getByRole("link", { name: "Customers", exact: true }).click();
  await expect(theirs.getByText("You don't have access to this screen")).toBeVisible({
    timeout: 20_000,
  });
  await expect(theirs.getByText(/server didn't answer/)).toHaveCount(0);
  await rpc(request, "setStaffDisabled", { userId: member.id, disabled: true });
  await worker.close();

  // Someone already waiting for their first sign-in keeps the roles they were given.
  const waiting = `zz-e2e-waiting-${Date.now()}@rlpackaging.ca`;
  await rpc(request, "setExpectedStaffRoles", { email: waiting, roles: ["sales"] });
  await page.getByRole("button", { name: "Add someone" }).click();
  await dialog.getByLabel("Email", { exact: true }).fill(waiting);
  await dialog.getByLabel("Read-only").check();
  await dialog.getByRole("button", { name: "Save roles" }).click();
  await expect(dialog.getByRole("alert")).toContainText(waiting);
  expect(
    await find(request, "listExpectedStaff", (e: { email: string }) => e.email === waiting),
  ).toMatchObject({ roles: ["sales"] });
  await rpc(request, "setExpectedStaffRoles", { email: waiting, roles: [] });
});

test("a comment being typed survives another tab, a slow send and a lost answer", async ({
  page,
  request,
}) => {
  const code = testCode("N");
  await rpc(request, "createCustomer", { code, name: "ZZ Comment Customer" });
  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Comment Customer" })).toBeVisible({
    timeout: 30_000,
  });
  const comments = page.getByRole("tab", { name: /^Comments/ });
  await comments.click();
  const thread = page.getByRole("tabpanel", { name: /^Comments/ });
  const box = thread.getByRole("combobox", { name: "Add a comment" });
  const send = thread.getByRole("button", { name: "Comment", exact: true });
  await box.fill("ZZ half a thought");
  await page.getByRole("tab", { name: /^History/ }).click();
  await comments.click();
  await expect(box).toHaveValue("ZZ half a thought");

  // Words typed while it is sending are the next comment, not lost with this one.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let mode: "hold" | "lose" | "pass" = "hold";
  await page.route(RPC, async (route) => {
    if (!route.request().postData()?.includes('"addComment"')) return route.continue();
    if (mode === "hold") await held;
    if (mode !== "lose") return route.continue();
    mode = "pass";
    await route.fetch();
    return route.abort();
  });
  await send.click();
  await box.press("End");
  await box.pressSequentially(" and call Bob");
  release();
  await expect(thread.getByTestId("comment")).toHaveCount(1);
  await expect(box).toHaveValue("and call Bob");

  // The answer is lost after it was posted: sending again doesn't post it twice.
  mode = "lose";
  await send.click();
  await expect(page.getByText(/Couldn't reach the server/).first()).toBeVisible();
  await expect(box).toHaveValue("and call Bob");
  await send.click();
  await expect(box).toHaveValue("");
  await expect
    .poll(async () => {
      const all = await rpc<ReadonlyArray<{ body: string }>>(request, "listComments", {
        kind: "customer",
        key: code,
      });
      return all.map((c) => c.body);
    })
    .toEqual(["ZZ half a thought", "and call Bob"]);
});

test("supplier sheet limits fit a phone, and removing one asks first", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Board Mill Limited ${code}` });
  await rpc(request, "saveSupplierSheetLimit", {
    supplierCode: code,
    minWidth16ths: 160,
    maxWidth16ths: 1040,
    minLength16ths: 240,
    maxLength16ths: 1920,
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/setup/sheet-limits");
    await expect(page.getByRole("row").filter({ hasText: code })).toBeVisible();
    await expect(page.getByRole("button", { name: "Change" }).first()).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await page.setViewportSize({ width: 1280, height: 720 });
    const remove = page.getByRole("button", { name: `Remove ZZ Board Mill Limited ${code}` });
    await remove.click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeVisible();
    await remove.click();
    await confirm.getByRole("button", { name: "Remove limits" }).click();
    await expect(remove).toHaveCount(0);
  } finally {
    await rpc(request, "removeSupplierSheetLimit", { supplierCode: code }).catch(() => undefined);
  }
});

test("screens pinned in two browser tabs are all kept", async ({ page }) => {
  const other = await page.context().newPage();
  const nav = (tab: Page) => tab.getByRole("navigation", { name: "Main" });
  const pin = async (tab: Page, screen: string) => {
    const item = nav(tab)
      .getByRole("listitem")
      .filter({ has: tab.getByRole("link", { name: screen, exact: true }) });
    await item.hover();
    await item.getByRole("button", { name: "Pin", exact: true }).click();
    await expect(item.getByRole("button", { name: "Unpin" })).toBeVisible();
  };
  // The greeting shows once a tab's page runs, so both have read their pins by then.
  for (const tab of [page, other]) {
    await tab.goto("/");
    await expect(tab.getByRole("heading", { level: 1 }).first()).toHaveText(/^Good /, {
      timeout: 30_000,
    });
  }
  await pin(page, "Suppliers");
  await pin(other, "Customers");
  await page.reload();
  const links = nav(page).getByRole("link");
  await expect
    .poll(async () => (await links.allTextContents()).slice(1, 3).toSorted())
    .toEqual(["Customers", "Suppliers"]);
});
