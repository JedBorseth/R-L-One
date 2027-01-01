import { useAtomValue } from "@effect/atom-react";
import type { PriceIncrease, SalesOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Undo2Icon } from "lucide-react";
import { useState } from "react";
import { LinePrice } from "@/components/app/line-price";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, OrderRef, PartLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine, oneLineRoom } from "@/components/one-line";
import { LinePriceNotes } from "@/components/orders/price-notes";
import { RollBackDialog } from "@/components/orders/roll-back-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { priceIncreaseLinesQuery } from "@/rpc/price-increases";

const canRollBack = (l: SalesOrderLine) =>
  l.status === "open" && l.priceIncreaseId !== null && l.preIncreasePrice !== null;

const lineColumns: ReadonlyArray<Column<SalesOrderLine>> = [
  {
    header: "Order",
    cell: (l) => (
      <span className={oneLineRoom}>
        <OrderRef customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} link />
      </span>
    ),
    sort: (l) => l.customerPo || String(l.orderNo),
  },
  {
    header: "Customer",
    cell: (l) => <CustomerLink code={l.customerCode} />,
    sort: (l) => l.customerCode,
  },
  {
    header: "Item",
    cell: (l) =>
      l.specNo !== null ? (
        <SpecLink specNo={l.specNo} versionNo={l.versionNo} />
      ) : (
        <PartLink partId={l.partId}>{l.partNo}</PartLink>
      ),
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    priority: 2,
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
    className: fillColumn,
    sort: (l) => l.description,
  },
  { header: "Ordered", cell: (l) => formatDate(l.orderDate), sort: (l) => l.orderDate },
  {
    header: "Quantity",
    cell: (l) => formatInteger(l.quantity),
    numeric: true,
    sort: (l) => l.quantity,
  },
  {
    header: "Price",
    cell: (l) => <LinePrice price={l.price} unitCode={l.priceUnitCode} currency={l} />,
    numeric: true,
  },
  // New price or Rolled back, and Below minimum: what each means shows on hover.
  { header: "Price note", cell: (l) => <LinePriceNotes line={l} /> },
];

/**
 * The order lines priced at an approved customer increase, and those rolled back from it.
 * Tick open lines of one order or several and roll them back to the old price, as an
 * exception (go-live questionnaire Q7).
 */
export function IncreaseLinesPanel({ increase }: { readonly increase: PriceIncrease }) {
  const result = useAtomValue(priceIncreaseLinesQuery(increase.id));
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [open, setOpen] = useState(false);
  const mayRollBack = useAccess().canCall("rollBackOrderLinePrices");
  const lines = AsyncResult.isSuccess(result) ? result.value : [];
  const chosen = lines.filter((l) => selected.has(l.id) && canRollBack(l));

  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Panel
      title="Orders at the new prices"
      description="Order lines priced at this increase: entered from its date on, or raised to it since. Roll back any that keep the old price."
      action={
        mayRollBack ? (
          <Button size="sm" disabled={chosen.length === 0} onClick={() => setOpen(true)}>
            <Undo2Icon />
            Roll back{chosen.length > 0 ? ` (${formatInteger(chosen.length)})` : ""}
          </Button>
        ) : undefined
      }
    >
      {!AsyncResult.isSuccess(result) ? (
        AsyncResult.isFailure(result) ? (
          <p className="text-muted-foreground text-sm">Couldn't load the order lines.</p>
        ) : (
          <Skeleton className="h-20 w-full" />
        )
      ) : lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No order has been priced at this increase yet.
        </p>
      ) : (
        <DataTable
          rows={lines}
          rowKey={(l) => l.id}
          columns={[
            {
              header: <span className="sr-only">Select</span>,
              cell: (l) => (
                <Checkbox
                  aria-label={`Select order ${l.orderNo} line ${l.lineNo}`}
                  disabled={!mayRollBack || !canRollBack(l)}
                  checked={selected.has(l.id) && canRollBack(l)}
                  onCheckedChange={(v) => toggle(l.id, v === true)}
                />
              ),
              className: "w-9 pr-0",
            },
            ...lineColumns,
          ]}
        />
      )}
      <RollBackDialog
        lines={chosen}
        open={open}
        onOpenChange={setOpen}
        onDone={() => setSelected(new Set())}
      />
    </Panel>
  );
}
