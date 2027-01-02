import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IncreaseOrderLine, PriceIncrease } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TrendingUpIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { LinePrice } from "@/components/app/line-price";
import { Panel } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { salesOrdersKey } from "@/rpc/orders";
import {
  allWaitingLinesAtom,
  keepOrderLinePricesMutation,
  priceIncreasesKey,
  raiseOrderLinePricesMutation,
  waitingLinesQuery,
} from "@/rpc/price-increases";
import { longDate } from "./letter-wording";
import { LinesLoaded, lineColumns } from "./line-columns";

const lineWord = (n: number) => `${formatInteger(n)} ${n === 1 ? "line" : "lines"}`;

const basisText = (line: IncreaseOrderLine) =>
  line.basis === "file"
    ? "From the price list"
    : line.basis === "percent"
      ? "Price list has moved: % added"
      : "Typed price: raise it only if agreed";

const columns: ReadonlyArray<Column<IncreaseOrderLine>> = [
  ...lineColumns(3),
  {
    header: "Ordered",
    priority: 2,
    cell: (l) => formatDate(l.orderDate),
    sort: (l) => l.orderDate,
  },
  {
    header: "Next due",
    cell: (l) => (l.nextDueOn === null ? "—" : formatDate(l.nextDueOn)),
    sort: (l) => l.nextDueOn,
  },
  {
    header: "Left to ship",
    cell: (l) => formatInteger(l.leftToShip),
    numeric: true,
    sort: (l) => l.leftToShip,
  },
  {
    header: "Price now",
    cell: (l) => <LinePrice price={l.price} unitCode={l.priceUnitCode} currency={l} />,
    numeric: true,
  },
  {
    header: "New price",
    cell: (l) => <LinePrice price={l.newPrice} unitCode={l.priceUnitCode} currency={l} />,
    numeric: true,
  },
  {
    header: "How",
    cell: (l) => <OneLine className="max-w-64">{basisText(l)}</OneLine>,
    sort: (l) => l.basis,
  },
];

/**
 * Open orders a customer increase has still to raise (docs/sales.md, "Increases on open orders").
 * Lines priced from file go up when they ship anyway, so they start ticked; a typed price goes up
 * only from here.
 */
export function WaitingLinesPanel({ increase }: { readonly increase: PriceIncrease }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listIncreaseOrderLines"), () => waitingLinesQuery(increase.id)),
  );
  const raise = useAtomSet(raiseOrderLinePricesMutation, { mode: "promiseExit" });
  // Only what was ticked or unticked by hand is kept, so a line that arrives starts as it should.
  const [touched, setTouched] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [keeping, setKeeping] = useState(false);
  const mayEdit = canCall("raiseOrderLinePrices");
  const lines = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  const isTicked = (l: IncreaseOrderLine) => touched.get(l.lineId) ?? l.basis !== "typed";
  const chosen = lines.filter(isTicked);
  const typed = lines.filter((l) => l.basis === "typed").length;

  const tick = (ids: ReadonlyArray<number>, on: boolean) =>
    setTouched((prev) => new Map([...prev, ...ids.map((id) => [id, on] as const)]));

  const onRaise = async () => {
    const [first, ...rest] = chosen.map((l) => ({ lineId: l.lineId, newPrice: l.newPrice }));
    if (first === undefined) return;
    const exit = await raise({
      payload: { increaseId: increase.id, lines: [first, ...rest] },
      reactivityKeys: [salesOrdersKey, priceIncreasesKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`${lineWord(chosen.length)} raised to the new price`);
      setTouched(new Map());
    }
    return exit;
  };

  return (
    <Panel
      title="Open orders to raise"
      description={
        increase.inEffect
          ? "Entered before the effective date with goods still to ship. Lines priced from the price list go up when they ship, even if you do nothing here."
          : `Entered so far, with goods still to ship. From ${longDate(increase.effectiveDate)} you can raise them, and lines priced from the price list go up when they ship. An exception can be made now.`
      }
      action={
        mayEdit && lines.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={chosen.length === 0}
              onClick={() => setKeeping(true)}
            >
              Keep the old price{chosen.length > 0 ? ` (${formatInteger(chosen.length)})` : ""}
            </Button>
            <ConfirmButton
              size="sm"
              disabled={chosen.length === 0 || !increase.inEffect}
              title={`Raise ${lineWord(chosen.length)}?`}
              description="Each goes to the new price shown. What has already shipped stays billed as it was, and a line can be rolled back afterwards."
              confirmLabel="Raise prices"
              destructive={false}
              onConfirm={onRaise}
            >
              <TrendingUpIcon />
              Raise prices{chosen.length > 0 ? ` (${formatInteger(chosen.length)})` : ""}
            </ConfirmButton>
          </div>
        ) : undefined
      }
    >
      <LinesLoaded
        result={result}
        failed="Couldn't load the open orders."
        none="No open order is waiting for this increase."
      >
        {typed > 0 && (
          <p className="text-muted-foreground mb-3 text-sm">
            {typed === 1 ? "One line has a price" : `${formatInteger(typed)} lines have prices`}{" "}
            typed on the order. {typed === 1 ? "It ships" : "They ship"} at the typed price unless
            you tick and raise {typed === 1 ? "it" : "them"}.
          </p>
        )}
        <DataTable
          rows={lines}
          rowKey={(l) => l.lineId}
          columns={[
            {
              header: (
                <Checkbox
                  aria-label="Select every line"
                  disabled={!mayEdit}
                  checked={chosen.length === lines.length || (chosen.length > 0 && "indeterminate")}
                  onCheckedChange={(v) =>
                    tick(
                      lines.map((l) => l.lineId),
                      v === true,
                    )
                  }
                />
              ),
              cell: (l) => (
                <Checkbox
                  aria-label={`Select order ${l.orderNo} line ${l.lineNo}`}
                  disabled={!mayEdit}
                  checked={isTicked(l)}
                  onCheckedChange={(v) => tick([l.lineId], v === true)}
                />
              ),
              className: "w-9 pr-0",
            },
            ...columns,
          ]}
        />
      </LinesLoaded>
      <KeepDialog
        increase={increase}
        lines={chosen}
        open={keeping}
        onOpenChange={setKeeping}
        onDone={() => setTouched(new Map())}
      />
    </Panel>
  );
}

