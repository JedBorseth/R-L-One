import { useAtomValue } from "@effect/atom-react";
import type { PriceIncrease, SalesOrderLine } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Undo2Icon } from "lucide-react";
import { useState } from "react";
import { Code, Panel } from "@/components/app/page";
import { LinePriceNotes } from "@/components/orders/price-notes";
import { RollBackDialog } from "@/components/orders/roll-back-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { priceIncreaseLinesQuery } from "@/rpc/price-increases";

const canRollBack = (l: SalesOrderLine) =>
  l.status === "open" && l.priceIncreaseId !== null && l.preIncreasePrice !== null;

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
      description="Order lines dated on or after the effective date. Roll back any that keep the old price."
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
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <span className="sr-only">Select</span>
              </TableHead>
              <TableHead>Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Part</TableHead>
              <TableHead>Ordered</TableHead>
              <TableHead className="text-right">Quantity</TableHead>
              <TableHead className="text-right">Price</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  <Checkbox
                    aria-label={`Select order ${l.orderNo} line ${l.lineNo}`}
                    disabled={!mayRollBack || !canRollBack(l)}
                    checked={selected.has(l.id) && canRollBack(l)}
                    onCheckedChange={(v) => toggle(l.id, v === true)}
                  />
                </TableCell>
                <TableCell>
                  <Link
                    to="/orders/$orderNo"
                    params={{ orderNo: String(l.orderNo) }}
                    className="hover:text-brand font-medium hover:underline"
                  >
                    {l.orderNo}
                  </Link>
                  <span className="text-muted-foreground"> / {l.lineNo}</span>
                </TableCell>
                <TableCell>
                  <Code>{l.customerCode}</Code>
                </TableCell>
                <TableCell>
                  <Code>{l.partNo}</Code>
                </TableCell>
                <TableCell>{formatDate(l.orderDate)}</TableCell>
                <TableCell className="text-right tabular">{formatInteger(l.quantity)}</TableCell>
                <TableCell className="text-right tabular">
                  <span className="inline-flex flex-col items-end leading-tight">
                    {formatMoney(l.price)}
                    <LinePriceNotes line={l} />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
