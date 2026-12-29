import { renderPdf } from "@/components/pdf/kit/layout";
import { QuotePdf } from "./quote-pdf";
import { type QuotePdfInput, quotePdfPages } from "./quote-pdf-data";
import { fitQuotes, type QuoteFit } from "./quote-pdf-fit";

/**
 * The customer's copy of the quotes in `input` as one PDF: every quote set by the page rule
 * (quote-pdf-fit.tsx), each starting a new page. The fonts must be registered first. Null when
 * there is nothing to print.
 */
export const quotePdfFile = async (
  input: QuotePdfInput,
  /** The PDF's title (what a viewer shows); the quote's own when left out. */
  title?: string,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fits: ReadonlyArray<QuoteFit>;
} | null> => {
  const quotes = quotePdfPages(input);
  if (quotes.length === 0) return null;
  const pages = await fitQuotes(quotes);
  const { blob, pages: laid } = await renderPdf((onLayout) => (
    <QuotePdf pages={pages} onLayout={onLayout} {...(title === undefined ? {} : { title })} />
  ));
  return { blob, pageCount: laid.length, fits: pages.map((p) => p.fit) };
};
