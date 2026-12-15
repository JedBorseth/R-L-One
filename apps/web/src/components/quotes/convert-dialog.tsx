import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  ConvertQuoteInput,
  ConvertQuoteResult,
  Customer,
  CustomerCode,
  IsoDate,
  Quote,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatInteger, formatMoney, todayIso } from "@/lib/format";
import { customerAtom } from "@/rpc/customers";
import { convertQuoteAtom, convertQuoteKeys, quotingSetupAtom } from "@/rpc/quote-workflow";

/** Turn a quote into a spec (and optionally an order). OWNER: quote workflow web agent. */
export interface ConvertQuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConverted: (result: ConvertQuoteResult) => void;
}

/** Read only when an order is raised too. */
const noAccountAtom: Atom.Atom<AsyncResult.AsyncResult<Customer | null, unknown>> = Atom.make(
  AsyncResult.success(null),
);

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

const unitPriceSmall = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 3,
  maximumFractionDigits: 4,
});
const unitPriceLarge = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const unitPrice = (v: number | null) =>
  v === null ? "—" : Math.abs(v) < 10 ? unitPriceSmall.format(v) : unitPriceLarge.format(v);

/** A money total, or a dash when hidden. */
const total = (v: number | null) => (v === null ? "—" : formatMoney(v));

