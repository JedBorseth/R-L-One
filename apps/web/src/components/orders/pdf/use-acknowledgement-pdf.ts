import type { OrderAcknowledgement } from "@rl-one/domain";
import { useMemo } from "react";
import { type PdfState, usePdf } from "@/components/pdf/document-view";
import { useLetterhead } from "@/components/pdf/use-letterhead";
import { makeAcknowledgementPdf } from "./make-acknowledgement-pdf";

/** The PDF of `acks`, once our own address has loaded for the letterhead. */
export const useAcknowledgementPdf = (acks: ReadonlyArray<OrderAcknowledgement>): PdfState => {
  const company = useLetterhead();
  const input = useMemo(() => (company === undefined ? null : { acks, company }), [acks, company]);
  return usePdf(input, makeAcknowledgementPdf);
};
