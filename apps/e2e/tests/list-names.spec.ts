import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** How much of the name in the row holding `text` is cut off, and how far its list scrolls. */
const cutIn = (page: Page, text: string) =>
  page
    .getByRole("row")
    .filter({ hasText: text })
    .first()
    .locator("[data-name]")
    .first()
    .evaluate((name) => {
      const table = name.closest("table") as HTMLTableElement;
      const box = table.closest("[data-fit]") as HTMLElement;
      return {
        cut: Math.max(0, name.scrollHeight - name.clientHeight - 2),
        scroll: Math.max(0, box.scrollWidth - box.clientWidth - 1),
      };
    });

/** A list too wide for a laptop narrows a customer's name last, and wraps it before cutting it. */
test("the delivery schedule shows who an order is for and where it goes in full", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code } = await newJob(request);
  const name = `ZZ Northfield Organic Produce ${code}`;
  await rpc(request, "updateCustomer", { code, name });
  const due = businessDaysFromToday(10);
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(`/trips/schedule?from=${due}&to=${due}`);
    const names = page.getByRole("row").filter({ hasText: name }).locator("[data-name]");
    await expect(names).toHaveCount(2, { timeout: 30_000 });
    await expect
      .poll(() =>
        names.evaluateAll((all) =>
          all.map((n) => Math.max(0, n.scrollHeight - n.clientHeight - 2)),
        ),
      )
      .toEqual([0, 0]);
    await expect.poll(() => cutIn(page, name)).toEqual({ cut: 0, scroll: 0 });
  }
});

test("a customer's name is whole in every list that shows it, and none scrolls sideways", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const code = testCode();
  const name = `ZZ Northfield Organic Produce ${code}`;
  await rpc(request, "createCustomer", { code, name });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ regular slotted carton, one colour, with a divider",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    // Longer than its column: it wraps, and doesn't take the room the name needs.
    customerPo: `${code} BLANKET ORDER SPRING RELEASE NUMBER 4 REV 2`,
  });
  await rpc(request, "createSpecSample", {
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
        await expect(page.getByRole("row").filter({ hasText: code }).first()).toBeVisible({
          timeout: 30_000,
        });
        await expect.poll(() => cutIn(page, code)).toEqual({ cut: 0, scroll: 0 });
      });
    }
  }
  // Samples, the last one opened, at 1440: what a sample is read for, with nothing brought back.
  for (const heading of ["Qty", "Due", "Notes"]) {
    await expect(page.getByRole("columnheader", { name: heading, exact: true })).toBeVisible();
  }
});
