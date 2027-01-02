import { useAtomValue } from "@effect/atom-react";
import {
  type DraftDespatch,
  type IsoDate,
  type PalletTake,
  plannedPallets,
  shippingStop,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { CarrierGapsWarning } from "@/components/delivery/carrier-gaps";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { fillColumn, OneLine } from "@/components/one-line";
import { ShippingWithoutPoWarning } from "@/components/orders/po-warnings";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { TickLabel } from "@/components/tick-box";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { qty, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
import { numberTyped } from "@/lib/number-typed";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  confirmDraftDespatchAtom,
  despatchKey,
  linePalletsAtom,
  noLinePalletsAtom,
} from "@/rpc/despatch";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { tripsKey } from "@/rpc/trips";
import { LoadedPallets, loadsOf, palletsToSend } from "./loaded-pallets";
import { draftLabel, invoiceRaised, isDay, shipDateTick } from "./model";
import { answersFor, NOT_ANSWERED, ShippingStops } from "./shipping-stops";
import { draftedRest, type Rest, restUnanswered, ShortChoice } from "./short-choice";
import { notSentSupply, SUPPLIER_NOT_SENT, SupplierNotSent, unsentPos } from "./supplier-not-sent";
import { useDespatchCustomer } from "./use-despatch-customer";

interface PickedLine {
  readonly include: boolean;
  readonly quantity: number | undefined;
  /** The pallet count; null until somebody types one: the draft's, or what the pallets come to. */
  readonly pallets: number | undefined | null;
  /** The pallets it came off, as the pick list has them until somebody says otherwise. */
  readonly loaded: ReadonlyArray<PalletTake>;
  /**
   * What becomes of the rest when less than the line is owed was loaded (PCKt028's complete tick):
   * as said when it was drafted, else unsaid until somebody picks.
   */
  readonly rest: Rest | undefined;
  /** The customer's PO, for an order line that has none. */
  readonly customerPo: string;
}

/**
 * What the order line is still owed after this, when the line may be closed on it: not while other
 * instalments of its call-off schedule are still to go, which closing it would drop.
 */
const shortBy = (line: DraftDespatch["lines"][number], entry: PickedLine): number =>
  !entry.include ||
  entry.quantity === undefined ||
  entry.quantity <= 0 ||
  (line.moreToDeliver ?? (line.callOffId !== null || line.unscheduled))
    ? 0
    : Math.max(Math.round((line.outstanding - entry.quantity) * 100) / 100, 0);

/**
 * Confirm the draft with what was loaded (PCKt028): quantities and pallets as picked, lines
 * left behind unticked. The server makes the despatch with every check a new despatch gets
 * (stock, over/under allowance, credit stop) and raises its invoice.
 */
export function ConfirmDraftDialog({
  draft,
  open,
  onOpenChange,
}: {
  readonly draft: DraftDespatch;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-5xl">
        {open && (
          <ConfirmDraftBody
            draft={draft}
            onBusyChange={setBusy}
            onCancel={() => onOpenChange(false)}
            onConfirmed={(despatchNo) => {
              onOpenChange(false);
              void navigate({
                to: "/despatches/$despatchNo",
                params: { despatchNo: String(despatchNo) },
              });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the dialog holds, for a dialog of its own or another's (a planning view's Ship button). */
export function ConfirmDraftBody({
  draft,
  onCancel,
  onConfirmed,
  onBusyChange,
  cancelLabel = "Back",
}: {
  readonly draft: DraftDespatch;
  readonly onCancel: () => void;
  /** The BOL was made: `despatchNo`. */
  readonly onConfirmed: (despatchNo: number) => void;
  /** While the server is asked, the dialog should not close. */
  readonly onBusyChange?: (busy: boolean) => void;
  readonly cancelLabel?: string;
}) {
  const confirm = useSave(
    confirmDraftDespatchAtom,
    [despatchKey, stockKey, tripsKey, productionKey],
    stockErrors,
  );
  const { busy } = confirm;
  useSavingDialog(busy);
  const { customer } = useDespatchCustomer(draft.customerCode);
  const { canCall } = useAccess();
  const deliveryMethod = draft.deliveryTerms.deliveryMethod ?? customer?.deliveryMethod;
  const freightTerms = draft.deliveryTerms.freightTerms ?? customer?.freightTerms;
  const today = todayIso();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const [lines, setLines] = useState<ReadonlyArray<PickedLine>>(() =>
    draft.lines.map((l) => ({
      include: !l.closed,
      quantity: l.quantity,
      pallets: null,
      loaded: l.picks,
      rest: draftedRest(l),
      customerPo: "",
    })),
  );
  const [despatchDate, setDespatchDate] = useState<string>(draft.despatchDate);
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [answers, setAnswers] = useState(NOT_ANSWERED);
  const unsent = unsentPos(
    draft.lines.map((l, i) =>
      lines[i]?.include ? notSentSupply(l.dropShipSupply, l.dropShip) : null,
    ),
  );
  const [supplierHasOrder, setSupplierHasOrder] = useState(false);
  // The order lines that ship from our stock, as the dialog opened.
  const [stocked] = useState(() =>
    draft.lines.flatMap((l) => (l.dropShip || l.closed ? [] : [l.salesOrderLineId])),
  );
  const linePallets = useAtomValue(
    useMemo(
      () => (stocked.length > 0 ? linePalletsAtom(stocked, draft.draftNo) : noLinePalletsAtom),
      [stocked, draft.draftNo],
    ),
  );
  const loads = loadsOf(
    draft.lines.map((l, i) => ({
      salesOrderLineId: l.salesOrderLineId,
      quantity: lines[i]!.include && !l.dropShip ? (lines[i]!.quantity ?? 0) : 0,
      chosen: lines[i]!.loaded,
    })),
    AsyncResult.getOrElse(linePallets, () => []),
  );

  /**
   * A line's pallet count: as typed, else the draft's while it goes out as drafted. Loaded
   * differently, it is what the pallets come to (undefined: the server counts them).
   */
  const palletsOf = (i: number): number | undefined => {
    const [line, entry] = [draft.lines[i]!, lines[i]!];
    if (entry.pallets !== null) return entry.pallets;
    return entry.quantity === line.quantity && entry.loaded === line.picks
      ? (line.palletCount ?? undefined)
      : plannedPallets(line.piecesPerPallet, loads[i]!.takes);
  };

  /** Each line of the draft, with what is entered for it. */
  const rows = draft.lines.map((line, i) => ({
    line,
    entry: lines[i]!,
    load: loads[i]!,
    pallets: palletsOf(i),
    short: shortBy(line, lines[i]!),
    ref: `${line.orderNo}/${line.lineNo}`,
    hasPo: line.customerPo.trim() !== "",
    update: (patch: Partial<PickedLine>) =>
      setLines((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p))),
  }));
  const picked = rows.filter(({ entry }) => entry.include);

  const loadedDifferently = rows.some(
    ({ line, entry, pallets }) =>
      !entry.include ||
      entry.quantity !== line.quantity ||
      (pallets ?? null) !== (line.palletCount ?? null),
  );
  const changed =
    loadedDifferently ||
    rows.some(
      ({ line, entry }) =>
        (entry.rest === "closed") !== line.completeLine || entry.customerPo.trim() !== "",
    );

  /** What is still to put right before it can ship. */
  const problem = (): string | null => {
    if (picked.length === 0) return "Tick at least one line to ship, or cancel the draft.";
    if (picked.some(({ entry }) => entry.quantity === undefined || entry.quantity <= 0))
      return "Enter a quantity above 0 on every line ticked.";
    if (picked.some(({ pallets: n }) => n !== undefined && !(Number.isInteger(n) && n >= 0)))
      return "Pallets must be a whole number, 0 or more.";
    const unsaid = picked.find(({ short, entry }) => short > 0 && entry.rest === undefined);
    if (unsaid) return restUnanswered(unsaid.ref, unsaid.short);
    if (!isDay(despatchDate)) return "Pick the ship date.";
    if (despatchDate !== today && !dateConfirmed)
      return `Tick “${shipDateTick(despatchDate)}” or set the ship date to today.`;
    return (
      shippingStop(draft, answers) ??
      (unsent.length > 0 && !supplierHasOrder ? `${SUPPLIER_NOT_SENT}.` : null)
    );
  };

  const submit = async () => {
    const wrong = problem();
    if (wrong !== null) return confirm.refuse(wrong);
    const saving = confirm.run({
      draftNo: draft.draftNo,
      ...answersFor(draft, answers),
      ...(unsent.length > 0 ? { supplierHasOrder } : {}),
      despatchDate: despatchDate as IsoDate,
      idempotencyKey,
      lines: picked.map(({ line, entry, load, pallets, short, hasPo }) => ({
        salesOrderLineId: line.salesOrderLineId,
        quantity: entry.quantity ?? 0,
        completeLine: changed ? entry.rest === "closed" && short > 0 : line.completeLine,
        ...given({
          customerPo: (!hasPo && entry.customerPo.trim()) || undefined,
          palletCount: pallets,
        }),
        ...palletsToSend(load, entry.quantity ?? 0),
      })),
    });
    onBusyChange?.(true);
    const saved = await saving;
    onBusyChange?.(false);
    if (!saved) return;
    const { despatchNo, invoiceNo } = saved.value;
    toast.success(`BOL ${despatchNo} created from ${draftLabel(draft.draftNo)}`, {
      description: invoiceNo ? invoiceRaised(invoiceNo, canCall("issueInvoices")) : undefined,
    });
    onConfirmed(despatchNo);
  };

  return (
    <div className="grid gap-4">
      <DialogHead title={<>Confirm {draftLabel(draft.draftNo)}</>}>
        Enter what was loaded, and off which pallets. This makes the BOL, takes the stock off those
        pallets and raises the invoice.
      </DialogHead>
      <ShippingStops rules={draft} answers={answers} onChange={setAnswers} />
      <SupplierNotSent unsent={unsent} has={supplierHasOrder} onChange={setSupplierHasOrder} />
      <div className="overflow-x-auto rounded-lg border">
        <table className={cn("w-full text-sm", condensedTable)}>
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
              <th className="w-8" />
              <th className="text-left">Line</th>
              <th className={cn(fillColumn, "text-left")}>Description</th>
              <th className="text-left">Customer PO</th>
              <th className="text-right">Drafted</th>
              <th className="text-right">Loaded</th>
              <th className="text-right">Pallets</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ line, entry, load, pallets, short, ref, hasPo, update }) => (
              <Fragment key={line.salesOrderLineId}>
                <tr className="border-t [&>td]:px-3 [&>td]:py-2">
                  <td>
                    <Checkbox
                      checked={entry.include}
                      disabled={line.closed}
                      onCheckedChange={(v) => update({ include: v === true })}
                      aria-label={`Ship line ${ref}`}
                    />
                  </td>
                  <td className="font-mono text-xs whitespace-nowrap">
                    {ref} {line.partNo}
                  </td>
                  <td className="text-muted-foreground">
                    <OneLine fill>
                      {line.closed ? "Order line no longer open" : line.description}
                    </OneLine>
                  </td>
                  <td className="text-muted-foreground whitespace-nowrap">
                    {hasPo ? (
                      <OneLine>{`PO ${line.customerPo}`}</OneLine>
                    ) : (
                      <Input
                        className="h-7 w-40 text-xs"
                        aria-label={`Customer PO for line ${ref}`}
                        placeholder="No customer PO: add it"
                        disabled={!entry.include}
                        value={entry.customerPo}
                        onChange={(e) => update({ customerPo: e.target.value })}
                      />
                    )}
                  </td>
                  <td className="text-muted-foreground text-right tabular">{qty(line.quantity)}</td>
                  <td className="text-right whitespace-nowrap">
                    <Input
                      type="number"
                      reads={Number.isInteger(line.outstanding) ? "whole" : "number"}
                      inputMode="decimal"
                      className="inline-flex h-8 w-24 text-right tabular"
                      aria-label={`Quantity loaded for line ${ref}`}
                      min={0}
                      step="any"
                      disabled={!entry.include}
                      value={entry.quantity ?? ""}
                      onChange={numberTyped((quantity) => update({ quantity }))}
                    />
                  </td>
                  <td className="text-right">
                    <Input
                      type="number"
                      inputMode="numeric"
                      className="h-8 w-16 text-right tabular"
                      aria-label={`Pallets for line ${ref}`}
                      min={0}
                      step={1}
                      placeholder="—"
                      disabled={!entry.include}
                      value={pallets ?? ""}
                      onChange={numberTyped((typed) => update({ pallets: typed }))}
                    />
                  </td>
                </tr>
                {short > 0 && (
                  <tr>
                    <td />
                    <td colSpan={6} className="px-3 pb-3">
                      <ShortChoice
                        lineRef={ref}
                        source={{
                          short,
                          inStock: line.dropShip ? 0 : line.inStock - (entry.quantity ?? 0),
                          jobNo: line.restJobNo ?? null,
                          poNo: line.restPoNo ?? null,
                        }}
                        value={entry.rest}
                        onChange={(rest) => update({ rest })}
                        billedAhead={line.billedAheadQty}
                        shipping={entry.quantity ?? 0}
                        note={
                          entry.rest === undefined || entry.rest !== draftedRest(line)
                            ? undefined
                            : entry.rest === "closed"
                              ? "the draft closes it"
                              : "the draft says the rest follows"
                        }
                      />
                    </td>
                  </tr>
                )}
                {entry.include && !line.dropShip && load.pallets.length > 0 && (
                  <tr>
                    <td />
                    <td colSpan={6} className="px-3 pb-3">
                      <div className="max-sm:max-w-[75vw]">
                        <LoadedPallets
                          lineRef={ref}
                          load={load}
                          whole={Number.isInteger(line.outstanding)}
                          onChange={(loaded, quantity) => update({ loaded, quantity })}
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <ShippingWithoutPoWarning
        customer={customer}
        lines={picked.flatMap(({ entry, hasPo, ref }) =>
          hasPo || entry.customerPo.trim() ? [] : [ref],
        )}
      />
      {deliveryMethod !== undefined && freightTerms !== undefined && (
        <CarrierGapsWarning
          facts={{
            deliveryMethod,
            freightTerms,
            haulier: draft.haulier,
            freightBillTo: draft.carrierDetails.freightBillTo ?? "",
          }}
          where="with Change delivery on the BOL"
        />
      )}
      <Labelled id="draft-despatch-date" label="Ship date" className="sm:w-56">
        <Input
          id="draft-despatch-date"
          type="date"
          value={despatchDate}
          onChange={(e) => {
            setDespatchDate(e.target.value);
            setDateConfirmed(false);
          }}
        />
        <ClosedDateNote date={despatchDate} />
      </Labelled>
      {despatchDate !== today && despatchDate !== "" && (
        <TickLabel
          className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-3 text-sm"
          checked={dateConfirmed}
          onChange={setDateConfirmed}
        >
          The ship date is not today; the invoice takes the same date. {shipDateTick(despatchDate)}
        </TickLabel>
      )}
      {loadedDifferently &&
        (draft.palletGroups.length > 0 || draft.lines.some((l) => l.palletGroups.length > 0)) && (
          <p className="text-muted-foreground text-xs">
            The draft's pallet breakdown no longer matches what is loaded, so it is left off.
          </p>
        )}
      <Refusal message={confirm.error} />
      <DialogButtons
        quiet
        onCancel={onCancel}
        locked={busy}
        cancel={cancelLabel}
        save="Ship and invoice"
        disabled={busy}
        onSave={submit}
      />
    </div>
  );
}
