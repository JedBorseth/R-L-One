import type { SalesOrder, SalesOrderLine } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { RepeatIcon } from "lucide-react";
import { useId, useState } from "react";
import { Code } from "@/components/app/page";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";

/** The lines to repeat: those picked (`"1,3"`), else every line not cancelled. */
export const linesToRepeat = (
  order: Pick<SalesOrder, "lines">,
  picked: string | undefined,
): ReadonlyArray<SalesOrderLine> => {
  const nos = new Set((picked ?? "").split(",").map(Number).filter(Boolean));
  return order.lines.filter((l) => (nos.size > 0 ? nos.has(l.lineNo) : l.status !== "cancelled"));
};

/**
 * "Repeat order": a new order with this one's lines, at today's prices. One line goes straight
 * to order entry; several are ticked first. Quantities and dates are set there, line by line.
 */
export function RepeatOrderButton({ order }: { readonly order: SalesOrder }) {
  const [open, setOpen] = useState(false);
  const { canCall } = useAccess();
  // A cancelled order's lines are all cancelled: all of them can be repeated.
  const lines = order.status === "cancelled" ? order.lines : linesToRepeat(order, undefined);
  if (!canCall("enterSalesOrder") || lines.length === 0) return null;
  const label = (
    <>
      <RepeatIcon />
      Repeat order
    </>
  );
  if (lines.length === 1) {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/orders/new" search={repeatSearch(order, [lines[0]!.lineNo])}>
          {label}
        </Link>
      </Button>
    );
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHead title={<>Repeat order {order.orderNo}</>}>
            Tick the lines to order again. You set the quantities, dates and PO next, and prices are
            worked out as they are today.
          </DialogHead>
          {open && <PickLines order={order} lines={lines} onCancel={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

const repeatSearch = (order: SalesOrder, lineNos: ReadonlyArray<number>) => ({
  customer: order.customerCode,
  repeat: order.orderNo,
  lines: lineNos.join(","),
});

function PickLines({
  order,
  lines,
  onCancel,
}: {
  readonly order: SalesOrder;
  readonly lines: SalesOrder["lines"];
  readonly onCancel: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const [picked, setPicked] = useState<ReadonlySet<number>>(
    () => new Set(lines.map((l) => l.lineNo)),
  );
  const toggle = (lineNo: number, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(lineNo);
      else next.delete(lineNo);
      return next;
    });
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        const lineNos = lines.map((l) => l.lineNo).filter((n) => picked.has(n));
        void navigate({ to: "/orders/new", search: repeatSearch(order, lineNos) });
      }}
    >
      <ul className="divide-border/70 max-h-80 divide-y overflow-y-auto text-sm">
        {lines.map((l) => (
          <li key={l.id} className="flex items-center gap-2.5 py-2">
            <Checkbox
              id={`${id}-${l.lineNo}`}
              checked={picked.has(l.lineNo)}
              onCheckedChange={(on) => toggle(l.lineNo, on === true)}
            />
            <Label
              htmlFor={`${id}-${l.lineNo}`}
              className="flex min-w-0 flex-1 items-center gap-2 font-normal"
            >
              <Code>{l.partNo}</Code>
              <span className="min-w-0 flex-1 truncate">{l.description}</span>
              <span className="tabular shrink-0">{formatInteger(l.quantity)}</span>
            </Label>
          </li>
        ))}
      </ul>
      <DialogButtons
        onCancel={onCancel}
        save={
          <>
            Repeat {picked.size} {picked.size === 1 ? "line" : "lines"}
          </>
        }
        disabled={picked.size === 0}
      />
    </form>
  );
}
