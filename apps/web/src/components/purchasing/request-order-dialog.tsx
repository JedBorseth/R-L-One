import { useAtomSet } from "@effect/atom-react";
import type {
  IsoDate,
  PriceCurrency,
  SupplierRequest,
  SupplierRequestChoice,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { QueryView } from "@/components/query-view";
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
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn, priceInMoney, todayIso } from "@/lib/format";
import { pricedPerWords } from "@/lib/units";
import { whoCan } from "@/lib/who-can";
import { estimatingKey } from "@/rpc/estimating";
import {
  keepSupplierRequestPricesAtom,
  purchasingKey,
  raiseSupplierRequestOrderAtom,
  supplierRequestChoicesAtom,
  supplierRequestsKey,
} from "@/rpc/purchasing";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { requestItemName, requestQuantity } from "./request-item";

/** Everything that shows a supplier's price: purchasing, board prices and the quoting price lists. */
const priceKeys = [supplierRequestsKey, purchasingKey, estimatingKey, quotingSetupKey];

/** Which price of an item is used; `seq` null leaves the item out. */
interface Pick {
  readonly seq: number | null;
  /** Another quantity than the one priced, as typed; "" for that one. */
  readonly quantity: string;
}

/**
 * Buys at a supplier's prices: one price an item, onto a new purchase order, and kept as the
 * supplier's price from now on unless that is unticked. With `mode` "keep", only the second.
 */
export function RequestOrderDialog({
  request,
  mode,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly mode: "order" | "keep";
  readonly onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "order"
              ? `Raise a PO to ${request.supplierName}`
              : `Keep ${request.supplierName}'s prices`}
          </DialogTitle>
          <DialogDescription>
            {mode === "order"
              ? `At the prices on request ${request.requestNo}. Pick the quantity to order for each item.`
              : `The prices on request ${request.requestNo} become the ones purchase orders and quotes start from. Pick one for each item.`}
          </DialogDescription>
        </DialogHeader>
        <QueryView atom={supplierRequestChoicesAtom(request.requestNo)}>
          {(choices) => (
            <OrderForm request={request} choices={choices} mode={mode} onClose={onClose} />
          )}
        </QueryView>
      </DialogContent>
    </Dialog>
  );
}