function KeepDialog({
  increase,
  lines,
  open,
  onOpenChange,
  onDone,
}: {
  readonly increase: PriceIncrease;
  readonly lines: ReadonlyArray<IncreaseOrderLine>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: () => void;
}) {
  const keep = useSave(keepOrderLinePricesMutation, [salesOrdersKey, priceIncreasesKey]);
  const [reason, setReason] = useState("");
  const reasonId = useId();

  const close = (next: boolean) => {
    if (keep.busy) return;
    if (!next) {
      setReason("");
      keep.refuse(null);
    }
    onOpenChange(next);
  };

  const confirm = async () => {
    const [first, ...rest] = lines.map((l) => l.lineId);
    if (first === undefined) return;
    const kept = await keep.run({
      increaseId: increase.id,
      lineIds: [first, ...rest],
      reason: reason.trim(),
    });
    if (!kept) return;
    toast.success(`${lineWord(lines.length)} kept at the old price`);
    setReason("");
    onOpenChange(false);
    onDone();
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHead title="Keep the old price?">
          {lineWord(lines.length)} will ship at the price on the order, whatever the date, as an
          exception to "{increase.name}". The price list and other orders keep the new prices.
        </DialogHead>
        <div className="space-y-1.5">
          <Label htmlFor={reasonId}>Reason</Label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why these orders keep the old price"
            rows={2}
          />
        </div>
        {keep.error && <p className="text-critical-ink text-sm">{keep.error}</p>}
        <DialogButtons
          quiet
          onCancel={() => close(false)}
          locked={keep.busy}
          save={keep.busy ? "Saving…" : "Keep the old price"}
          disabled={keep.busy || reason.trim() === "" || lines.length === 0}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}

export function WaitingLinesNotice({
  increases,
}: {
  readonly increases: ReadonlyArray<PriceIncrease>;
}) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("raiseOrderLinePrices"), () => allWaitingLinesAtom));
  const lines = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  const waiting = increases
    .filter((i) => i.inEffect)
    .map((i) => ({ increase: i, count: lines.filter((l) => l.increaseId === i.id).length }))
    .filter((w) => w.count > 0);
  if (waiting.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Open orders to raise"
      className="bg-warning-soft text-warning-ink grid gap-1 rounded-lg px-3 py-2.5 text-sm"
    >
      {waiting.map(({ increase, count }) => (
        <p key={increase.id}>
          <Link
            to="/price-increases/$id"
            params={{ id: String(increase.id) }}
            className="font-semibold underline underline-offset-2"
          >
            {increase.name}
          </Link>{" "}
          is in effect, and {lineWord(count)} on open orders {count === 1 ? "is" : "are"} still at
          the old price.
        </p>
      ))}
    </div>
  );
}
