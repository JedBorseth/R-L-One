import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("the customer's PO comes first wherever an order shows", async ({ page, request }) => {
  const { code, orderNo, woNo } = await newJob(request);
  const po = `PO PO-${code}`;
  const ref = `${po} ${orderNo}/1`;

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${po} ${orderNo}`);

  // The job shows the PO, with our number beside it, and opens the order.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("link", { name: ref })).toHaveAttribute("href", `/orders/${orderNo}`);

  await page.goto(`/order-lines?customer=${code}`);
  // Only the star comes before it.
  await expect(page.getByRole("columnheader").nth(0)).toHaveText("Starred");
  await expect(page.getByRole("columnheader").nth(1)).toHaveText("PO / order");
  await page.getByRole("link", { name: ref }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));

  // The job sheet puts it ahead of our order number.
  await page.goto(`/production/${woNo}/print`);
  expect(squashed((await downloadPdf(page)).text)).toMatch(
    new RegExp(`CustomerPOPO-${code}.*Ourorder${orderNo}/1`),
  );
});
