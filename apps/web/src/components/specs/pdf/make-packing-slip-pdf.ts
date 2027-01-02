import { type CompanySettings, type SamplePackingSlip, sampleOfNumber } from "@rl-one/domain";
import { pdfMaker } from "@/components/pdf/kit/maker";

/** What the packing slip is made from. */
export interface PackingSlipInput {
  readonly slip: SamplePackingSlip;
  /** Who it is from (Setup › Company); null until it is known. */
  readonly company: CompanySettings | null;
}

export const makePackingSlipPdf = pdfMaker(() =>
  import("./packing-slip-pdf").then((m) => m.packingSlipPdfFile),
);

/** The PDF's title and file name: "Packing slip ZZ0001-1 sample 2". */
export const packingSlipTitle = ({ sample }: SamplePackingSlip) =>
  `Packing slip ${sampleOfNumber(sample)} sample ${sample.sampleNo}`;
