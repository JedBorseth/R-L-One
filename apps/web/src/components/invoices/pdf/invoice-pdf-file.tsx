import type { CompanySettings, InvoiceDetail } from "@rl-one/domain";
import { fitEach, pagesByDocument } from "@/components/pdf/kit/batch";
import { shrinkFloor } from "@/components/pdf/kit/fit";
import { fitTable, fullTable, type TableFit } from "@/components/pdf/kit/fit-table";
import { renderPdf } from "@/components/pdf/kit/layout";
import { px } from "@/components/pdf/kit/theme";
import { InvoicePdf } from "./invoice-pdf";

/**
 * The invoices and credit notes in `invoices` as one PDF, each from a new page, each set by the
 * page rule for customer documents (components/pdf/kit/fit-table.ts):
 *
 * - one page at full size; else closed up; else shrunk, but never so far that a line's 11px
 *   detail prints under 6.5 pt (0.79);
 * - one of `SHORT_LINES` lines or fewer is always one page;
 * - else full size over several pages, the last `CARRY` lines going over with the totals.
 *
 * The fonts must be registered first. Null when there is nothing to print.
 */

/** The smallest an invoice shrinks to stay on one page: its 11px line detail at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(px(11));
/** An invoice of this many lines or fewer never runs to a second page. */
export const SHORT_LINES = 10;
/** The lines that go with the totals, and the others to try when that leaves a page too empty. */
const CARRIES = [2, 1, 3, 4];

export interface InvoicePdfInput {
  readonly invoices: ReadonlyArray<InvoiceDetail>;
  readonly company: CompanySettings | null;
  /** Every document marked "Copy". */
  readonly copy: boolean;
}

const render = (input: InvoicePdfInput, fits: ReadonlyArray<TableFit>, title?: string) =>
  renderPdf((onLayout) => (
    <InvoicePdf
      pages={input.invoices.map((invoice, i) => ({ invoice, fit: fits[i] ?? fullTable(0) }))}
      company={input.company}
      copy={input.copy}
      onLayout={onLayout}
      {...(title === undefined ? {} : { title })}
    />
  ));

export const invoicePdfFile = async (
  input: InvoicePdfInput,
  /** The PDF's title; "Invoice 500123" for one when left out. */
  title?: string,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  /** The pages each invoice takes, in order. */
  readonly pagesEach: ReadonlyArray<number>;
  readonly fits: ReadonlyArray<TableFit>;
} | null> => {
  if (input.invoices.length === 0) return null;
  const { settings, rendered } = await fitEach(
    input.invoices,
    fullTable(CARRIES[0] ?? 0),
    (fits) => render(input, fits, title),
    (invoice) =>
      fitTable(async (fit) => (await render({ ...input, invoices: [invoice] }, [fit])).pages, {
        floor: MIN_SCALE,
        short: invoice.lines.length <= SHORT_LINES,
        carries: CARRIES,
      }),
  );
  return {
    blob: rendered.blob,
    pageCount: rendered.pages.length,
    pagesEach: pagesByDocument(rendered.pages, input.invoices.length).map((p) => p.length),
    fits: settings,
  };
};
