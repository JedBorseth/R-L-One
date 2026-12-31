import {
  type CompanySettings,
  emailedAcknowledgementsName,
  type OrderAcknowledgement,
} from "@rl-one/domain";
import type { MadePdf } from "@/components/pdf/document-view";

/** What a run of acknowledgements prints: each one's, and who they are from. */
export interface AcknowledgementPdfInput {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
  /** Setup › Company, for the letterhead; null prints the logo alone. */
  readonly company: CompanySettings | null;
}

/**
 * The order acknowledgement PDF from a page (use-acknowledgement-pdf.ts). This
 * module stays light: react-pdf and the fonts load only when a PDF is made
 * (render-acknowledgement-pdf.ts, `import()`ed here).
 */
export const makeAcknowledgementPdf = async (input: AcknowledgementPdfInput): Promise<MadePdf> => {
  const { renderAcknowledgementPdf } = await import("./render-acknowledgement-pdf");
  return renderAcknowledgementPdf(input);
};

/** The PDF's title and file name, downloaded or emailed: "Order acknowledgement 1234". */
export const acknowledgementsTitle = (acks: ReadonlyArray<OrderAcknowledgement>) =>
  emailedAcknowledgementsName(acks.map((a) => a.orderNo));
