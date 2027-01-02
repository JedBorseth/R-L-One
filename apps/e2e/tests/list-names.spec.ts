import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { tableFaults } from "./one-line.ts";
import { createTestMachine, newJob, testCode } from "./print-helpers.ts";
import { addCode, CARTON, orderItem, priceAndApprove } from "./records.ts";

/**
 * The name in the row holding `text`: whether it can be read whole, in its column or, cut short, in
 * the tooltip; how much of it shows; and how far its list scrolls.
 */
const nameIn = async (page: Page, text: string, name: string) => {
  const cell = page
    .getByRole("row")
    .filter({ hasText: text })
    .first()
    .locator("[data-name]")
    .first();
  // The tooltip of text cut short is made as it is pointed at.
  await cell.hover();
  return cell.evaluate((el, whole) => {
    const box = el.closest("[data-fit]") as HTMLElement;
    const cut = el.scrollWidth > el.clientWidth + 1;
    return {
      whole: !cut || (el.closest("[title]")?.getAttribute("title") ?? "").includes(whole),
      enough: el.clientWidth >= 90,
      scroll: Math.max(0, box.scrollWidth - box.clientWidth - 1),
    };
  }, name);
};
const READS = { whole: true, enough: true, scroll: 0 };

/** A list too wide for a laptop cuts a customer's name last, and wraps a row for it only then. */
test("the delivery schedule shows who an order is for and where it goes, a line each", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  // A day of its own: every test's jobs are due in 10 days, and their rows would set the widths.
  const due = businessDaysFromToday(167);
  const { code, specNo } = await newJob(rpc);
  const name = `ZZ Northfield Organic Produce ${code}`;
  await rpc.updateCustomer({ code, name });
  const { line } = await rpc.createOrderFromSpec({
    specNo,
    quantity: 12_500,
    price: 1.5,
    dueOn: due,
    customerPo: `PO-${code}-R2`,
  });
  // As wide as a row gets: the job has been on a machine, whose code is never cut.
  const machineCode = await createTestMachine(rpc, { description: "ZZ test press" });
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await addCode(rpc, "operator", operatorCode, `ZZ Operator ${code}`);
  const step = await rpc.addJobOperation({ woNo: line.worksOrderNo, seq: 10, machineCode });
  await rpc.bookProduction({
    operationId: step.id,
    goodQty: 500,
    operatorCode,
    completeOperation: false,
  });
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const names = page.getByRole("row").filter({ hasText: name }).locator("[data-name]");
    await expect(names).toHaveCount(2);
    await expect(names.first().locator("xpath=ancestor::tr")).toContainText(machineCode);
    await expect.poll(() => nameIn(page, name, name)).toEqual(READS);
    expect(await tableFaults(page)).toEqual([]);
  }
});

/** What a wide window shows more of is columns, and they never take the room of the name. */
test("a customer's name is whole on Sales orders at every width, whatever else there is room for", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { code, specNo } = await newJob(rpc);
  const name = "ZZ Westfield Windows & Doors";
  await rpc.updateCustomer({ code, name });
  await orderItem(rpc, specNo, 1000, { price: 1.5, customerPo: `PO-${code}-RELEASE-4`, dueIn: 10 });
  await page.goto(`/orders?q=${code}&rep=all`);
  const cell = page.getByRole("row").filter({ hasText: name }).first().locator("[data-name]");
  for (const width of [1920, 1440, 1366, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(cell).toBeVisible();
    await expect
      .poll(() =>
        cell.evaluate((el) =>
          [el, ...el.querySelectorAll("*")].some(
            (e) =>
              e.clientWidth > 0 &&
              (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4),
          ),
        ),
      )
      .toBe(false);
  }
});

test("a customer's name reads in every list that shows it, on one line, and none scrolls sideways", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const code = testCode();
  const name = `ZZ Northfield Organic Produce ${code}`;
  await rpc.createCustomer({ code, name });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ regular slotted carton, one colour, with a divider",
    ...CARTON,
  });
  await priceAndApprove(rpc, spec.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    // Longer than its column: it is cut short, and doesn't take the room the name needs.
    customerPo: `${code} BLANKET ORDER SPRING RELEASE NUMBER 4 REV 2`,
  });
  await rpc.createSpecSample({
    specNo: spec.specNo,
    quantity: 3,
    dueOn: businessDaysFromToday(7),
    notes: "ZZ one plain, two printed",
  });

  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    for (const path of [
      `/orders?q=${code}&rep=all`,
      `/order-lines?customer=${code}`,
      `/samples?customer=${code}`,
    ]) {
      await test.step(`${path.split("?")[0]} at ${width}`, async () => {
        await page.goto(path);
        await expect(page.getByRole("row").filter({ hasText: code }).first()).toBeVisible();
        await expect.poll(() => nameIn(page, code, name)).toEqual(READS);
        expect(await tableFaults(page)).toEqual([]);
      });
    }
  }
  // Samples, the last one opened, at 1440: what a sample is read for, with nothing brought back.
  for (const heading of ["Qty", "Due", "Notes"]) {
    await expect(page.getByRole("columnheader", { name: heading, exact: true })).toBeVisible();
  }
});
