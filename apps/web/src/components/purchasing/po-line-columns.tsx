import {
  type PoLineItemCodeSource,
  type PurchaseOrderBookLine,
  poLineItemCode,
  supplierPoRef,
} from "@rl-one/domain";
import type { Column } from "@/components/data-table";
import { JobLink, OrderLink, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { cn } from "@/lib/utils";

type Line = PurchaseOrderBookLine;

/** Columns of PO lines on more than one list; each list gives its own priorities. */

export const poLineColumn: Column<Pick<Line, "poNo" | "lineNo">> = {
  header: "PO / line",
  cell: (l) => (
    <PurchaseOrderLink poNo={l.poNo}>
      {l.poNo}/{l.lineNo}
    </PurchaseOrderLink>
  ),
  sort: (l) => `${l.poNo}/${l.lineNo}`,
};

export const salesOrderColumn: Column<Line> = {
  header: "Sales order",
  cell: (l) =>
    l.linkedOrderNo === null ? (
      "—"
    ) : (
      <OrderLink orderNo={l.linkedOrderNo}>
        {l.linkedOrderNo}
        {l.linkedOrderLineNo === null ? "" : `/${l.linkedOrderLineNo}`}
      </OrderLink>
    ),
  sort: (l) => l.linkedOrderNo,
};

export const customerPoColumn: Column<Line> = {
  header: "Customer PO",
  cell: (l) => <OneLine text={l.customerPo} className="max-w-32" />,
  sort: (l) => l.customerPo,
};

export const jobColumn: Column<Line> = {
  header: "Job",
  cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
  sort: (l) => l.worksOrderNo,
};

/** The PO as the load tag shows it, with the item's code (Trello card 120); false when no line has one. */
export const supplierPoColumn = <T extends PoLineItemCodeSource & { readonly poNo: number }>(
  lines: ReadonlyArray<T>,
  priority: 1 | 2,
  className?: string,
): Column<T> | false =>
  lines.some((l) => poLineItemCode(l) !== null) && {
    header: "Supplier's PO",
    priority,
    cell: (l) => {
      const code = poLineItemCode(l);
      if (code === null) return "—";
      return (
        <span
          className={cn("text-muted-foreground", className)}
          data-whole=""
          title="As on the load tag"
        >
          {supplierPoRef(l.poNo, code)}
        </span>
      );
    },
  };
