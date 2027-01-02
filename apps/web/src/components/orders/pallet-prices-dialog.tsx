import { useAtomSet } from "@effect/atom-react";
import { palletEstimate, type SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { formatExchangeRate, formatMoneyIn, moneyUnit } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { countPallets, readPalletPrice } from "@/lib/pallet-charge";
import { cadTwin } from "@/lib/price-twin";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey, updateOrderLineAtom } from "@/rpc/orders";

/** The lines whose pallets can still be billed: open, and not made without invoicing. */
export const palletPriceLines = (order: SalesOrder) =>
  order.lines.filter((l) => l.status === "open" && l.orderType !== "works_only");

/**
 * What each open line of an order charges per pallet, in the order's currency. For this order
 * only: the item keeps its own price, and shipments already invoiced keep theirs.
 */
export function OrderPalletPricesDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SalesOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const rate = formatExchangeRate(order.currencyCode, order.exchangeRate);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pallet price on order {order.orderNo}</DialogTitle>
          <DialogDescription>
            For this order only: the item keeps its own price.
            {rate !== null &&
              ` Type it in ${order.currencyCode} or CAD: each fills in the other at the order's ${rate}.`}
          </DialogDescription>
        </DialogHeader>
        {open && <PalletPricesForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PalletPricesForm({
  order,
  onDone,
}: {
  readonly order: SalesOrder;
  readonly onDone: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updateOrderLineAtom, { mode: "promiseExit" });
  const lines = palletPriceLines(order);
  /** What was typed, by line; a line not in it keeps its price. */
  const [typed, setTyped] = useState<Readonly<Record<number, string>>>({});
  /** Each line's price when it was first typed over: refused if a colleague changed it since. */
  const [opened, setOpened] = useState<Readonly<Record<number, number | null>>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = lines.map((line) => {
    const text = typed[line.id] ?? (line.palletPrice === null ? "" : String(line.palletPrice));
    return { line, text, price: readPalletPrice(text) };
  });

  const save = async () => {
    setPending(true);
    setError(null);
    const saved: Array<number> = [];
    for (const { line, price } of rows) {
      if (price === undefined || price === line.palletPrice) continue;
      const exit = await update({
        payload: {
          lineId: line.id,
          palletPrice: price,
          opened: {
            palletPrice: opened[line.id] === undefined ? line.palletPrice : opened[line.id],
          },
        },
        reactivityKeys: [salesOrdersKey, despatchKey],
      });
      if (!Exit.isSuccess(exit)) {
        setPending(false);
        // What a colleague saved is fetched, so saving again is a choice made knowing it.
        noteLiveChange();
        setOpened({});
        const failed =
          saved.length === 0
            ? `Couldn't save line ${line.lineNo}:`
            : `Saved line${saved.length === 1 ? "" : "s"} ${saved.join(", ")}, but not line ${line.lineNo}.`;
        setError(`${failed} ${describeExit(exit)}`);
        return;
      }
      saved.push(line.lineNo);
    }
    setPending(false);
    toast.success(`Pallet price on order ${order.orderNo} saved`);
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <ul className="grid gap-3">
        {rows.map(({ line, text, price }) => {
          const estimate = palletEstimate({ ...line, palletPrice: price ?? null });
          return (
            <li key={line.id} className="grid gap-1.5">
              <Label htmlFor={`${id}-${line.id}`}>
                Line {line.lineNo}, price per pallet ({moneyUnit(order.currencyCode)})
              </Label>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <PriceInput
                  twin={cadTwin(order)}
                  decimals={2}
                  id={`${id}-${line.id}`}
                  inputMode="decimal"
                  autoComplete="off"
                  className="w-28 text-right tabular"
                  aria-invalid={price === undefined || undefined}
                  value={text}
                  onChange={(e) => {
                    if (!(line.id in opened)) {
                      setOpened({ ...opened, [line.id]: line.palletPrice });
                    }
                    setTyped({ ...typed, [line.id]: e.target.value });
                  }}
                />
                <span className="text-muted-foreground min-w-0 text-xs">
                  <Code>{line.partNo}</Code>
                  {estimate !== null && estimate.pallets !== null && (
                    <>
                      {" "}
                      About {countPallets(estimate.pallets)}, {formatMoneyIn(estimate.total, order)}
                    </>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground text-xs">
        Billed for the pallets each shipment uses. 0 for free, blank for no pallet charge.
      </p>
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || rows.some((r) => r.price === undefined)}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
