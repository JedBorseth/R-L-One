import { createRequire } from "node:module";
import { getDocumentProxy } from "unpdf";
import { beforeAll, expect, it, vi } from "vitest";
import { registerExtraBold } from "@/components/pdf/kit/extrabold";
import { jobSheetsPdfFile } from "@/components/production/pdf/production-pdf-files";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { flagsOf, plainRsc } from "../scripts/pdf/production-fixtures.ts";

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  registerNodePdfFonts();
  registerExtraBold((file) => createRequire(import.meta.url).resolve(file));
});

/** A pasted PO with no space in it: react-pdf breaks no word by itself. */
const LONG_PO = "ZZPO-20LINES-RELEASE-2027-000123456789-REV-B";

/** Every run of text on page 1, and how far right it reaches of the page's width. */
const runs = async (blob: Blob) => {
  const pdf = await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()));
  const page = await pdf.getPage(1);
  const [, , width = 0] = page.view;
  const { items } = await page.getTextContent();
  return items.flatMap((i) =>
    "str" in i ? [{ text: i.str, over: (i.transform[4] ?? 0) + i.width - width }] : [],
  );
};

it("keeps a long customer PO with no spaces on the job sheet, whole", async () => {
  const sheet = { ...plainRsc, customerPo: LONG_PO };
  const file = await jobSheetsPdfFile([{ sheet, flags: flagsOf(sheet) }]);
  const all = await runs(file.blob);
  expect(all.map((r) => r.text).join("")).toContain(LONG_PO);
  // The page's margin is over 20 points.
  expect(all.filter((r) => r.over > -20).map((r) => r.text)).toEqual([]);
});