export function ConvertQuoteDialog({
  quote,
  open,
  onOpenChange,
  onConverted,
}: ConvertQuoteDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Convert quote {quote.reference} to a spec</DialogTitle>
          <DialogDescription>
            The spec gets the description, sizes, route and the price breaks you pick (prices
            pinned). You can also raise the customer's order for one break.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ConvertForm
            quote={quote}
            onClose={() => onOpenChange(false)}
            onConverted={onConverted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConvertForm({
  quote,
  onClose,
  onConverted,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onConverted: (result: ConvertQuoteResult) => void;
}) {
  const convert = useAtomSet(convertQuoteAtom, { mode: "promiseExit" });
  // Raising the order too is order entry (`orders.edit`).
  const access = useAccess();
  const canOrder = access.can("orders.edit");
  const canConvert = access.canCall("convertProspect");
  const setup = useAtomValue(quotingSetupAtom);
  const leadDays = AsyncResult.isSuccess(setup) ? setup.value.settings.leadTimeDays : 15;
  const breaks = quote.breaks.filter((b) => b.quantity > 0);

  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(breaks.slice(0, MAX_SPEC_BREAKS).map((b) => b.seq)),
  );
  const [withOrder, setWithOrder] = useState(false);
  const [orderSeq, setOrderSeq] = useState<number | null>(breaks[0]?.seq ?? null);
  const [orderQty, setOrderQty] = useState(String(breaks[0]?.quantity ?? ""));
  const [requiredDate, setRequiredDate] = useState(() => addDays(todayIso(), leadDays));
  const [poRef, setPoRef] = useState("");
  const [pending, setPending] = useState(false);
  // A prospect becomes a customer at its first PO (go-live questionnaire S3): before the order.
  const account = useAtomValue(
    withOrder && quote.customerCode !== null
      ? (customerAtom(quote.customerCode as CustomerCode) as Atom.Atom<
          AsyncResult.AsyncResult<Customer | null, unknown>
        >)
      : noAccountAtom,
  );
  const [converted, setConverted] = useState(false);
  const prospect =
    !converted && AsyncResult.isSuccess(account) && account.value?.accountType === "prospect"
      ? account.value
      : null;
  const ids = { qty: useId(), date: useId(), po: useId(), brk: useId(), order: useId() };

  const blocked = quote.needsApproval
    ? "This quote needs approval before it can be converted. Submit it for approval first."
    : quote.customerCode === null
      ? "Pick the customer on the quote first: a spec belongs to a customer."
      : breaks.length === 0
        ? "This quote has no priced breaks. Add a quantity and save it first."
        : quote.status === "lost"
          ? "This quote is marked lost. Move it back to draft first."
          : null;

  const toggle = (seq: number, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(seq);
    else next.delete(seq);
    setChosen(next);
  };

  const orderBreak = breaks.find((b) => b.seq === orderSeq);
  const qty = Number(orderQty);
  const qtyOk = Number.isInteger(qty) && qty > 0;

  const go = async () => {
    if (chosen.size === 0) {
      toast.error("Pick at least one price break for the spec");
      return;
    }
    if (withOrder && (!orderBreak || !qtyOk)) {
      toast.error("Pick the break and a whole quantity for the order");
      return;
    }
    const allChosen = chosen.size === breaks.length;
    const payload: ConvertQuoteInput = {
      quoteNo: quote.quoteNo,
      ...(allChosen
        ? {}
        : { breakSeqs: breaks.filter((b) => chosen.has(b.seq)).map((b) => b.seq) }),
      ...(withOrder && orderBreak
        ? {
            order: {
              breakSeq: orderBreak.seq,
              quantity: qty,
              ...(requiredDate === "" ? {} : { requiredDate: requiredDate as IsoDate }),
              ...(poRef.trim() === "" ? {} : { customerOrderRef: poRef.trim() }),
            },
          }
        : {}),
    };
    setPending(true);
    const exit = await convert({ payload, reactivityKeys: convertQuoteKeys(quote.quoteNo) });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const r = exit.value;
      toast.success(`Quote ${quote.reference} converted`, {
        description: (
          <span className="flex flex-wrap gap-x-3">
            <Link
              to="/specs/$specNo"
              params={{ specNo: String(r.specNo) }}
              className="underline underline-offset-4"
            >
              Spec {r.specNo}
            </Link>
            {r.salesOrderNo !== null && (
              <Link
                to="/orders/$orderNo"
                params={{ orderNo: String(r.salesOrderNo) }}
                className="underline underline-offset-4"
              >
                Order {r.salesOrderNo}
              </Link>
            )}
          </span>
        ),
        duration: 10_000,
      });
      onConverted(r);
      onClose();
      return;
    }
    toast.error("Couldn't convert the quote", { description: describeExit(exit) ?? undefined });
  };

  if (blocked) {
    return (
      <>
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">{blocked}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }

  const atMax = chosen.size >= MAX_SPEC_BREAKS;

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {quote.specNo !== null && (
        <p className="bg-info-soft text-info-ink rounded-md px-3 py-2 text-sm">
          Already converted to{" "}
          <Link
            to="/specs/$specNo"
            params={{ specNo: String(quote.specNo) }}
            className="font-medium underline underline-offset-4"
          >
            spec {quote.specNo}
          </Link>
          . Converting again makes another spec.
        </p>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">
          Price breaks for the spec{" "}
          <span className="text-muted-foreground font-normal">
            ({chosen.size} of {breaks.length}
            {breaks.length > MAX_SPEC_BREAKS ? `, at most ${MAX_SPEC_BREAKS}` : ""})
          </span>
        </legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {breaks.map((b) => {
            const on = chosen.has(b.seq);
            const id = `${ids.brk}-${b.seq}`;
            return (
              <label
                key={b.seq}
                htmlFor={id}
                className="hover:bg-accent/50 flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm"
              >
                <Checkbox
                  id={id}
                  checked={on}
                  disabled={!on && atMax}
                  onCheckedChange={(v) => toggle(b.seq, v === true)}
                />
                <span className="tabular-nums">
                  <span className="font-medium">{formatInteger(b.quantity)}</span>
                  <span className="text-muted-foreground"> @ {unitPrice(b.unitPrice)}</span>
                </span>
                <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                  {total(b.total)}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {canOrder && (
        <div className="grid gap-3 rounded-md border p-3">
          <div className="flex items-center gap-3">
            <Checkbox
              id={ids.order}
              checked={withOrder}
              onCheckedChange={(v) => setWithOrder(v === true)}
            />
            <Label htmlFor={ids.order} className="cursor-pointer">
              Also raise a sales order
            </Label>
          </div>
          {withOrder && prospect && (
            <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-md px-3 py-2 text-sm">
              <span className="min-w-48 flex-1">
                {prospect.name} is a prospect. Convert it to a customer before raising its first
                order.
              </span>
              {canConvert && (
                <ConvertProspectDialog customer={prospect} onConverted={() => setConverted(true)} />
              )}
            </div>
          )}
          {withOrder && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor={ids.brk}>Price break</Label>
                <Select
                  value={orderSeq === null ? "" : String(orderSeq)}
                  onValueChange={(v) => {
                    const seq = Number(v);
                    setOrderSeq(seq);
                    const b = breaks.find((x) => x.seq === seq);
                    if (b) setOrderQty(String(b.quantity));
                  }}
                >
                  <SelectTrigger id={ids.brk} className="w-full">
                    <SelectValue placeholder="Pick a break" />
                  </SelectTrigger>
                  <SelectContent>
                    {breaks.map((b) => (
                      <SelectItem key={b.seq} value={String(b.seq)}>
                        {formatInteger(b.quantity)} @ {unitPrice(b.unitPrice)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={ids.qty}>Quantity</Label>
                <Input
                  id={ids.qty}
                  inputMode="numeric"
                  value={orderQty}
                  aria-invalid={!qtyOk || undefined}
                  onChange={(e) => setOrderQty(e.target.value.replace(/[^\d]/g, ""))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={ids.date}>Required by</Label>
                <Input
                  id={ids.date}
                  type="date"
                  value={requiredDate}
                  onChange={(e) => setRequiredDate(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={ids.po}>Customer PO / reference</Label>
                <Input id={ids.po} value={poRef} onChange={(e) => setPoRef(e.target.value)} />
              </div>
              {orderBreak && orderBreak.unitPrice !== null && qtyOk && (
                <p className="text-muted-foreground text-xs sm:col-span-2">
                  Order value about {formatMoney(qty * orderBreak.unitPrice)} at{" "}
                  {unitPrice(orderBreak.unitPrice)} each.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending || chosen.size === 0 || (withOrder && prospect !== null)}
        >
          {pending ? "Converting…" : withOrder ? "Create spec and order" : "Create spec"}
        </Button>
      </DialogFooter>
    </form>
  );
}
