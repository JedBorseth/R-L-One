import type { CompanySettings, InvoiceDetail } from "@rl-one/domain";
import { fitDocuments, pagesByDocument, shrinkFloor } from "@/components/pdf/kit/fit";
import { fitTable, fullTable } from "@/components/pdf/kit/fit-table";
import { px } from "@/components/pdf/kit/theme";
import { InvoicePdf } from "./invoice-pdf";

export interface InvoicePdfInput {
  readonly invoices: ReadonlyArray<InvoiceDetail>;
  readonly company: CompanySettings | null;
  /** Every document marked "Copy". */
  readonly copy: boolean;
}

/** The smallest an invoice shrinks to stay on one page: its 11px line detail at 6.5 pt. */
const MIN_SCALE = shrinkFloor(px(11));

/**
 * The invoices and credit notes as one PDF, each from a new page, each set by the page rule for
 * customer documents (components/pdf/kit/fit-table.ts); ten lines or fewer are always one page.
 * The fonts must be registered first. Null when there is nothing to print.
 */
export const invoicePdfFile = async ({ invoices, company, copy }: InvoicePdfInput) => {
  const made = await fitDocuments(
    invoices,
    (pages, onLayout) => (
      <InvoicePdf pages={pages} company={company} copy={copy} onLayout={onLayout} />
    ),
    (trial, invoice) =>
      fitTable(trial, {
        floor: MIN_SCALE,
        short: invoice.lines.length <= 10,
        carries: [2, 1, 3, 4],
        closeUp: true,
      }),
    fullTable(2),
  );
  return (
    made && {
      ...made,
      /** The pages each invoice takes, in order. */
      pagesEach: pagesByDocument(made.pages, invoices.length).map((p) => p.length),
    }
  );
};
