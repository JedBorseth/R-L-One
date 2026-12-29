import type { OrderAcknowledgement } from "@rl-one/domain";
import type { MadePdf } from "@/components/pdf/document-view";

/**
 * The order acknowledgement PDF from a page (`usePdf(acks, makeAcknowledgementPdf)`). This
 * module stays light: react-pdf and the fonts load only when a PDF is made
 * (render-acknowledgement-pdf.ts, `import()`ed here).
 */
export const makeAcknowledgementPdf = async (
  acks: ReadonlyArray<OrderAcknowledgement>,
): Promise<MadePdf> => {
  const { renderAcknowledgementPdf } = await import("./render-acknowledgement-pdf");
  return renderAcknowledgementPdf(acks);
};

/** The PDF's title and file name: "Order acknowledgement 1234", or how many a batch holds. */
export const acknowledgementsTitle = (acks: ReadonlyArray<OrderAcknowledgement>) => {
  const [only] = acks;
  return acks.length === 1 && only
    ? `Order acknowledgement ${only.orderNo}`
    : `${acks.length} order acknowledgements`;
};
