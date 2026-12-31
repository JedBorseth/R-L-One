import type { CompanySettings, OrderAcknowledgement } from "@rl-one/domain";
import { fitEach } from "@/components/pdf/kit/batch";
import { shrinkFloor } from "@/components/pdf/kit/fit";
import { fitTable, fullTable, type TableFit } from "@/components/pdf/kit/fit-table";
import { renderPdf } from "@/components/pdf/kit/layout";
import { px } from "@/components/pdf/kit/theme";
import { AcknowledgementPdf } from "./acknowledgement-pdf";

/**
 * The order acknowledgements in `acks` as one PDF, each from a new page, each set by the page
 * rule for customer documents (components/pdf/kit/fit-table.ts):
 *
 * - one page at full size; else closed up; else shrunk, but never so far that a line's 11px
 *   notes print under 6.5 pt (0.79);
 * - one of `SHORT_LINES` lines or fewer is always one page;
 * - else full size over several pages, the last `CARRY` rows going over with the total.
 *
 * The fonts must be registered first. Null when there is nothing to print.
 */

/** The smallest an acknowledgement shrinks to stay on one page: its 11px notes at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(px(11));
/** An acknowledgement of this many order lines or fewer never runs to a second page. */
export const SHORT_LINES = 10;
/** The rows that go with the total, and the others to try when that leaves a page too empty. */
const CARRIES = [3, 2, 1, 4, 5];

const render = (
  pages: ReadonlyArray<{ ack: OrderAcknowledgement; fit: TableFit }>,
  company: CompanySettings | null,
  title?: string,
) =>
  renderPdf((onLayout) => (
    <AcknowledgementPdf
      pages={pages}
      company={company}
      onLayout={onLayout}
      {...(title === undefined ? {} : { title })}
    />
  ));

/** How one acknowledgement is set. */
export const fitAcknowledgement = (ack: OrderAcknowledgement, company: CompanySettings | null) =>
  fitTable(async (fit) => (await render([{ ack, fit }], company)).pages, {
    floor: MIN_SCALE,
    short: ack.lines.length <= SHORT_LINES,
    carries: CARRIES,
  });

export const acknowledgementPdfFile = async (
  acks: ReadonlyArray<OrderAcknowledgement>,
  /** Our address, phone and email under the logo; null prints the logo alone. */
  company: CompanySettings | null,
  /** The PDF's title; "Order acknowledgement 1234" for one when left out. */
  title?: string,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fits: ReadonlyArray<TableFit>;
} | null> => {
  if (acks.length === 0) return null;
  const { settings, rendered } = await fitEach(
    acks,
    fullTable(CARRIES[0] ?? 0),
    (fits) =>
      render(
        acks.map((ack, i) => ({ ack, fit: fits[i] ?? fullTable(0) })),
        company,
        title,
      ),
    (ack) => fitAcknowledgement(ack, company),
  );
  return { blob: rendered.blob, pageCount: rendered.pages.length, fits: settings };
};
