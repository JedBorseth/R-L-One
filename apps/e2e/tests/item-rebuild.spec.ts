import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { loseFirstAnswer } from "./lost-answer.ts";
import { boardOnFile, newCustomer, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * "Rebuild from quote" on the item page: an old item is quoted again from what it has, and the
 * quote goes on the same item as its next version. Made-up ZZ data only.
 */

/**
 * An old die cut with one made-up machine step, a live order and 500 in stock, and a correction
 * somebody began as a new version and never approved. Its board is bought from a mill that is not
 * the one whose prices a quote of it takes.
 */
async function oldDieCut(request: APIRequestContext) {
  const { code } = await newCustomer(request);
  const priced = testCode(10);
  await rpc(request, "createSupplier", { code: priced, name: `ZZ Mill ${priced}` });
  const { supplierMaterialId, mill } = await boardOnFile(request, priced);
  const machineCode = `ZZ${testCode(6).slice(-4)}`;
  await rpc(request, "createMachine", {
    code: machineCode,
    description: `ZZ Guillotine ${machineCode}`,
    operators: 1,
    runSpeed: 1000,
    setupMinutes: 10,
    labourRate: 50,
  });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ old die cut tray",
    dieCut: true,
    dieRef: "ZZ-D7",
    joint: "none",
    customerRef: "ZZ-REF 9",
    jobNotes: "ZZ stack face down",
    blankWidth16ths: 20 * 16,
    blankLength16ths: 30 * 16,
    supplierMaterialId,
    route: [{ seq: 10, machineCode }],
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 15 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { line } = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 15,
    dueOn: businessDaysFromToday(10),
  });
  await rpc(request, "adjustStock", {
    partId: line.partId,
    quantityDelta: 500,
    reasonText: "ZZ overrun",
  });
  await rpc(request, "raiseSpecVersion", { specNo, versionReason: "ZZ wrong size" });
  return {
    specNo,
    pending: `${specNo}.1`,
    next: `${specNo}.2`,
    machine: `ZZ Guillotine ${machineCode}`,
    machineCode,
    boughtFrom: `ZZ Mill ${mill}`,
    pricedOn: `ZZ Mill ${priced}`,
  };
}

