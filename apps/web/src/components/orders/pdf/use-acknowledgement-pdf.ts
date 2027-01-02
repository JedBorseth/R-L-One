import type { OrderAcknowledgement } from "@rl-one/domain";
import { useMemo } from "react";
import { useMadePdf } from "@/components/pdf/pdf-view";
import { useLetterhead } from "@/components/pdf/use-letterhead";
import { makeAcknowledgementPdf } from "./make-acknowledgement-pdf";

/** The PDF of `acks`, once our own address has loaded for the letterhead. */
export const useAcknowledgementPdf = (acks: ReadonlyArray<OrderAcknowledgement>) => {
  const company = useLetterhead();
  const input = useMemo(() => (company === undefined ? null : { acks, company }), [acks, company]);
  return useMadePdf(input, makeAcknowledgementPdf);
};
