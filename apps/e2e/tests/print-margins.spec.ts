import { expect, test } from "./fixtures.ts";
import { shippedJob } from "./shipping-helpers.ts";

/**
 * A document the browser prints (the HTML ones not yet made as PDFs, apps/web/src/components/
 * pdf/kit/README.md) carries none of the browser's own text in its margins: no date, title, web
 * address or page count (components/print/print-page.tsx). Checked on a customer return's note;
 * move it to another HTML document when that becomes a PDF.
 */
test("prints without the browser's own date, title, address and page count", async ({
  page,
  rpc,
}) => {
  const { despatchNo, bolLineId: despatchLineId } = await shippedJob(rpc, 100);
  const { returnNo } = await rpc.recordCustomerReturn({
    despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId, quantity: 10, disposition: "restock" }],
  });
  await page.goto(`/returns/${returnNo}/print`);
  await expect(page.getByRole("article", { name: "Returns note" })).toBeVisible();
  // Chrome adds them where the page's margins are empty, so asking for them must add nothing.
  const pdf = (displayHeaderFooter: boolean) =>
    page.pdf({ preferCSSPageSize: true, displayHeaderFooter });
  const [asked, without] = [await pdf(true), await pdf(false)];
  expect(asked.length).toBe(without.length);
});