function OrderForm({
  request,
  choices,
  mode,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly choices: ReadonlyArray<SupplierRequestChoice>;
  readonly mode: "order" | "keep";
  readonly onClose: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const { can } = useAccess();
  const mayKeep = can("purchasing.decide") || can("rates.edit");
  const { buying } = useCadRates();
  const currency = buying(request);
  const raise = useAtomSet(raiseSupplierRequestOrderAtom, { mode: "promiseExit" });
  const keep = useAtomSet(keepSupplierRequestPricesAtom, { mode: "promiseExit" });
  /** Why a price can't be used here; null when it can. */
  const problemOf = (c: SupplierRequestChoice) =>
    mode === "order"
      ? c.orderProblem
      : c.kept?.buyingThen == null
        ? c.kept?.note || "Described in words only: no price is kept for it."
        : null;
  const [picks, setPicks] = useState<ReadonlyMap<number, Pick>>(() => {
    const start = new Map<number, Pick>();
    for (const c of choices) {
      if (start.get(c.itemSeq)?.seq == null) {
        start.set(c.itemSeq, { seq: problemOf(c) === null ? c.seq : null, quantity: "" });
      }
    }
    return start;
  });
  const [dueOn, setDueOn] = useState("");
  const [keepPrices, setKeepPrices] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setPick = (itemSeq: number, pick: Pick) => setPicks(new Map(picks).set(itemSeq, pick));

  const chosen = [...picks.values()].flatMap((pick) => {
    const choice = choices.find((c) => c.seq === pick.seq);
    return choice ? [{ choice, pick }] : [];
  });
  const keepable = chosen.filter(({ choice }) => choice.kept?.buyingThen != null);

  const submit = async () => {
    setError(null);
    if (chosen.length === 0) return setError("Pick a price for at least one item.");
    const lines: Array<{ seq: number; quantity?: number }> = [];
    for (const { choice, pick } of chosen) {
      const typed = pick.quantity.trim().replaceAll(",", "");
      const quantity = Number(typed);
      if (typed !== "" && !(Number.isFinite(quantity) && quantity > 0)) {
        return setError(`"${pick.quantity.trim()}" can't be read as a quantity.`);
      }
      lines.push({ seq: choice.seq, ...(typed === "" ? {} : { quantity }) });
    }
    setBusy(true);
    if (mode === "keep") {
      const exit = await keep({
        payload: { requestNo: request.requestNo, seqs: lines.map((l) => l.seq) },
        reactivityKeys: priceKeys,
      });
      setBusy(false);
      if (Exit.isFailure(exit)) return setError(describeExit(exit));
      toast.success(
        `${request.supplierName}'s ${lines.length === 1 ? "price is" : "prices are"} kept`,
      );
      return onClose();
    }
    const exit = await raise({
      payload: {
        requestNo: request.requestNo,
        lines,
        ...(dueOn ? { dueOn: dueOn as IsoDate } : {}),
        ...(mayKeep && keepPrices && keepable.length > 0 ? { keepPrices: true } : {}),
      },
      reactivityKeys: priceKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    const { poNo, pricesKept } = exit.value;
    toast.success(`PO ${poNo} raised`, {
      description:
        pricesKept === 0
          ? "Look it over, then print or email it."
          : `${pricesKept === 1 ? "Its price is" : `Its ${pricesKept} prices are`} kept as ${request.supplierName}'s from now on.`,
    });
    onClose();
    void navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {request.items.map((item) => {
        const answers = choices.filter((c) => c.itemSeq === item.seq);
        const pick = picks.get(item.seq);
        const choice = answers.find((c) => c.seq === pick?.seq);
        const priced = request.breaks.find((b) => b.seq === choice?.seq);
        const problem = answers.length === 0 ? "No price given." : problemOf(answers[0]!);
        const field = `${id}-${item.seq}`;
        return (
          <fieldset key={item.seq} className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{requestItemName(item)}</legend>
            {problem !== null ? (
              <p className="text-muted-foreground text-sm">{problem}</p>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                  <div className="grid min-w-0 gap-1.5">
                    <Label htmlFor={`${field}-price`}>Price</Label>
                    <Select
                      value={pick?.seq == null ? "" : String(pick.seq)}
                      onValueChange={(v) =>
                        setPick(item.seq, { seq: v === "none" ? null : Number(v), quantity: "" })
                      }
                    >
                      <SelectTrigger id={`${field}-price`} className="w-full">
                        <SelectValue placeholder="Leave it out" />
                      </SelectTrigger>
                      <SelectContent>
                        {answers.map((c) => {
                          const b = request.breaks.find((x) => x.seq === c.seq)!;
                          return (
                            <SelectItem key={c.seq} value={String(c.seq)}>
                              {formatMoneyIn(b.price, currency, priceInMoney)}{" "}
                              {pricedPerWords(b.priceUnitCode)} at {requestQuantity(item, b)}
                            </SelectItem>
                          );
                        })}
                        {request.items.length > 1 && (
                          <SelectItem value="none">Leave it out</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  {mode === "order" && priced && (
                    <div className="grid gap-1.5">
                      <Label htmlFor={`${field}-quantity`}>
                        Order{item.board !== null ? " (sheets)" : ""}
                      </Label>
                      <Input
                        id={`${field}-quantity`}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={requestQuantity(undefined, priced)}
                        value={pick?.quantity ?? ""}
                        onChange={(e) =>
                          setPick(item.seq, { seq: choice!.seq, quantity: e.target.value })
                        }
                      />
                    </div>
                  )}
                </div>
                {mode === "order" && choice && pick?.quantity.trim() === "" && (
                  <p className="text-sm">
                    Comes to {formatMoneyIn(choice.value, currency)}
                    {choice.price !== null && item.board !== null
                      ? `, at ${formatMoneyIn(choice.price, currency, priceInMoney)} per MSF`
                      : ""}
                    .
                  </p>
                )}
                {choice && <KeptPrices choice={choice} currency={currency} />}
              </>
            )}
          </fieldset>
        );
      })}
      {mode === "order" && (
        <div className="grid gap-1.5 sm:w-44">
          <Label htmlFor={`${id}-due`}>Due</Label>
          <Input
            id={`${id}-due`}
            type="date"
            min={todayIso()}
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </div>
      )}
      {mode === "order" &&
        keepable.length > 0 &&
        (mayKeep ? (
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${id}-keep`}
              className="mt-0.5"
              checked={keepPrices}
              onCheckedChange={(checked) => setKeepPrices(checked === true)}
            />
            <Label htmlFor={`${id}-keep`} className="font-normal">
              Keep {keepable.length === 1 ? "this price" : "these prices"} as {request.supplierName}
              's from now on, for buying and quoting
            </Label>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            The price is for this order only: {whoCan("purchasing.decide")} can keep it for the next
            one.
          </p>
        ))}
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || chosen.length === 0}>
          {busy && <Loader2Icon className="animate-spin" />}
          {mode === "order" ? "Raise PO" : "Keep prices"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What the prices on file are now and would be, for the orders this one is like. */
function KeptPrices({
  choice: { kept },
  currency,
}: {
  readonly choice: SupplierRequestChoice;
  readonly currency: PriceCurrency;
}) {
  if (kept === null) return null;
  const change = (now: number | null, then: number | null) =>
    then === null
      ? now === null
        ? "no price"
        : `stays ${formatMoneyIn(now, currency, priceInMoney)}`
      : now !== null && Math.abs(now - then) < 1e-6
        ? `already ${formatMoneyIn(then, currency, priceInMoney)}`
        : `${now === null ? "none" : formatMoneyIn(now, currency, priceInMoney)} → ${formatMoneyIn(then, currency, priceInMoney)}`;
  const same = kept.buyingNow === kept.quotingNow && kept.buyingThen === kept.quotingThen;
  return (
    <div className="text-muted-foreground text-sm">
      <p>
        Price on file {pricedPerWords(kept.unitCode)}
        {kept.orders === "" ? "" : `, ${kept.orders}`}:{" "}
        {same
          ? change(kept.buyingNow, kept.buyingThen)
          : `buying ${change(kept.buyingNow, kept.buyingThen)}; quoting ${change(kept.quotingNow, kept.quotingThen)}`}
        .
      </p>
      {kept.note !== "" && <p>{kept.note}</p>}
    </div>
  );
}
