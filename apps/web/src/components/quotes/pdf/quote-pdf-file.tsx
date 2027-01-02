import { fitDocuments } from "@/components/pdf/kit/fit";
import { QuotePdf } from "./quote-pdf";
import { type QuotePdfData, type QuotePdfInput, quotePdfPages } from "./quote-pdf-data";
import { fitQuote, type QuoteSetting } from "./quote-pdf-fit";

/**
 * The customer's copy of the quotes in `input` as one PDF: every quote set by the page rule
 * (quote-pdf-fit.ts), each starting a new page. `title` is what a viewer shows; the quote's own
 * when left out. The fonts must be registered first. Null when there is nothing to print.
 */
export const quotePdfFile = (input: QuotePdfInput, title?: string) =>
  fitDocuments<QuotePdfData, QuoteSetting>(
    quotePdfPages(input),
    (pages, onLayout) => <QuotePdf pages={pages} onLayout={onLayout} title={title} />,
    fitQuote,
  );
