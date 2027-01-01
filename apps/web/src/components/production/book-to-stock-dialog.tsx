import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BookToStockInput,
  type CheckWarning,
  JobCheckFacts,
  stockBookingWarnings,
  type WorksOrder,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, PackageCheckIcon } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { jobCheckFactsQuery } from "@/rpc/close-out";
import { bookToStockAtom, productionKey } from "@/rpc/production";
import { locationCodesAtom, stockKey, warehouseCodesAtom } from "@/rpc/stock";
import { CheckWarnings, LastOffCheck } from "./last-off-check";
import { PalletQuantities, type PalletSplit, usePalletSplit } from "./pallet-quantities";
import { describeFailure } from "./status";

/**
 * Why booking `quantity` more needs a reason: more than the job has made, or nothing made or
 * issued on a job with no route. Null when it needs none. `madeNow` is good being booked off
 * the last step in the same booking.
 */
export const stockWarning = (job: WorksOrder, quantity: number, madeNow = 0): string | null => {
  if (quantity <= 0) return null;
  if (job.operations.length === 0) {
    const issued = job.materialIssues.reduce((sum, i) => sum + i.quantity, 0);
    return job.bookings.length === 0 && issued <= 0
      ? "Nothing has been booked or issued on this job."
      : null;
  }
  const made = job.madeQty + madeNow;
  const waiting = made - job.bookedToStockQty;
  if (quantity <= waiting) return null;
  return made <= 0
    ? "Nothing has been booked off the last machine yet."
    : `That is ${formatInteger(quantity - Math.max(waiting, 0))} more than the job has made (${formatInteger(made)} made, ${formatInteger(job.bookedToStockQty)} already in stock).`;
};

/**
 * Says when goods the job made are not in stock yet, so a finished job does not drop out of
 * sight with its stock still on the floor.
 */
export function ToBookToStock({
  job,
  onBook,
}: {
  readonly job: WorksOrder;
  readonly onBook: (() => void) | undefined;
}) {
  const waiting = job.madeQty - job.bookedToStockQty;
  if (job.status === "cancelled" || job.sample !== null || waiting <= 0) return null;
  return (
    <div
      role="status"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <PackageCheckIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {formatInteger(waiting)} made and not booked to stock yet.
        {job.status === "complete" && " The job is complete: book its stock so it can ship."}
      </span>
      {onBook && (
        <Button size="sm" variant="outline" onClick={onBook}>
          Book to stock
        </Button>
      )}
    </div>
  );
}

