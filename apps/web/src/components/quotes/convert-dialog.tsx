import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  ConversionBoard,
  ConvertQuoteInput,
  ConvertQuoteResult,
  Customer,
  CustomerCode,
  DeliveryAddress,
  IsoDate,
  Quote,
  QuoteConversionPreview,
  Style,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { CreditStatusBadge, creditStatusMeta } from "@/components/customers/customer-meta";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { useOpenCreditOverride } from "@/components/finance/use-credit-override";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
import { cn } from "@/lib/utils";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { stylesAtom } from "@/rpc/estimating";
import {
  conversionPreviewQuery,
  convertQuoteAtom,
  convertQuoteKeys,
  quotingSetupAtom,
} from "@/rpc/quote-workflow";
import { convertedItem } from "./converted-spec";

/** Turn a quote into a spec (and optionally an order). OWNER: quote workflow web agent. */
export interface ConvertQuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConverted: (result: ConvertQuoteResult) => void;
}

/** A quote with no customer has no account to read. */
const noAccountAtom: Atom.Atom<AsyncResult.AsyncResult<Customer | null, unknown>> = Atom.make(
  AsyncResult.success(null),
);
const noAddressesAtom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>> =
  Atom.make(AsyncResult.success([]));

/** How the product is supplied: made here, or bought in (1.8). */
type Supply = "make" | "receive_to_stock" | "supplier_despatch";
const supplyLabels: Record<Supply, string> = {
  make: "Make it here",
  receive_to_stock: "Buy it in, receive into stock",
  supplier_despatch: "Buy it in, the supplier ships it",
};

/** A board choice as one string, for the picker: "supplier:12" or "stock:7". */
const boardKey = (b: { readonly kind: string; readonly id: number }) => `${b.kind}:${b.id}`;

const boardText = (b: ConversionBoard) =>
  b.kind === "stock"
    ? `${b.grade} · stock ${b.partNo ?? ""}${
        b.sheetW !== null && b.sheetL !== null ? ` (${b.sheetW} × ${b.sheetL} in)` : ""
      }`
    : `${b.grade} · ${b.supplierName ?? b.supplierCode ?? ""}`;

