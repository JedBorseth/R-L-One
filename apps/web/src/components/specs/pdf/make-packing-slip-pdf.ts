import { type CompanySettings, type SamplePackingSlip, sampleOfNumber } from "@rl-one/domain";
import { pdfMaker } from "@/components/pdf/kit/maker";

export interface PackingSlipInput {
  readonly slip: SamplePackingSlip;
  /** Who it is from (Setup › Company); null until it is known. */
  readonly company: CompanySettings | null;
}

export const makePackingSlipPdf = pdfMaker(
  () => import("./packing-slip-pdf"),
  (m) => m.packingSlipPdfFile,
);

export const packingSlipTitle = ({ sample }: SamplePackingSlip) =>
  `Packing slip ${sampleOfNumber(sample)} sample ${sample.sampleNo}`;
