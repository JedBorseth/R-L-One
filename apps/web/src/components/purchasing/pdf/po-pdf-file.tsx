import { fitDocuments, shrinkFloor } from "@/components/pdf/kit/fit";
import { fitLines, type TableFit } from "@/components/pdf/kit/fit-table";
import { REM } from "@/components/pdf/kit/theme";
import { linesToPrint } from "@/components/purchasing/po-wording";
import { PurchaseOrderPdf } from "./po-pdf";
import type { PoPdfInput } from "./po-pdf-data";

/** The smallest an order is shrunk to stay on one page: its 9 pt body text at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(REM);

/**
 * The purchase orders in `inputs` as one PDF, each from a new page, each set by the page rule for
 * documents that go out (components/pdf/kit/fit-table.ts). A long board order goes over pages like
 * any other, where its HTML print squeezed it onto one (docs/departures.md, "A long board order
 * prints over several pages"). The fonts must be registered first. Null when there is nothing to
 * print.
 */
export const purchaseOrdersPdfFile = (inputs: ReadonlyArray<PoPdfInput>) =>
  fitDocuments<PoPdfInput, TableFit>(
    inputs,
    (pages, onLayout) => <PurchaseOrderPdf pages={pages} onLayout={onLayout} />,
    (trial, { order }) => fitLines(trial, linesToPrint(order).length, MIN_SCALE),
  );
