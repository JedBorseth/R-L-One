import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, expect, it, vi } from "vitest";
import { reportPdfFile } from "@/components/pdf/report/report-pdf-file";
import { noLabourRateNotes } from "@/components/report/report-notes";
import { printTable } from "@/components/report/report-print";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";

// PDF renders outlast vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  registerNodePdfFonts();
});

it("prints what the figures leave out, as the screen warns", async () => {
  const columns = [{ header: "Labour", value: (n: number) => n }];
  const file = await reportPdfFile(
    {
      title: "ZZ report",
      parameters: [],
      notes: noLabourRateNotes(["ZZGLU"], "its labour reads $0.00"),
      tables: [printTable({ label: "ZZ", columns, rows: [0], rowKey: String })],
    },
    "12/31/26",
  );
  const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  expect(text.replaceAll(/\s+/g, " ")).toContain("1 machine has no labour rate");
});

it("never leaves a table's heading alone at the foot of a page", async () => {
  // The second day starts a row lower each time, so its heading meets the foot of the page.
  for (let rows = 14; rows <= 24; rows++) {
    const day = (label: string, count: number) =>
      printTable({
        label,
        columns: [{ header: "Order", value: (n: number) => `ZZ row ${n}` }],
        rows: Array.from({ length: count }, (_, i) => i + 1),
        rowKey: String,
      });
    const file = await reportPdfFile(
      {
        title: "ZZ report",
        parameters: [],
        tables: [day("ZZ Monday", rows), day("ZZ Tuesday", 3)],
      },
      "12/31/26",
    );
    const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: false });
    const page = text.find((t) => t.includes("ZZ Tuesday"));
    expect(page?.slice(page.indexOf("ZZ Tuesday")), `${rows} rows`).toContain("ZZ row 1");
  }
});
