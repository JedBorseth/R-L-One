import type { CompanySettings, OrderAcknowledgement } from "@rl-one/domain";
import { fitDocuments, shrinkFloor } from "@/components/pdf/kit/fit";
import { fitTable, fullTable } from "@/components/pdf/kit/fit-table";
import { px } from "@/components/pdf/kit/theme";
import { AcknowledgementPdf } from "./acknowledgement-pdf";

/** The smallest an acknowledgement shrinks to stay on one page: its 11px notes at 6.5 pt. */
const MIN_SCALE = shrinkFloor(px(11));

/**
 * The order acknowledgements in `acks` as one PDF, each from a new page, each set by the page
 * rule for customer documents (components/pdf/kit/fit-table.ts); ten order lines or fewer are
 * always one page. The fonts must be registered first. Null when there is nothing to print.
 */
export const acknowledgementPdfFile = (
  acks: ReadonlyArray<OrderAcknowledgement>,
  /** Our address, phone and email under the logo; null prints the logo alone. */
  company: CompanySettings | null,
) =>
  fitDocuments(
    acks,
    (pages, onLayout) => <AcknowledgementPdf pages={pages} company={company} onLayout={onLayout} />,
    (trial, ack) =>
      fitTable(trial, {
        floor: MIN_SCALE,
        short: ack.lines.length <= 10,
        carries: [3, 2, 1, 4, 5],
        closeUp: true,
      }),
    fullTable(3),
  );
