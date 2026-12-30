import type { CompanySettings, SamplePackingSlip } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import type { MadePdf } from "@/components/pdf/document-view";

/** What the packing slip is made from. */
export interface PackingSlipInput {
  readonly slip: SamplePackingSlip;
  /** Who it is from (Setup › Company); null until it is known. */
  readonly company: CompanySettings | null;
}

/**
 * A sample's packing slip from a page (`usePdf(input, makePackingSlipPdf)`): react-pdf and the
 * fonts load only when one is made.
 */
export const makePackingSlipPdf = async (input: PackingSlipInput): Promise<MadePdf> => {
  const { renderPackingSlipPdf } = await import("./render-packing-slip-pdf");
  return renderPackingSlipPdf(input);
};

/** The PDF's title and file name: "Packing slip ZZ0001-1 sample 2". */
export const packingSlipTitle = ({ sample }: SamplePackingSlip) =>
  `Packing slip ${itemNumber(sample.specNo, sample.versionNo)} sample ${sample.sampleNo}`;