test("rebuilds an old item from a quote of it, on the same item number", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { specNo, pending, next, machine, machineCode, boughtFrom, pricedOn } =
    await oldDieCut(request);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Rebuild from quote" }).click({ timeout: 15_000 });
  const start = page.getByRole("dialog", { name: `Rebuild item ${specNo}` });
  await expect(start.getByRole("combobox", { name: "Quote it as" })).toHaveText("Die cut");
  // Which version is right is asked, as a later one waits for approval.
  await expect(start).toContainText(`${pending} is a later version nobody has approved`);
  await expect(start.getByRole("button", { name: "Start the quote" })).toBeDisabled();
  await start.getByRole("radio", { name: `${specNo}, live` }).check();
  await start.getByRole("checkbox", { name: `Discard ${pending}: mark it dead` }).check();
  await start.getByRole("button", { name: "Start the quote" }).click();

  // The quote says whose item it is, and what to check.
  await page.waitForURL(/\/quotes\/\d+/);
  const quoteUrl = page.url();
  const notice = page.getByRole("region", { name: "Rebuilds an item" });
  await expect(notice).toContainText(`item ${specNo}`, { timeout: 15_000 });
  await expect(notice.getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert to order" })).toHaveCount(0);

  // What applying it would change is said here, old → new. The old step can stay on the route.
  const changes = notice.getByRole("region", { name: "Would change on the item" });
  await expect(changes).toContainText(`${machine} step: `, { timeout: 15_000 });
  await expect(changes).toContainText("→ none");
  const keep = `Keep ${specNo}'s ${machine} step`;
  await changes.getByRole("button", { name: keep }).click();
  await expect(changes).toContainText(/Kept as on .* step/, { timeout: 15_000 });
  await expect(changes.getByRole("button", { name: keep })).toHaveCount(0);
  await changes.getByRole("button", { name: /^Use the quote's instead/ }).click();
  await expect(changes.getByRole("button", { name: keep })).toBeVisible({ timeout: 15_000 });

  // The item page goes on with it rather than starting another.
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: /^Continue rebuild/ }).click({ timeout: 15_000 });
  await expect(page).toHaveURL(quoteUrl);

  await page.getByRole("button", { name: `Apply to item ${specNo}` }).click({ timeout: 15_000 });
  const apply = page.getByRole("dialog");
  const table = apply.getByRole("region", { name: "Old against new" });
  await expect(table).toContainText(`${next} (new)`, { timeout: 15_000 });
  // It keeps the item's board, and says that is not the mill the quote was priced on.
  await expect(apply.getByRole("combobox", { name: "Board" })).toContainText(boughtFrom);
  await expect(apply.getByRole("note", { name: "Not the board priced" })).toContainText(
    `priced on ${pricedOn}, and this buys from ${boughtFrom}`,
  );
  // The old step a die cut quote does not have is named, and what stays is a tick away.
  await expect(table).toContainText(`${machine} step`);
  await table.getByRole("button", { name: keep }).click();
  await expect(table).toContainText(/Kept as on .* step/, { timeout: 15_000 });
  await expect(table.getByRole("row", { name: /^Die number/ })).toHaveCount(0);
  await table.getByRole("checkbox", { name: /stay the same/ }).check();
  await expect(table.getByRole("row", { name: /^Die number/ })).toContainText("ZZ-D7");
  await expect(table.getByRole("row", { name: /^Job notes/ })).toContainText("ZZ stack face down");
  await expect(table.getByRole("row", { name: /^Price each/ })).toContainText("$15.00");

  // What it sells at is beside what it now costs; well above, nothing needs agreeing to.
  await expect(
    apply.getByRole("table", { name: "Prices against the new cost" }).getByRole("row").nth(1),
  ).toContainText("1,000");
  await expect(apply.getByRole("note", { name: "Below cost" })).toHaveCount(0);

  // The stock is asked about before it can be applied.
  const submit = apply.getByRole("button", { name: `Apply to item ${specNo}` });
  await expect(apply.getByText(`500 in stock on ${specNo}`)).toBeVisible();
  await expect(submit).toBeDisabled();
  await apply.getByRole("radio", { name: "Move it to the new version" }).check();
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  await submit.click();
  await expect(page.getByText(`Item ${next} is rebuilt`)).toBeVisible({ timeout: 15_000 });

  await page.goto(`/specs/${specNo}`);
  await expect(page.getByRole("heading", { name: next })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("item-stock")).toHaveText("500");
  // The step that was kept is on the new version's route.
  const { route } = await rpc<{ route: ReadonlyArray<{ machineCode: string }> }>(
    request,
    "getSpec",
    { specNo },
  );
  expect(route.map((op) => op.machineCode)).toContain(machineCode);
  await expect(page.getByRole("button", { name: "Rebuild from quote" })).toBeVisible();
  // Its order is still there, on the old version until somebody switches it. The last one to go
  // takes the list with it, and what the switch did is still said.
  await expect(page.getByText("Open orders still on an older version")).toBeVisible();
  await page.getByTestId("outdated-lines").getByRole("button", { name: "Switch" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Change item" }).click();
  const switched = page.getByRole("dialog", { name: `Line 1 is now for ${next}` });
  await expect(switched).toContainText("Its job moved with it.", { timeout: 15_000 });
  await switched.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Open orders still on an older version")).toHaveCount(0);
});

test("an old slotted box whose style is keyed by hand stays that style", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const { code } = await newCustomer(request);
  const { supplierMaterialId } = await boardOnFile(request);
  // As the old system's came over: the number is the only thing that says what it is.
  const flute = `ZZ${testCode(6).slice(2)}`;
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  const style = await rpc<{ id: number }>(request, "createStyle", {
    styleNo: "0201",
    fluteCode: flute,
    description: "ZZ keyed by hand",
    manualDimensions: true,
  });
  try {
    const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
      customerCode: code,
      description: "ZZ old carton",
      styleId: style.id,
      joint: "internal",
      length16ths: 20 * 16,
      width16ths: 15 * 16,
      depth16ths: 10 * 16,
      blankWidth16ths: 25 * 16,
      blankLength16ths: 1146,
      supplierMaterialId,
    });
    await rpc(request, "setSpecQtyBreaks", {
      specNo,
      breaks: [{ quantity: 1000, priceEach: 0.05 }],
    });
    await rpc(request, "setSpecStatus", { specNo, status: "approved" });

    await page.goto(`/specs/${specNo}`);
    await page.getByRole("button", { name: "Rebuild from quote" }).click({ timeout: 15_000 });
    const start = page.getByRole("dialog", { name: `Rebuild item ${specNo}` });
    await expect(start.getByRole("combobox", { name: "Quote it as" })).toHaveText("Slotted boxes");
    await start.getByRole("button", { name: "Start the quote" }).click();
    await page.waitForURL(/\/quotes\/\d+/);
    await page.getByRole("button", { name: `Apply to item ${specNo}` }).click({ timeout: 15_000 });
    const apply = page.getByRole("dialog");
    await expect(apply.getByRole("combobox", { name: "Style" })).toHaveText(/^0201 · /);
    const submit = apply.getByRole("button", { name: `Apply to item ${specNo}` });
    // Its old price is below what it now costs: both are said, and agreed to, before it applies.
    const below = apply.getByRole("note", { name: "Below cost" });
    await expect(below).toContainText("$0.05", { timeout: 15_000 });
    await expect(submit).toBeDisabled();
    await below.getByRole("checkbox", { name: "Apply it at these prices anyway" }).check();
    await expect(submit).toBeEnabled({ timeout: 15_000 });
    // The first press saves, but its answer is lost: that is said, and pressing again gives it.
    const calls = await loseFirstAnswer(page, "applyItemRebuild");
    await submit.click();
    await expect(apply.getByText(/may have gone through/)).toBeVisible({ timeout: 15_000 });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByText(`Item ${specNo}.1 is rebuilt`)).toBeVisible({ timeout: 15_000 });
    expect(calls()).toBe(2);
    const { versionNo } = await rpc<{ versionNo: number }>(request, "getSpec", {
      specNo,
    });
    expect(versionNo).toBe(2);
    const rebuilt = await rpc<{ styleId: number }>(request, "getSpec", { specNo, versionNo: 2 });
    const styles = await rpc<ReadonlyArray<{ id: number; styleNo: string }>>(
      request,
      "listStyles",
      {},
    );
    expect(styles.find((st) => st.id === rebuilt.styleId)?.styleNo).toBe("0201");
  } finally {
    await rpc(request, "updateStyle", { id: style.id, live: false });
    await rpc(request, "upsertFlute", { code: flute, active: false });
  }
});
