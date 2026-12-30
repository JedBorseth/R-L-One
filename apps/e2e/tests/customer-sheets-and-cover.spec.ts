import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * The customer's own sheets received on a labour-only job, and the finished stock cover review
 * raising a stock job up to an item's maximum. Made-up ZZ records only.
 */

// Wide enough for every column of the review.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 1080 } });
test.describe.configure({ timeout: 120_000 });

/** An order for 100 of a new item that names no board, its job and its finished part. */
async function orderedItem(request: APIRequestContext) {
  const customerCode = testCode("C");
  await rpc(request, "createCustomer", { code: customerCode, name: `ZZ Cover ${customerCode}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description: "ZZ hand work only",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 100, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no job");
  const [part] = await rpc<Array<{ id: number; partNo: string }>>(request, "listParts", {
    customerCode,
    kind: "finished",
  });
  if (part === undefined) throw new Error("the order made no finished part");
  return { customerCode, woNo, part };
}

test("receives the customer's own sheets on a labour-only job", async ({ page, request }) => {
  const { woNo } = await orderedItem(request);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Receive sheets" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive the customer's sheets" });
  await dialog.getByRole("button", { name: "Receive sheets" }).click();
  await expect(dialog.getByRole("alert")).toContainText("whole number above 0");
  await dialog.getByLabel("Sheets", { exact: true }).fill("250");
  await dialog.getByLabel("Customer's slip (optional)").fill("ZZ slip 7");
  await dialog.getByRole("button", { name: "Receive sheets" }).click();
  await expect(dialog).toBeHidden();

  const received = page.getByRole("list", { name: "Customer's sheets received" });
  await expect(received).toContainText("ZZ slip 7");
  await expect(page.getByText("250 sheets in")).toBeVisible();
  await received.getByRole("button", { name: /^Take off the 250 sheets/ }).click();
  await expect(page.getByText("None in yet.")).toBeVisible();
});

test("reviews finished stock against its levels and raises a stock job", async ({
  page,
  request,
}) => {
  const { customerCode, part } = await orderedItem(request);
  await rpc(request, "updatePart", { id: part.id, minStock: 200 });

  // The maximum is set on the part, and can't be under the minimum.
  await page.goto(`/stock/${part.id}`);
  await page.getByRole("button", { name: "Edit part" }).click({ timeout: 30_000 });
  const edit = page.getByRole("dialog");
  await edit.getByLabel("Maximum stock").fill("100");
  await edit.getByRole("button", { name: "Save part" }).click();
  await expect(edit).toContainText("must be at least the minimum");
  await edit.getByLabel("Maximum stock").fill("500");
  await edit.getByRole("button", { name: "Save part" }).click();
  await expect(edit).toBeHidden();

  await page.goto(`/reports/finished-stock-cover?customer=${customerCode}`);
  const row = page.getByRole("row").filter({ hasText: part.partNo });
  await expect(row).toContainText("Below minimum", { timeout: 30_000 });
  await row.getByRole("button", { name: `Raise a stock job for ${part.partNo}` }).click();
  const job = page.getByRole("dialog", { name: "New stock job" });
  await expect(job.getByLabel("Quantity")).toHaveValue("500");
  await job.getByRole("button", { name: "Raise job" }).click();
  await expect(page).toHaveURL(/\/production\/\d+/);

  // The stock job covers it: it leaves the review, and shows among every stocked item.
  await page.goto(`/reports/finished-stock-cover?customer=${customerCode}`);
  await expect(page.getByText("Every item with levels is inside them.")).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`/reports/finished-stock-cover?customer=${customerCode}&show=all`);
  await expect(row).toContainText("500", { timeout: 30_000 });
});
