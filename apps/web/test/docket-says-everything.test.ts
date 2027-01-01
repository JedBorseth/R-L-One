import { createRequire } from "node:module";
import { JobSheet, JobSheetOperation } from "@rl-one/domain";
import { docketTypes } from "@rl-one/domain/literals";
import { getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { registerExtraBold } from "@/components/pdf/kit/extrabold";
import { jobSheetsPdfFile } from "@/components/production/pdf/production-pdf-files";
import { specFacts } from "@/components/production/spec-facts";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import * as fx from "../scripts/pdf/production-fixtures.ts";

/**
 * A docket layout that leaves out something the item says is done to the product sends the job
 * out without it: a partition's hand holes were charged, were on the item and the customer's copy,
 * and were on no job sheet. Every layout, with everything set, has to say all of it.
 */

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  registerNodePdfFonts();
  registerExtraBold((file) => createRequire(import.meta.url).resolve(file));
});

const withEverything = (sheet: JobSheet) => {
  const last = sheet.operations.at(-1) ?? fx.plainRsc.operations[0]!;
  return new JobSheet({
    ...sheet,
    handHoles: "full_cut",
    dieCut: true,
    dieRef: "ZZD-77",
    printed: true,
    printMethod: "flexo",
    printRef: "ZZP-88",
    colours: ["ZZ Teal"],
    jobNotes: "Count and band",
    specialRequirements: "ZZ corner boards",
    operations: [
      ...sheet.operations,
      new JobSheetOperation({
        ...last,
        seq: last.seq + 10,
        machineDescription: "ZZ Gluer",
        operationCode: "ZZGLU",
        operationDescription: "ZZ Gluer",
        outsideProcess: "ZZ wax coating",
        piece: "outer",
      }),
    ],
  });
};

/** What the sheet must say, in whatever part of it. */
const SAYS = [
  "Full cut",
  "ZZD-77",
  "ZZP-88",
  "ZZ Teal",
  "Count and band",
  "ZZ corner boards",
  "Outwork: ZZ wax coating",
  "Done by a supplier",
];

const pagesOf = async (blob: Blob) => {
  const pdf = await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()));
  return Promise.all(
    Array.from({ length: pdf.numPages }, async (_, i) => {
      const { items } = await (await pdf.getPage(i + 1)).getTextContent();
      return items
        .flatMap((x) => ("str" in x ? [x.str] : []))
        .join(" ")
        .replace(/\s+/g, " ");
    }),
  );
};

const SHEETS = {
  box: fx.plainRsc,
  laminated: fx.laminatedBox,
  labour: fx.oldKit,
  pad_die_cut: fx.padSheet,
  partition: fx.partition,
} as const;

describe("a job sheet with everything on it", () => {
  for (const docket of docketTypes) {
    it(`says it all on the ${docket} docket`, async () => {
      const sheet = withEverything(SHEETS[docket]);
      const { blob } = await jobSheetsPdfFile([{ sheet, docket, flags: [] }]);
      const pages = await pagesOf(blob);
      for (const words of SAYS) expect(pages[0], words).toContain(words);
      // Another machine's name is not what the supplier does.
      expect(pages[0]).not.toContain("ZZ Gluer");
      // The sleeve's hand holes go through with the outer's.
      if (pages.length > 1) expect(pages[1]).toContain("Full cut");
    });
  }

  it("says it on a partition with no pieces on file, and on the floor's tablet", () => {
    for (const sheet of [fx.partition, fx.partitionNoPieces, fx.plainRsc, fx.padSheet]) {
      const facts = specFacts(withEverything(sheet));
      expect(facts.map((f) => f.key)).toEqual(
        expect.arrayContaining(["handholes", "die", "print"]),
      );
    }
  });
});
