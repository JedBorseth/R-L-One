import { expect, it } from "vitest";
import { jobSheetsPdfFile } from "@/components/production/pdf/production-pdf-files";
import { flagsOf, plainRsc } from "../scripts/pdf/production-fixtures.ts";
import { openPdf, setUpPdfTests } from "./support/pdf.ts";

setUpPdfTests({ extraBold: true });

/** A pasted PO with no space in it: react-pdf breaks no word by itself. */
const LONG_PO = "ZZPO-20LINES-RELEASE-2027-000123456789-REV-B";

/** Every run of text on page 1, and how far right it reaches of the page's width. */
const runs = async (file: { readonly blob: Blob }) => {
  const page = await (await openPdf(file)).getPage(1);
  const [, , width = 0] = page.view;
  const { items } = await page.getTextContent();
  return items.flatMap((i) =>
    "str" in i ? [{ text: i.str, over: (i.transform[4] ?? 0) + i.width - width }] : [],
  );
};

it("keeps a long customer PO with no spaces on the job sheet, whole", async () => {
  const sheet = { ...plainRsc, customerPo: LONG_PO };
  const file = await jobSheetsPdfFile([{ sheet, flags: flagsOf(sheet) }]);
  const all = await runs(file);
  expect(all.map((r) => r.text).join("")).toContain(LONG_PO);
  // The page's margin is over 20 points.
  expect(all.filter((r) => r.over > -20).map((r) => r.text)).toEqual([]);
});
