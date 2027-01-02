import type { Page } from "@playwright/test";
import { signIn } from "./auth.ts";
import { expect, test } from "./fixtures.ts";
import { drawnRow } from "./long-table.ts";
import { holdCalls, loseFirstAnswer } from "./lost-answer.ts";
import { openLoaded, pick, sidebar, supplierNamed } from "./office-helpers.ts";
import { createTestMachine, testCode } from "./print-helpers.ts";
import { newPriceBook, retirePriceBook } from "./quotes-helpers.ts";
import { addCode, closeWith, customerNamed } from "./records.ts";
import { fillIn, isRefused, openDialog, openPage, press, rowWith, says } from "./screen.ts";

const one = <A>(rows: ReadonlyArray<A>, is: (row: A) => boolean) => {
  const row = rows.find(is);
  if (!row) throw new Error("It is not listed");
  return row;
};

test("two people changing different fields of a setup record both keep their change", async ({
  page,
  rpc,
  newTruck,
}) => {
  test.slow();
  const dialog = page.getByRole("dialog");

  // A truck: they change its weight while its spots are being typed here.
  const { truckCode: truck } = await newTruck({ floorSpots: 12, maxWeightLb: 10000 });
  await openLoaded(page, "/setup/transport");
  await press(page, `Edit ${truck}`);
  await dialog.getByLabel("Floor spots").fill("10");
  const saved = one(await rpc.listTrucks({}), (t) => t.code === truck);
  const { name, floorSpots } = saved;
  await rpc.saveTruck({ code: truck, name, floorSpots, maxWeightLb: 8000 });
  await closeWith(dialog, "Save");
  expect(one(await rpc.listTrucks({}), (t) => t.code === truck)).toMatchObject({
    floorSpots: 10,
    maxWeightLb: 8000,
  });

  // A machine's labour rate, and its description here.
  const machine = await createTestMachine(rpc, { description: "ZZ press", labourRate: 10 });
  await openLoaded(page, "/setup/machines");
  const pressRow = await drawnRow(page, machine);
  await press(pressRow, `Edit ${machine}`);
  await dialog.getByLabel("Description").fill("ZZ press, renamed");
  await rpc.updateMachine({ code: machine, labourRate: 47 });
  await closeWith(dialog, "Save machine");
  expect(one(await rpc.listMachines({}), (m) => m.code === machine)).toMatchObject({
    description: "ZZ press, renamed",
    labourRate: 47,
  });

  // A code's own fields.
  const unit = testCode();
  await addCode(rpc, "unit", unit, "ZZ per thousand", { unitType: "quantity", perValue: 1000 });
  await openLoaded(page, "/setup/codes?kind=unit");
  const row = rowWith(page, unit);
  await press(row, "Edit");
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(unit);
  await page.getByLabel("Description").fill("ZZ renamed unit");
  await addCode(rpc, "unit", unit, "ZZ per thousand", { unitType: "quantity", perValue: 500 });
  await press(page, "Save");
  await says(row, "ZZ renamed unit", "priced per 500");
  await press(row, "Retire");
  await expect(row).toHaveCount(0);
});

test("a style's route saved by a colleague is not put back, and odd figures are refused", async ({
  page,
  rpc,
}) => {
  const flute = testCode("", 6);
  await rpc.upsertFlute({ code: flute });
  const machineCode = await createTestMachine(rpc, { description: "ZZ press", setupMinutes: 40 });
  const step = { seq: 10, machineCode, setupMinutes: 40, runSpeed: 1000, operators: 2 };
  const style = await rpc.createStyle({
    styleNo: testCode("", 6),
    fluteCode: flute,
    route: [step],
  });
  const operators = async () => (await rpc.getStyle({ id: style.id })).route[0];
  try {
    await openLoaded(page, `/setup/styles/${style.id}`);
    await press(page, "Edit route");
    const crew = page.getByLabel("Step 1 operators");
    await crew.fill("2.5");
    await press(page, "Save route");
    await expect(page.getByRole("alert").filter({ hasText: /whole number/i })).toBeVisible();
    expect(await operators()).toMatchObject({ operators: 2 });

    await crew.fill("3");
    await rpc.setStyleRoute({ id: style.id, route: [{ ...step, setupMinutes: 61 }] });
    await press(page, "Save route");
    await expect(page.getByText(/Someone else changed this route/)).toBeVisible();
    expect(await operators()).toMatchObject({ operators: 2, setupMinutes: 61 });
  } finally {
    await rpc.updateStyle({ id: style.id, live: false });
  }
});

