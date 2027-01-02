import {
  type CompanySettings,
  emailedAcknowledgementsName,
  type OrderAcknowledgement,
} from "@rl-one/domain";
import { pdfMaker } from "@/components/pdf/kit/maker";

/** What a run of acknowledgements prints: each one's, and who they are from. */
export interface AcknowledgementPdfInput {
  readonly acks: ReadonlyArray<OrderAcknowledgement>;
  /** Setup › Company, for the letterhead; null prints the logo alone. */
  readonly company: CompanySettings | null;
}

export const makeAcknowledgementPdf = pdfMaker(
  async () => {
    const [document, { registerBrowserPdfItalic }] = await Promise.all([
      import("./acknowledgement-pdf-file"),
      import("@/components/pdf/kit/fonts-italic-browser"),
    ]);
    registerBrowserPdfItalic();
    return document;
  },
  (m) =>
    ({ acks, company }: AcknowledgementPdfInput) =>
      m.acknowledgementPdfFile(acks, company),
  "There is no acknowledgement to print",
);

/** The PDF's title and file name, downloaded or emailed: "Order acknowledgement 1234". */
export const acknowledgementsTitle = (acks: ReadonlyArray<OrderAcknowledgement>) =>
  emailedAcknowledgementsName(acks.map((a) => a.orderNo));