/** "Book to stock" on a job: finished goods off the job into stock, on pallets. */
export function BookToStockDialog({
  job,
  open,
  onOpenChange,
  className,
  floor = false,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly className?: string;
  /** On a machine's tablet: its labels go back to the machine. */
  readonly floor?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("sm:max-w-[560px]", className)}>
        {open && <BookToStockFields job={job} floor={floor} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** The quantity typed; 0 while it isn't a whole number yet (`useStockBooking` says so). */
const toNumber = (text: string) => {
  const typed = text.trim() === "" ? 0 : Number(text);
  return Number.isInteger(typed) ? typed : 0;
};

/** Where this browser remembers "Print pallet labels" (OrderlineBOX's `printlabels`). */
const PRINT_LABELS_KEY = "rl-one.bookToStock.printLabels";

const readPrintLabels = () => {
  try {
    return localStorage.getItem(PRINT_LABELS_KEY) === "1";
  } catch {
    return false;
  }
};

/** A booking that is still to happen, counted as if it had: the stock goes in after it. */
export interface StockBookingContext {
  /** Good booked off the last step in the same booking. */
  readonly madeNow: number;
  /** Scrap booked in the same booking. */
  readonly scrapNow: number;
  /** The same booking completes the job's last step. */
  readonly finishesLastStep: boolean;
}

const NOTHING_NOW: StockBookingContext = { madeNow: 0, scrapNow: 0, finishesLastStep: false };

/** The facts the close-out checks read, as they will be once `now` is booked. */
const factsAfter = (facts: JobCheckFacts, now: StockBookingContext): JobCheckFacts =>
  now.madeNow === 0 && now.scrapNow === 0 && !now.finishesLastStep
    ? facts
    : new JobCheckFacts({
        ...facts,
        madeQty: facts.madeQty + now.madeNow,
        scrapQty: facts.scrapQty + now.scrapNow,
        lastStepDone: facts.lastStepDone || now.finishesLastStep,
      });

/**
 * A booking of finished goods to stock, as typed: the quantity, its pallet breakdown, the
 * warehouse and stock location, labels, and the close-out checks. Shared by Book to stock and
 * the booking dialog, which books a last step and its stock in one go.
 */
export interface StockBooking {
  readonly job: WorksOrder;
  readonly quantityText: string;
  readonly setQuantity: (text: string) => void;
  readonly qty: number;
  readonly split: PalletSplit;
  readonly warehouseCode: string;
  readonly setWarehouseCode: (code: string) => void;
  readonly defaultWarehouse: string | undefined;
  readonly locationCode: string;
  readonly setLocationCode: (code: string) => void;
  readonly printLabels: boolean;
  readonly setPrintLabels: (on: boolean) => void;
  readonly facts: JobCheckFacts | null;
  readonly final: boolean;
  readonly setFinal: (final: boolean) => void;
  readonly initials: string;
  readonly setInitials: (initials: string) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly warnings: ReadonlyArray<CheckWarning>;
  /** Why it can't be booked as it is; null when it can. */
  readonly problem: string | null;
  /** What the server is sent, less the idempotency key and notes. */
  readonly payload: () => Omit<BookToStockInput, "idempotencyKey" | "notes">;
}

/**
 * The state of a stock booking on `job`. The quantity starts at what the job has made and not
 * booked to stock (with `now`'s good), and follows it until someone types their own.
 */
export function useStockBooking(
  job: WorksOrder,
  now: StockBookingContext = NOTHING_NOW,
  /** False while the stock half is not wanted: its checks are not read. */
  enabled = true,
): StockBooking {
  const waiting = Math.max(0, job.madeQty + now.madeNow - job.bookedToStockQty);
  const [ownQuantity, setOwnQuantity] = useState<string | null>(null);
  // Opened straight after a booking, the job may still be refetching: until someone types a
  // quantity, it follows what is waiting.
  const quantityText = ownQuantity ?? (waiting > 0 ? String(waiting) : "");
  const [reason, setReason] = useState("");
  // Starts at the user's default location, else the default cost centre's; empty is the main
  // warehouse (WHSE). Null until someone picks one.
  const defaultLocation = useDefaultLocation();
  const [chosenLocation, setLocationCode] = useState<string | null>(null);
  const locationCode = chosenLocation ?? defaultLocation ?? "";
  // The default warehouse until someone picks another; pallets left without one are in it.
  const warehouses = AsyncResult.getOrElse(useAtomValue(warehouseCodesAtom), () => []);
  const defaultWarehouse = warehouses.find(
    (w) => w.active && w.attributes.isDefault === true,
  )?.code;
  const [chosenWarehouse, setWarehouseCode] = useState<string | null>(null);
  const warehouseCode = chosenWarehouse ?? defaultWarehouse ?? "";
  // Kept per browser: a station that labels pallets as they come off keeps it ticked.
  const [printLabels, setPrintLabelsState] = useState(readPrintLabels);
  const setPrintLabels = (on: boolean) => {
    setPrintLabelsState(on);
    try {
      localStorage.setItem(PRINT_LABELS_KEY, on ? "1" : "0");
    } catch {
      // Storage blocked: the choice lasts for this dialog only.
    }
  };
  // Close-out checks (docs/departures.md): without what they read, the booking goes unchecked.
  const { canCall } = useAccess();
  const factsResult = useAtomValue(
    queryIf(enabled && canCall("jobCheckFacts"), () => jobCheckFactsQuery(job.woNo)),
  );
  const readFacts = AsyncResult.getOrElse(factsResult, () => null);
  const facts = readFacts === null ? null : factsAfter(readFacts, now);
  const [ownFinal, setFinal] = useState<boolean | null>(null);
  const [initials, setInitials] = useState("");

  const qty = toNumber(quantityText);
  // Pallets follow the quantity until someone types one of their own.
  const split = usePalletSplit(qty, job.palletQty);
  // The last of the job when it takes all that was made, and the run is over: its last step is
  // done or made the job's quantity. Whoever books can say otherwise.
  const final =
    ownFinal ??
    (facts !== null &&
      qty > 0 &&
      qty >= waiting &&
      (facts.lastStepDone || job.madeQty + now.madeNow >= job.quantity));
  const made = stockWarning(job, qty, now.madeNow);
  const warnings: ReadonlyArray<CheckWarning> = [
    ...(made === null ? [] : [{ kind: "over" as const, message: made }]),
    ...(facts === null || qty <= 0
      ? []
      : stockBookingWarnings(facts, {
          quantity: qty,
          pallets: split.quantities,
          final,
          lastOffInitials: initials,
        })),
  ];
  const problem =
    (quantityText.trim() !== "" && !Number.isInteger(Number(quantityText))
      ? "Enter a whole number: part of a box can't go into stock."
      : null) ??
    split.problem ??
    (warnings.length > 0 && reason.trim() === "" ? "Say why this stock is going in." : null);

  return {
    job,
    quantityText,
    setQuantity: setOwnQuantity,
    qty,
    split,
    warehouseCode,
    setWarehouseCode,
    defaultWarehouse,
    locationCode,
    setLocationCode,
    printLabels,
    setPrintLabels,
    facts: readFacts,
    final,
    setFinal,
    initials,
    setInitials,
    reason,
    setReason,
    warnings,
    problem,
    payload: () => ({
      woNo: job.woNo,
      quantity: qty,
      pallets: split.quantities.map((q) => ({
        quantity: q,
        ...(job.palletTypeCode ? { palletTypeCode: job.palletTypeCode } : {}),
      })),
      ...(warnings.length > 0 ? { reason: reason.trim() } : {}),
      ...(locationCode ? { locationCode } : {}),
      // The default warehouse is left unsaid: a pallet with none is in it.
      ...(warehouseCode && warehouseCode !== defaultWarehouse ? { warehouseCode } : {}),
      ...(readFacts !== null
        ? { final, ...(final && initials.trim() ? { lastOffInitials: initials.trim() } : {}) }
        : {}),
    }),
  };
}

/**
 * After a stock booking: says so, and opens its pallet labels when "Print pallet labels" is
 * ticked (else offers them on the toast). From the shop floor, the labels go back to the machine.
 */
export function useStockBooked(floor = false) {
  const navigate = useNavigate();
  return (
    stock: StockBooking,
    palletIds: ReadonlyArray<number>,
    message: { readonly title: string; readonly description: string },
  ) => {
    const toLabels = () =>
      void navigate({
        to: "/production/$woNo/labels",
        params: { woNo: String(stock.job.woNo) },
        search: { pallets: palletIds.join(","), ...(floor ? { from: "floor" as const } : {}) },
      });
    toast.success(message.title, {
      description: message.description,
      ...(stock.printLabels ? {} : { action: { label: "Print labels", onClick: toLabels } }),
    });
    if (stock.printLabels) toLabels();
  };
}

/** "1 pallet", "4 pallets". */
export const palletCount = (n: number) => `${formatInteger(n)} ${n === 1 ? "pallet" : "pallets"}`;

/**
 * The fields of a stock booking, in the old system's order: quantity, pallet breakdown, the
 * last-of-the-job checks, warehouse, stock location and pallet labels.
 */
export function StockBookingFields({
  stock,
  quantityLabel = "Quantity",
  autoFocus = false,
}: {
  readonly stock: StockBooking;
  readonly quantityLabel?: string;
  readonly autoFocus?: boolean;
}) {
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const warehouses = AsyncResult.getOrElse(useAtomValue(warehouseCodesAtom), () => []).filter(
    (w) => w.active || w.code === stock.warehouseCode,
  );
  const { facts } = stock;
  return (
    <>
      <Field>
        <FieldLabel htmlFor="stock-quantity">{quantityLabel}</FieldLabel>
        <Input
          id="stock-quantity"
          type="number"
          inputMode="numeric"
          min={0}
          step="1"
          className="w-40 tabular"
          autoFocus={autoFocus}
          value={stock.quantityText}
          onChange={(e) => stock.setQuantity(e.target.value)}
        />
      </Field>

      {stock.qty > 0 && <PalletQuantities split={stock.split} />}

      {facts !== null && stock.qty > 0 && (
        <Label className="text-sm font-normal">
          <Checkbox checked={stock.final} onCheckedChange={(v) => stock.setFinal(v === true)} />
          The last of the job: nothing more is coming off the machine
        </Label>
      )}
      {facts !== null && stock.qty > 0 && stock.final && (
        <LastOffCheck
          facts={facts}
          initials={stock.initials}
          onInitials={stock.setInitials}
          idPrefix="stock"
        />
      )}

      <CheckWarnings
        warnings={stock.warnings}
        reason={stock.reason}
        onReason={stock.setReason}
        id="stock-reason"
        placeholder="Why is this going into stock as it is?"
      />

      <div className="flex flex-wrap items-end gap-4">
        {warehouses.length > 0 && (
          <Field className="w-48">
            <FieldLabel htmlFor="stock-warehouse">Warehouse</FieldLabel>
            <Select value={stock.warehouseCode} onValueChange={stock.setWarehouseCode}>
              <SelectTrigger id="stock-warehouse" className="w-full">
                <SelectValue placeholder="Default warehouse" />
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => (
                  <SelectItem key={w.code} value={w.code}>
                    {w.description || w.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {locations.length > 0 && (
          <Field className="w-48">
            <FieldLabel htmlFor="stock-location">Stock location</FieldLabel>
            <Select value={stock.locationCode} onValueChange={stock.setLocationCode}>
              <SelectTrigger id="stock-location" className="w-full">
                <SelectValue placeholder="Main warehouse" />
              </SelectTrigger>
              <SelectContent>
                {locations.map((l) => (
                  <SelectItem key={l.code} value={l.code}>
                    {l.description || l.code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Label className="pb-2 text-sm font-normal">
          <Checkbox
            checked={stock.printLabels}
            onCheckedChange={(v) => stock.setPrintLabels(v === true)}
          />
          Print pallet labels
        </Label>
      </div>
      {stock.printLabels && stock.qty > 0 && (
        <FieldDescription className="-mt-3">
          Labels open for the {palletCount(stock.split.quantities.length)} of the breakdown once it
          is booked.
        </FieldDescription>
      )}
    </>
  );
}

function BookToStockFields({
  job,
  floor,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly floor: boolean;
  readonly onDone: () => void;
}) {
  const bookToStock = useAtomSet(bookToStockAtom, { mode: "promiseExit" });
  const booked = useStockBooked(floor);
  // One key per dialog: a double submit or a retry after a timeout receives once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const stock = useStockBooking(job);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A fixed problem clears its message.
  useEffect(() => {
    if (stock.problem === null) setError(null);
  }, [stock.problem]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (stock.problem !== null) {
      setError(stock.problem);
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await bookToStock({
      payload: {
        ...stock.payload(),
        idempotencyKey,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: [productionKey, stockKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    onDone();
    booked(stock, exit.value.palletIds, {
      title: `Booked ${formatInteger(stock.qty)} to stock`,
      description: `Job ${job.woNo} · ${palletCount(stock.split.quantities.length)}`,
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Book to stock</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      <div className="bg-muted/60 text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs">
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(job.madeQty)}</span>{" "}
          off the last machine
        </span>
        <span>
          <span className="text-foreground font-medium tabular">
            {formatInteger(job.bookedToStockQty)}
          </span>{" "}
          already in stock
        </span>
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(job.quantity)}</span>{" "}
          ordered
        </span>
        {job.palletQty > 0 && (
          <span>
            <span className="text-foreground font-medium tabular">
              {formatInteger(job.palletQty)}
            </span>{" "}
            a pallet
          </span>
        )}
      </div>

      <StockBookingFields stock={stock} autoFocus />

      <Field>
        <FieldLabel htmlFor="stock-notes">Notes</FieldLabel>
        <Textarea
          id="stock-notes"
          rows={2}
          placeholder="Optional"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>

      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Book to stock
        </Button>
      </DialogFooter>
    </form>
  );
}