test("adding a record that is already there says so and changes nothing", async ({ page, rpc }) => {
  test.slow();
  const dialog = page.getByRole("dialog");
  const driver = testCode("D", 8);
  await rpc.saveDriver({ code: driver, name: `ZZ First ${driver}` });
  await openLoaded(page, "/setup/transport");
  await press(page, "New driver");
  await fillIn(dialog, { Code: driver, Name: "ZZ Second" });
  await isRefused(dialog, "Save", driver);
  await rpc.setDriverActive({ code: driver, active: false });

  // A code that was retired says it is, and stays as it was.
  const area = testCode();
  await addCode(rpc, "area", area, "ZZ First");
  await rpc.setReferenceCodeActive({ kind: "area", code: area, active: false });
  await openLoaded(page, "/setup/codes?kind=area");
  await page.getByLabel("Code", { exact: true }).fill(area);
  await page.getByLabel("Description").fill("ZZ Third");
  await press(page, "Save");
  await expect(page.getByText(`${area} is already in this table, retired`)).toBeVisible();
  await page.getByLabel("Include retired").click();
  await expect(rowWith(page, area)).toContainText("ZZ First");

  // The same code in small letters is the same code.
  await page.getByLabel("Code", { exact: true }).fill(area.toLowerCase());
  await page.getByLabel("Description").fill("ZZ Twin");
  await press(page, "Save");
  await expect(page.getByText(`is already in this table as ${area}`)).toBeVisible();
});

test("unsaved setup is not thrown away without asking, and deletes ask first", async ({
  page,
  rpc,
}) => {
  test.slow();
  const zone = testCode("Z", 8);
  const postcode = testCode("", 6);
  await addCode(rpc, "zone", zone, "ZZ zone");
  await rpc.saveDeliveryPostCode({ postcode, allCodes: true, zoneCode: zone });
  try {
    await openLoaded(page, "/setup/freight");
    const dialog = page.getByRole("dialog");
    // Only a pick, nothing typed: Escape still asks.
    await press(page, `Edit ${postcode}`);
    await pick(page, "Colour on the schedules", "Green");
    await page.keyboard.press("Escape");
    const asks = page.getByRole("alertdialog", { name: "Discard changes?" });
    await expect(asks).toBeVisible();
    await press(asks, "Discard");
    await expect(dialog).toBeHidden();

    await press(page, `Delete ${postcode}`);
    const confirm = page.getByRole("alertdialog", { name: `Delete post code ${postcode}?` });
    await press(confirm, "Cancel");
    await expect(page.getByRole("button", { name: `Edit ${postcode}` })).toBeVisible();
    await press(page, `Delete ${postcode}`);
    await press(confirm, "Delete post code");
    await expect(page.getByRole("button", { name: `Edit ${postcode}` })).toHaveCount(0);
  } finally {
    await rpc.deleteDeliveryPostCode({ postcode }).catch(() => undefined);
    await rpc.setReferenceCodeActive({ kind: "zone", code: zone, active: false });
  }

  // A settings page asks before another screen replaces it, and keeps what was typed.
  await openLoaded(page, "/setup/company");
  const phone = page.getByLabel("Phone");
  await expect(phone).toBeVisible();
  await phone.fill("555-0199");
  await sidebar(page).getByRole("link", { name: "Suppliers" }).click();
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await press(leaving, "Stay");
  await expect(phone).toHaveValue("555-0199");
  await sidebar(page).getByRole("link", { name: "Suppliers" }).click();
  await press(leaving, "Leave without saving");
  await expect(page.getByRole("heading", { level: 1, name: "Suppliers" })).toBeVisible();
});

test("a price book saved by a colleague is not put back, and wrong prices are refused", async ({
  page,
  rpc,
}) => {
  test.slow();
  const book = await newPriceBook(rpc);
  const name = book.option.replace(" (CAD)", "");
  try {
    await openLoaded(page, `/setup/board-prices?book=${book.code}`);
    // A minus price is named in the preview, and can't be applied.
    const paste = await openDialog(page, "Paste new prices", `Paste new prices — ${name}`);
    await paste.getByLabel("Paste from Excel").fill("ZZ 32\t-100.00\t95.00");
    await expect(paste.getByRole("alert")).toContainText("below zero");
    await expect(paste.getByRole("button", { name: "Apply and save" })).toBeDisabled();
    await paste.getByLabel("Paste from Excel").fill("");
    await page.keyboard.press("Escape");
    await expect(paste).toBeHidden();

    // They save the first tier while the second is being typed here.
    const second = page.getByRole("textbox", { name: "ZZ 32 10+ MSF" });
    await second.fill("111");
    const theirs = one(await rpc.listPriceBooks({}), (b) => b.code === book.code);
    const [grade] = theirs.body.grades;
    await rpc.upsertPriceBook({
      code: book.code,
      name,
      currency: "CAD",
      effectiveDate: theirs.effectiveDate,
      active: true,
      body: { ...theirs.body, grades: [{ ...grade!, prices: [222, 150] }] },
    });
    const unsaved = page.getByRole("status").filter({ hasText: /Unsaved changes|Someone else/ });
    const save = await openDialog(unsaved, "Save prices", `Save ${name}`);
    await save.getByLabel("Reason").fill("ZZ mine");
    await press(save, "Save prices");
    await expect(page.getByText(/Your prices are still here/)).toBeVisible();
  } finally {
    await retirePriceBook(rpc, book.code);
  }
});

