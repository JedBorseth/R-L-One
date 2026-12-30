import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * A document the browser prints (the HTML ones not yet made as PDFs, apps/web/src/components/
 * pdf/kit/README.md) carries none of the browser's own text in its margins: no date, title, web
 * address or page count (components/print/print-page.tsx). Checked on a customer return's note;
 * move it to another HTML document when that becomes a PDF.
 */
test("prints without the browser's own date, title, address and page count", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 100 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
  });
  const despatch = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getDespatch", {
    despatchNo,
  });
  const despatchLineId = despatch.lines[0]?.id;
  if (despatchLineId === undefined) throw new Error("the BOL has no line");
  const { returnNo } = await rpc<{ returnNo: number }>(request, "recordCustomerReturn", {
    despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId, quantity: 10, disposition: "restock" }],
  });
  await page.goto(`/returns/${returnNo}/print`);
  await expect(page.getByRole("article", { name: "Returns note" })).toBeVisible({
    timeout: 30_000,
  });
  // Chrome adds them where the page's margins are empty, so asking for them must add nothing.
  const pdf = (displayHeaderFooter: boolean) =>
    page.pdf({ preferCSSPageSize: true, displayHeaderFooter });
  const [asked, without] = [await pdf(true), await pdf(false)];
  expect(asked.length).toBe(without.length);
});