const addressText = (a: DeliveryAddress) =>
  [a.name, a.addressLines.find((l) => l.trim() !== "")].filter(Boolean).join(", ");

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
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Convert quote {quote.reference} to an item</DialogTitle>
          <DialogDescription>
            The item gets the board, style, sizes, packing, route and the price breaks you pick
            (prices pinned). You can also raise the customer's order for one break.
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
  const previewResult = useAtomValue(conversionPreviewQuery(quote.quoteNo));
  const preview = AsyncResult.isSuccess(previewResult) ? previewResult.value : null;
  const stylesResult = useAtomValue(stylesAtom({}));
  const styles = AsyncResult.isSuccess(stylesResult) ? stylesResult.value : [];

  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(breaks.slice(0, MAX_SPEC_BREAKS).map((b) => b.seq)),
  );
  // Whoever may enter orders raises it with the spec unless they untick it (1.3).
  const [withOrderPicked, setWithOrder] = useState(canOrder);
  const [orderSeq, setOrderSeq] = useState<number | null>(breaks[0]?.seq ?? null);
  const [orderQty, setOrderQty] = useState(String(breaks[0]?.quantity ?? ""));
  const [requiredDate, setRequiredDate] = useState(() => addDays(todayIso(), leadDays));
  const [poRef, setPoRef] = useState("");
  const [pending, setPending] = useState(false);
  const [supply, setSupply] = useState<Supply>("make");
  // Each of these follows the preview's suggestion until the user changes it.
  const [boardPicked, setBoard] = useState<string | null | undefined>(undefined);
  const [stylePicked, setStyle] = useState<number | null | undefined>(undefined);
  const [palletPicked, setPallet] = useState<string | undefined>(undefined);
  const [diePicked, setDie] = useState<string | undefined>(undefined);
  const [addressPicked, setAddress] = useState<number | null | undefined>(undefined);

  const account = useAtomValue(
    quote.customerCode !== null
      ? (customerAtom(quote.customerCode as CustomerCode) as Atom.Atom<
          AsyncResult.AsyncResult<Customer | null, unknown>
        >)
      : noAccountAtom,
  );
  const customer = AsyncResult.isSuccess(account) ? account.value : null;
  const addressesResult = useAtomValue(
    quote.customerCode !== null
      ? (deliveryAddressesAtom(quote.customerCode as CustomerCode) as Atom.Atom<
          AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>
        >)
      : noAddressesAtom,
  );
  const addresses = AsyncResult.isSuccess(addressesResult)
    ? addressesResult.value.filter((a) => a.active)
    : [];
  const defaultAddress = addresses.find((a) => a.isDefault) ?? null;
  const addressId = addressPicked !== undefined ? addressPicked : (defaultAddress?.id ?? null);

  // An account on stop still takes the one order a credit override lets through (PCKs017).
  const stopped = customer?.creditStatus === "on_stop";
  const override = useOpenCreditOverride(quote.customerCode ?? undefined, "order", stopped);
  const onStop = stopped && override === null;
  const withOrder = canOrder && withOrderPicked && !onStop;
  const [converted, setConverted] = useState(false);
  // A prospect becomes a customer at its first PO (go-live questionnaire S3): before the order.
  const prospect =
    withOrder && !converted && customer?.accountType === "prospect" ? customer : null;
  const ids = {
    qty: useId(),
    date: useId(),
    po: useId(),
    brk: useId(),
    order: useId(),
    supply: useId(),
    board: useId(),
    style: useId(),
    pallet: useId(),
    die: useId(),
    address: useId(),
  };

  const making = supply === "make";
  const boardChoice =
    boardPicked !== undefined
      ? boardPicked
      : preview?.suggestedBoard
        ? boardKey(preview.suggestedBoard)
        : null;
  const board = preview?.boards.find((b) => boardKey(b) === boardChoice) ?? null;
  const boardMissing = making && preview?.boardRequired === true && board === null;
  const styleId = stylePicked !== undefined ? stylePicked : (preview?.suggestedStyleId ?? null);
  const pallet =
    palletPicked ?? (preview && preview.palletQty > 0 ? String(preview.palletQty) : "");
  const dieRef = diePicked ?? preview?.dieRef ?? "";
  const unrouted = making ? (preview?.steps.filter((st) => st.problem !== null) ?? []) : [];

  const blocked = quote.needsApproval
    ? "This quote needs approval before it can be converted. Submit it for approval first."
    : quote.customerCode === null
      ? "Pick the customer on the quote first: an item belongs to a customer."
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
      toast.error("Pick at least one price break for the item");
      return;
    }
    if (withOrder && (!orderBreak || !qtyOk)) {
      toast.error("Pick the break and a whole quantity for the order");
      return;
    }
    if (boardMissing) {
      toast.error("Pick the board the job is cut from");
      return;
    }
    const allChosen = chosen.size === breaks.length;
    const palletQty = pallet.trim() === "" ? 0 : Number(pallet);
    const payload: ConvertQuoteInput = {
      quoteNo: quote.quoteNo,
      ...(allChosen
        ? {}
        : { breakSeqs: breaks.filter((b) => chosen.has(b.seq)).map((b) => b.seq) }),
      // Without the preview the server falls back to its own suggestions.
      ...(preview === null
        ? {}
        : {
            ...(making && board?.kind === "supplier" ? { supplierMaterialId: board.id } : {}),
            ...(making && board?.kind === "stock" ? { stockBoardPartId: board.id } : {}),
            styleId,
            ...(Number.isInteger(palletQty) && palletQty >= 0 ? { palletQty } : {}),
            dieRef: dieRef.trim(),
          }),
      ...(AsyncResult.isSuccess(addressesResult) ? { deliveryAddressId: addressId } : {}),
      ...(making ? {} : { boughtIn: supply }),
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
              Item {convertedItem(quote, r.specNo)}
            </Link>
            {r.salesOrderNo !== null ? (
              <Link
                to="/orders/$orderNo"
                params={{ orderNo: String(r.salesOrderNo) }}
                className="underline underline-offset-4"
              >
                Order {r.salesOrderNo}
              </Link>
            ) : (
              <span>waits for approval before it can be ordered</span>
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
            item {convertedItem(quote, quote.specNo)}
          </Link>
          . Converting again makes another item.
        </p>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">
          Price breaks for the item{" "}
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

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium">The job</legend>
        {AsyncResult.isInitial(previewResult) && (
          <p className="text-muted-foreground text-sm">Reading the quote…</p>
        )}
        {AsyncResult.isFailure(previewResult) && (
          <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
            Couldn't read what the quote holds. Converting picks the board and style that match it.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor={ids.supply}>Supply</Label>
            <Select value={supply} onValueChange={(v) => setSupply(v as Supply)}>
              <SelectTrigger id={ids.supply} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(supplyLabels) as Array<Supply>).map((k) => (
                  <SelectItem key={k} value={k}>
                    {supplyLabels[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!making && (
              <p className="text-muted-foreground text-xs">
                A bought-in item raises no job: its order line goes to purchasing. It gets no board
                or route.
              </p>
            )}
          </div>
          {making && preview !== null && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor={ids.board}>Board{preview.boardRequired ? "" : " (optional)"}</Label>
              <BoardPicker
                id={ids.board}
                preview={preview}
                value={boardChoice}
                invalid={boardMissing}
                onChange={setBoard}
              />
              <p
                className={cn(
                  "text-xs",
                  boardMissing ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {preview.boardLabel ? `Quoted on ${preview.boardLabel}. ` : ""}
                {boardMissing
                  ? "No RL One board matches it: pick the board to buy, so the job reaches Board to order."
                  : board?.kind === "stock"
                    ? "Cut from stock sheets."
                    : board !== null
                      ? "Bought for the job on Board to order."
                      : ""}
              </p>
            </div>
          )}
          {preview !== null && (
            <div className="grid gap-1.5">
              <Label htmlFor={ids.style}>Style</Label>
              <StylePicker
                id={ids.style}
                styles={styles}
                value={styleId}
                quoteStyle={preview.style}
                onChange={setStyle}
              />
            </div>
          )}
          {making && preview !== null && (
            <div className="grid gap-1.5">
              <Label htmlFor={ids.pallet}>Pallet quantity</Label>
              <Input
                id={ids.pallet}
                inputMode="numeric"
                placeholder="Per pallet"
                value={pallet}
                onChange={(e) => setPallet(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
          )}
          {making && preview?.dieCut && (
            <div className="grid gap-1.5">
              <Label htmlFor={ids.die}>Die number</Label>
              <Input
                id={ids.die}
                placeholder="New die"
                value={dieRef}
                onChange={(e) => setDie(e.target.value)}
              />
            </div>
          )}
          {preview !== null && preview.colours > 0 && making && (
            <p className="text-muted-foreground text-xs sm:col-span-2">
              Printed {preview.colours} colour{preview.colours === 1 ? "" : "s"}: name the colours
              on the item.
            </p>
          )}
        </div>
        {unrouted.length > 0 && preview !== null && (
          <div
            role="alert"
            className="bg-warning-soft text-warning-ink grid gap-1 rounded-md px-3 py-2 text-sm"
          >
            <p className="font-medium">
              {unrouted.length === 1 ? "One step has" : `${unrouted.length} steps have`} no RL One
              machine, so {unrouted.length === 1 ? "it stays" : "they stay"} off the route and
              planning won't see {unrouted.length === 1 ? "it" : "them"}:
            </p>
            <ul className="list-disc pl-5">
              {unrouted.map((st) => (
                <li key={st.label}>
                  {st.label}
                  {st.problem === "unknown_machine" && st.machineCode
                    ? ` (machine ${st.machineCode} is not in RL One)`
                    : ""}
                </li>
              ))}
            </ul>
            <p>
              Set the machines on{" "}
              <Link to="/setup/quoting-rates" className="font-medium underline underline-offset-4">
                Setup › Quoting rates
              </Link>{" "}
              and convert again, or add the steps on the item.
            </p>
          </div>
        )}
      </fieldset>

      {quote.customerCode !== null && (
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm font-medium">Customer</legend>
          {customer && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>{customer.name}</span>
              <span className="text-muted-foreground">credit</span>
              <CreditStatusBadge status={customer.creditStatus} />
              {customer.creditStatus !== "clear" && (
                <span className="text-muted-foreground text-xs">
                  {creditStatusMeta[customer.creditStatus].hint}
                </span>
              )}
            </div>
          )}
          {onStop && canOrder && (
            <p className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm">
              {customer?.name} is on stop, so no order can be raised. The item can still be made
              ready.
            </p>
          )}
          {AsyncResult.isSuccess(addressesResult) && (
            <div className="grid gap-1.5">
              <Label htmlFor={ids.address}>Delivery address</Label>
              <Select
                value={addressId === null ? "none" : String(addressId)}
                onValueChange={(v) => setAddress(v === "none" ? null : Number(v))}
              >
                <SelectTrigger id={ids.address} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {addresses.length === 0 ? "No delivery addresses on file" : "None"}
                  </SelectItem>
                  {addresses.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.number} · {addressText(a)}
                      {a.isDefault ? " (default)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </fieldset>
      )}

      {canOrder ? (
        <div className="grid gap-3 rounded-md border p-3">
          <div className="flex items-center gap-3">
            <Checkbox
              id={ids.order}
              checked={withOrder}
              disabled={onStop}
              onCheckedChange={(v) => setWithOrder(v === true)}
            />
            <Label htmlFor={ids.order} className="cursor-pointer">
              Also raise a sales order
            </Label>
          </div>
          {!withOrder && <WaitsForApproval />}
          {prospect && (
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
      ) : (
        <WaitsForApproval />
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending || chosen.size === 0 || prospect !== null || boardMissing}
        >
          {pending ? "Converting…" : withOrder ? "Create item and order" : "Create item"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Converting without an order leaves a pending spec: say who picks it up (1.3). */
function WaitsForApproval() {
  return (
    <p className="text-muted-foreground text-sm">
      The item starts pending. It waits for Sales or Estimating to approve it on the item page; then
      the order can be entered from the item.
    </p>
  );
}

/** Every active board, those matching the quote first, searchable. */
function BoardPicker({
  id,
  preview,
  value,
  invalid,
  onChange,
}: {
  readonly id: string;
  readonly preview: QuoteConversionPreview;
  readonly value: string | null;
  readonly invalid: boolean;
  readonly onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = preview.boards.find((b) => boardKey(b) === value) ?? null;
  const matching = preview.boards.filter((b) => b.matches);
  const others = preview.boards.filter((b) => !b.matches);
  const item = (b: ConversionBoard) => (
    <CommandItem
      key={boardKey(b)}
      value={`${boardKey(b)} ${boardText(b)}`}
      onSelect={() => {
        onChange(boardKey(b));
        setOpen(false);
      }}
    >
      <CheckIcon className={cn("size-4", boardKey(b) === value ? "opacity-100" : "opacity-0")} />
      <span className="truncate">{boardText(b)}</span>
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          {selected ? (
            <span className="truncate">{boardText(selected)}</span>
          ) : (
            <span className="text-muted-foreground">
              {preview.boardRequired ? "Pick the board" : "No board"}
            </span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search grade, supplier or part…" />
          <CommandList>
            <CommandEmpty>No boards match.</CommandEmpty>
            {!preview.boardRequired && (
              <CommandGroup>
                <CommandItem
                  value="__none no board"
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", value === null ? "opacity-100" : "opacity-0")}
                  />
                  <span className="text-muted-foreground">No board</span>
                </CommandItem>
              </CommandGroup>
            )}
            {matching.length > 0 && (
              <CommandGroup heading="Matches the quote">{matching.map(item)}</CommandGroup>
            )}
            {others.length > 0 && (
              <CommandGroup heading="Other boards">{others.map(item)}</CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** The RL One style, searchable; the quote's own style words as a hint. */
function StylePicker({
  id,
  styles,
  value,
  quoteStyle,
  onChange,
}: {
  readonly id: string;
  readonly styles: ReadonlyArray<Style>;
  readonly value: number | null;
  readonly quoteStyle: string;
  readonly onChange: (value: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = styles.find((st) => st.id === value) ?? null;
  const text = (st: Style) => `${st.styleNo} · ${st.fluteCode} · ${st.description}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          {selected ? (
            <span className="truncate">{text(selected)}</span>
          ) : (
            <span className="text-muted-foreground truncate">
              {quoteStyle ? `None (quoted as ${quoteStyle})` : "None"}
            </span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search style number or name…" />
          <CommandList>
            <CommandEmpty>No styles match.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__none no style"
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                <CheckIcon className={cn("size-4", value === null ? "opacity-100" : "opacity-0")} />
                <span className="text-muted-foreground">None</span>
              </CommandItem>
              {styles.map((st) => (
                <CommandItem
                  key={st.id}
                  value={`${st.id} ${text(st)}`}
                  onSelect={() => {
                    onChange(st.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", st.id === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{text(st)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