test("a supplier's price rise goes on once when its answer is lost", async ({ page, rpc }) => {
  const code = await supplierNamed(rpc, "ZZ Mill");
  const material = await rpc.createMaterial({ grade: `ZZ ${code} B` });
  const { id } = await rpc.upsertSupplierMaterial({
    materialId: material.id,
    supplierCode: code,
    bands: [{ fromFt2: 0, toFt2: 4999, pricePerMsf: 100 }],
  });
  await openLoaded(page, `/setup/supplier-prices?supplier=${code}`);
  await expect(async () => {
    await page.getByLabel("%", { exact: true }).fill("10");
    await press(page, "Preview");
    await expect(page.getByText(/1 grade of .* will change/)).toBeVisible({ timeout: 5_000 });
  }).toPass();
  await page.getByLabel("Reason").fill("ZZ letter");

  // The server applies it, and its answer never arrives.
  const calls = await loseFirstAnswer(page, "applySupplierPriceChange");
  const apply = page.getByRole("button", { name: "Apply change" });
  await apply.click();
  await expect(page.getByText(/Couldn't reach the server/).first()).toBeVisible();
  expect(calls()).toBe(1);
  await apply.click();
  // The second press gets the first one's answer (docs/saves-once.md).
  await expect(page.getByText(/Changed 1 grade for ZZ Mill/)).toBeVisible();
  const prices = await rpc.listSupplierMaterials({ supplierCode: code });
  expect(prices.find((p) => p.id === id)?.bands[0]?.pricePerMsf).toBeCloseTo(110);
});

test("a setup number that can't be right is refused by its box", async ({ page }) => {
  test.slow();
  await openLoaded(page, "/setup/quoting-rates");
  const divisor = page.getByRole("textbox", { name: "US$ selling divisor" });
  await expect(divisor).toBeVisible();
  const before = await divisor.inputValue();
  await expect(async () => {
    await divisor.fill("1,35");
    await divisor.press("Tab");
    // Not 135, and not put back without a word.
    await expect(divisor).toHaveValue("1,35", { timeout: 1_000 });
    await expect(divisor).toHaveAttribute("aria-invalid", "true", { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await divisor.fill(before);

  await openLoaded(page, "/setup/codes?kind=tax_code");
  await page.getByLabel("Code", { exact: true }).fill(testCode());
  await page.getByLabel("Description").fill("ZZ tax");
  await page.getByLabel("Rate (%)").first().fill("500");
  await press(page, "Save");
  await expect(page.getByText(/100/).first()).toBeVisible();
  await expect(page.getByText(/^Saved /)).toHaveCount(0);

  await openLoaded(page, "/setup/machines");
  const dialog = await openDialog(page, "New machine");
  await fillIn(dialog, {
    Code: testCode("", 6),
    Description: "ZZ too fast",
    "Run speed (/h)": "99999999999",
  });
  await isRefused(dialog, "Add machine", "Check the run speed");
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
});

test("two admins giving one person a role both have it kept, and a removed role shows at once", async ({
  page,
  browser,
  rpc,
}) => {
  test.slow();
  const email = `zz-e2e-roles-${Date.now()}@rlpackaging.ca`;
  const worker = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await worker.newPage();
  await signIn(theirs.request, email, ["sales"]);
  const member = one(await rpc.listStaffMembers(), (m) => m.email === email);
  const dialog = page.getByRole("dialog");
  await openLoaded(page, "/setup/users");
  await press(page, `Edit roles for ${email}`);
  await dialog.getByLabel("Accounts").check();
  await rpc.setStaffRoles({ userId: member.id, roles: ["sales", "purchasing"] });
  await closeWith(dialog, "Save roles");
  const roles = async () =>
    one(await rpc.listStaffMembers(), (m) => m.email === email).roles.toSorted();
  expect(await roles()).toEqual(["accounts", "purchasing", "sales"]);

  // Their open screen says they have no access, not that the server didn't answer.
  await theirs.goto("/orders");
  await expect(theirs.getByRole("heading", { level: 1 })).toBeVisible();
  await rpc.setStaffRoles({ userId: member.id, roles: ["shopfloor"] });
  await theirs.getByRole("link", { name: "Customers", exact: true }).click();
  await expect(theirs.getByText("You don't have access to this screen")).toBeVisible();
  await expect(theirs.getByText(/server didn't answer/)).toHaveCount(0);
  await rpc.setStaffDisabled({ userId: member.id, disabled: true });
  await worker.close();

  // Someone already waiting for their first sign-in keeps the roles they were given.
  const waiting = `zz-e2e-waiting-${Date.now()}@rlpackaging.ca`;
  await rpc.setExpectedStaffRoles({ email: waiting, roles: ["sales"] });
  await press(page, "Add someone");
  await dialog.getByLabel("Email", { exact: true }).fill(waiting);
  await dialog.getByLabel("Read-only").check();
  await isRefused(dialog, "Save roles", waiting);
  await rpc.setExpectedStaffRoles({ email: waiting, roles: [] });
});

test("a comment being typed survives another tab, a slow send and a lost answer", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Comment Customer");
  await openPage(page, `/customers/${code}`, `ZZ Comment Customer ${code}`);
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
  const sending = await holdCalls(page, "addComment");
  await send.click();
  await box.press("End");
  await box.pressSequentially(" and call Bob");
  sending.release();
  await expect(thread.getByTestId("comment")).toHaveCount(1);
  await expect(box).toHaveValue("and call Bob");

  // The answer is lost after it was posted: sending again doesn't post it twice.
  await loseFirstAnswer(page, "addComment");
  await send.click();
  await expect(page.getByText(/Couldn't reach the server/).first()).toBeVisible();
  await expect(box).toHaveValue("and call Bob");
  await send.click();
  await expect(box).toHaveValue("");
  await expect
    .poll(async () => {
      const all = await rpc.listComments({ kind: "customer", key: code });
      return all.map((c) => c.body);
    })
    .toEqual(["ZZ half a thought", "and call Bob"]);
});

test("supplier sheet limits fit a phone, and removing one asks first", async ({ page, rpc }) => {
  const code = await supplierNamed(rpc, "ZZ Board Mill Limited");
  await rpc.saveSupplierSheetLimit({
    supplierCode: code,
    minWidth16ths: 160,
    maxWidth16ths: 1040,
    minLength16ths: 240,
    maxLength16ths: 1920,
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLoaded(page, "/setup/sheet-limits");
    await expect(rowWith(page, code)).toBeVisible();
    await expect(page.getByRole("button", { name: "Change", exact: true }).first()).toBeInViewport({
      ratio: 1,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await page.setViewportSize({ width: 1280, height: 720 });
    const remove = page.getByRole("button", { name: `Remove ZZ Board Mill Limited ${code}` });
    await remove.click();
    const confirm = page.getByRole("alertdialog");
    await press(confirm, "Cancel");
    await expect(remove).toBeVisible();
    await remove.click();
    await press(confirm, "Remove limits");
    await expect(remove).toHaveCount(0);
  } finally {
    await rpc.removeSupplierSheetLimit({ supplierCode: code }).catch(() => undefined);
  }
});

test("screens pinned in two browser tabs are all kept", async ({ page }) => {
  const other = await page.context().newPage();
  const pin = async (tab: Page, screen: string) => {
    const item = sidebar(tab)
      .getByRole("listitem")
      .filter({ has: tab.getByRole("link", { name: screen, exact: true }) });
    await item.hover();
    await press(item, "Pin", { exact: true });
    await expect(item.getByRole("button", { name: "Unpin" })).toBeVisible();
  };
  // The greeting shows once a tab's page runs, so both have read their pins by then.
  for (const tab of [page, other]) {
    await tab.goto("/");
    await expect(tab.getByRole("heading", { level: 1 }).first()).toHaveText(/^Good /);
  }
  await pin(page, "Suppliers");
  await pin(other, "Customers");
  await page.reload();
  const links = sidebar(page).getByRole("link");
  await expect
    .poll(async () => (await links.allTextContents()).slice(1, 3).toSorted())
    .toEqual(["Customers", "Suppliers"]);
});
