import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type CheckWarning, stockBookingWarnings, type WorksOrder } from "@rl-one/domain";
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
import { Field, FieldLabel } from "@/components/ui/field";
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
import { locationCodesAtom, stockKey } from "@/rpc/stock";
import { CheckWarnings, LastOffCheck } from "./last-off-check";
import { PalletQuantities, usePalletSplit } from "./pallet-quantities";
import { describeFailure } from "./status";

/**
 * Why booking `quantity` more needs a reason: more than the job has made, or nothing made or
 * issued on a job with no route. Null when it needs none.
 */
export const stockWarning = (job: WorksOrder, quantity: number): string | null => {
  if (quantity <= 0) return null;
  if (job.operations.length === 0) {
    const issued = job.materialIssues.reduce((sum, i) => sum + i.quantity, 0);
    return job.bookings.length === 0 && issued <= 0
      ? "Nothing has been booked or issued on this job."
      : null;
  }
  const waiting = job.madeQty - job.bookedToStockQty;
  if (quantity <= waiting) return null;
  return job.madeQty <= 0
    ? "Nothing has been booked off the last machine yet."
    : `That is ${formatInteger(quantity - Math.max(waiting, 0))} more than the job has made (${formatInteger(job.madeQty)} made, ${formatInteger(job.bookedToStockQty)} already in stock).`;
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
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly className?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("sm:max-w-[520px]", className)}>
        {open && <BookToStockFields job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const toNumber = (text: string) => (text.trim() === "" ? 0 : Number(text));

/** Where this browser remembers "Print pallet labels" (OrderlineBOX's `printlabels`). */
const PRINT_LABELS_KEY = "rl-one.bookToStock.printLabels";

const readPrintLabels = () => {
  try {
    return localStorage.getItem(PRINT_LABELS_KEY) === "1";
  } catch {
    return false;
  }
};

function BookToStockFields({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const bookToStock = useAtomSet(bookToStockAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  // One key per dialog: a double submit or a retry after a timeout receives once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const waiting = Math.max(0, job.madeQty - job.bookedToStockQty);
  const [quantity, setQuantity] = useState(waiting > 0 ? String(waiting) : "");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  // Starts at the user's default location, else the default cost centre's; empty is the main
  // warehouse (WHSE). Null until someone picks one.
  const defaultLocation = useDefaultLocation();
  const [chosenLocation, setLocationCode] = useState<string | null>(null);
  const locationCode = chosenLocation ?? defaultLocation ?? "";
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
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  // Opened straight after a booking, the job may still be refetching: until someone types a
  // quantity, it follows what is waiting.
  const [ownQuantity, setOwnQuantity] = useState(false);
  useEffect(() => {
    if (ownQuantity || waiting <= 0) return;
    setQuantity(String(waiting));
  }, [waiting]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Close-out checks (docs/departures.md): without what they read, the booking goes unchecked.
  const { canCall } = useAccess();
  const factsResult = useAtomValue(
    queryIf(canCall("jobCheckFacts"), () => jobCheckFactsQuery(job.woNo)),
  );
  const facts = AsyncResult.getOrElse(factsResult, () => null);
  const [ownFinal, setFinal] = useState<boolean | null>(null);
  const [initials, setInitials] = useState("");

  const qty = toNumber(quantity);
  // Pallets follow the quantity until someone types one of their own.
  const split = usePalletSplit(qty, job.palletQty);
  // The last of the job when it takes all that was made, and the run is over: its last step is
  // done or made the job's quantity. Whoever books can say otherwise.
  const final =
    ownFinal ??
    (facts !== null &&
      qty > 0 &&
      qty >= job.madeQty - job.bookedToStockQty &&
      (facts.lastStepDone || job.madeQty >= job.quantity));
  const made = stockWarning(job, qty);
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
  const ready = split.valid && (warnings.length === 0 || reason.trim() !== "");

  const changeQuantity = (text: string) => {
    setOwnQuantity(true);
    setQuantity(text);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) {
      setError(
        !split.balanced
          ? `The pallets add up to ${formatInteger(split.total)}, not ${formatInteger(qty)}.`
          : warnings.length > 0 && reason.trim() === ""
            ? "Say why this stock is going in."
            : "Enter the quantity and what is on each pallet.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await bookToStock({
      payload: {
        woNo: job.woNo,
        quantity: qty,
        pallets: split.quantities.map((q) => ({
          quantity: q,
          ...(job.palletTypeCode ? { palletTypeCode: job.palletTypeCode } : {}),
        })),
        idempotencyKey,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(warnings.length > 0 ? { reason: reason.trim() } : {}),
        ...(locationCode ? { locationCode } : {}),
        ...(facts !== null
          ? { final, ...(final && initials.trim() ? { lastOffInitials: initials.trim() } : {}) }
          : {}),
      },
      reactivityKeys: [productionKey, stockKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    const toLabels = () =>
      void navigate({
        to: "/production/$woNo/labels",
        params: { woNo: String(job.woNo) },
        search: { pallets: exit.value.palletIds.join(",") },
      });
    toast.success(`Booked ${formatInteger(qty)} to stock`, {
      description: `Job ${job.woNo} · ${split.pallets.length} ${split.pallets.length === 1 ? "pallet" : "pallets"}`,
      ...(printLabels ? {} : { action: { label: "Print labels", onClick: toLabels } }),
    });
    onDone();
    if (printLabels) toLabels();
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

      <Field>
        <FieldLabel htmlFor="stock-quantity">Quantity</FieldLabel>
        <Input
          id="stock-quantity"
          type="number"
          inputMode="numeric"
          min={1}
          step="1"
          className="tabular"
          autoFocus
          value={quantity}
          onChange={(e) => changeQuantity(e.target.value)}
        />
      </Field>

      <PalletQuantities split={split} />

      {facts !== null && (
        <Label className="text-sm font-normal">
          <Checkbox checked={final} onCheckedChange={(v) => setFinal(v === true)} />
          The last of the job: nothing more is coming off the machine
        </Label>
      )}
      {facts !== null && final && (
        <LastOffCheck facts={facts} initials={initials} onInitials={setInitials} idPrefix="stock" />
      )}

      <CheckWarnings
        warnings={warnings}
        reason={reason}
        onReason={setReason}
        id="stock-reason"
        placeholder="Why is this going into stock as it is?"
      />

      <div className="flex flex-wrap items-end gap-4">
        {locations.length > 0 && (
          <Field className="w-56">
            <FieldLabel htmlFor="stock-location">Location</FieldLabel>
            <Select value={locationCode} onValueChange={setLocationCode}>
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
          <Checkbox checked={printLabels} onCheckedChange={(v) => setPrintLabels(v === true)} />
          Print pallet labels
        </Label>
      </div>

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
