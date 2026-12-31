import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { boardOnFile, newCustomer, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * "Rebuild from quote" on the item page: an old item is quoted again from what it has, and the
 * quote goes on the same item as its next version. Made-up ZZ data only.
 */

/** An old die cut with one made-up machine step, a live order and 500 in stock. */
async function oldDieCut(request: APIRequestContext) {
  const { code } = await newCustomer(request);
  const { supplierMaterialId } = await boardOnFile(request);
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
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { line } = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  await rpc(request, "adjustStock", {
    partId: line.partId,
    quantityDelta: 500,
    reasonText: "ZZ overrun",
  });
  return { specNo, next: `${specNo}.1`, machine: `ZZ Guillotine ${machineCode}` };
}

test("rebuilds an old item from a quote of it, on the same item number", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { specNo, next, machine } = await oldDieCut(request);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Rebuild from quote" }).click({ timeout: 15_000 });
  const start = page.getByRole("dialog", { name: `Rebuild item ${specNo}` });
  await expect(start.getByRole("combobox", { name: "Quote it as" })).toHaveText("Die cut");
  await start.getByRole("button", { name: "Start the quote" }).click();

  // The quote says whose item it is, and what to check.
  await page.waitForURL(/\/quotes\/\d+/);
  const quoteUrl = page.url();
  const notice = page.getByRole("region", { name: "Rebuilds an item" });
  await expect(notice).toContainText(`item ${specNo}`, { timeout: 15_000 });
  await expect(notice.getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert to order" })).toHaveCount(0);

  // The item page goes on with it rather than starting another.
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: /^Continue rebuild/ }).click({ timeout: 15_000 });
  await expect(page).toHaveURL(quoteUrl);

  await page.getByRole("button", { name: `Apply to item ${specNo}` }).click({ timeout: 15_000 });
  const apply = page.getByRole("dialog");
  const table = apply.getByRole("region", { name: "Old against new" });
  await expect(table).toContainText(`${next} (new)`, { timeout: 15_000 });
  // The old step a die cut quote does not have is named, and what stays is a tick away.
  await expect(table).toContainText(`would not have: ${machine} step`);
  await expect(table.getByRole("row", { name: /^Die number/ })).toHaveCount(0);
  await table.getByRole("checkbox", { name: /stay the same/ }).check();
  await expect(table.getByRole("row", { name: /^Die number/ })).toContainText("ZZ-D7");
  await expect(table.getByRole("row", { name: /^Job notes/ })).toContainText("ZZ stack face down");
  await expect(table.getByRole("row", { name: /^Price each/ })).toContainText("$1.50");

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
  await expect(page.getByRole("button", { name: "Rebuild from quote" })).toBeVisible();
  // Its order is still there, on the old version until somebody switches it.
  await expect(page.getByText("Open orders still on an older version")).toBeVisible();
});
