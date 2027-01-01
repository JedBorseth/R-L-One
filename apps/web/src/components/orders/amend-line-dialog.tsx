import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type AmendPriceOption,
  type CancelLineMadeStock,
  type IsoDate,
  KitComponentChange,
  type OrderLineAmendmentPreview,
  type OrderLineTrip,
  roundLinePrice,
  type SalesOrderLine,
  tripLabel,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { MadeStockChoice } from "@/components/orders/cancel-line-dialog";
import { savedPriceText } from "@/components/orders/entry/line-draft";
import { MinimumWarning } from "@/components/orders/minimum-warning";
import { MoveReasonFields, NO_ANSWER, WhyNotSaved } from "@/components/orders/new-date";
import { OtherLines, repricedText } from "@/components/orders/other-lines";
import { ClosedDayHint, PastDueWarning } from "@/components/orders/po-warnings";
import { PriceCutReason } from "@/components/orders/price-cut-reason";
import { useCancelPurchases, usePurchaseLineChanges } from "@/components/orders/purchase-lines";
import { PriceInput } from "@/components/price-input";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, each as formatEach, formatInteger } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { despatchKey } from "@/rpc/despatch";
import { kitsKey } from "@/rpc/kits";
import { amendOrderLineAtom, orderLineAmendmentPreviewQuery, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { tripsKey } from "@/rpc/trips";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One thing an amendment does, or did, to a kit's component. */
export function kitChangeText(c: KitComponentChange): string {
  const qty = `${formatInteger(c.quantityFrom)} → ${formatInteger(c.quantityTo)}`;
  switch (c.kind) {
    case "job": {
      if (c.quantityTo === 0) return `${c.partNo}: job ${c.worksOrderNo} cancelled`;
      const changes = [
        c.quantityFrom !== c.quantityTo ? `qty ${qty}` : null,
        c.dueFrom !== null && c.dueTo !== null
          ? `due ${formatDate(c.dueFrom)} → ${formatDate(c.dueTo)}`
          : null,
      ].filter((text) => text !== null);
      return `${c.partNo}: job ${c.worksOrderNo} ${changes.join(", ")}`;
    }
    case "new_job":
      return `${c.partNo}: new job${c.worksOrderNo === null ? "" : ` ${c.worksOrderNo}`} for ${formatInteger(c.quantityTo)}`;
    case "stock":
      return `${c.partNo}: held from stock ${qty}`;
    case "to_order":
      return `${c.partNo}: to order ${qty}`;
  }
}

/** The part of a change that applies with the job's quantity or date left alone. */
function appliedChange(
  c: KitComponentChange,
  resized: boolean,
  moved: boolean,
): KitComponentChange | null {
  if (c.kind !== "job") return resized ? c : null;
  const quantityTo = resized ? c.quantityTo : c.quantityFrom;
  const dates = moved ? { dueFrom: c.dueFrom, dueTo: c.dueTo } : { dueFrom: null, dueTo: null };
  if (quantityTo === c.quantityFrom && dates.dueTo === null) return null;
  return new KitComponentChange({ ...c, quantityTo, ...dates });
}

/** What a kit line's amendment does to its components, with the options as ticked. */
function KitChanges({
  changes,
  resized,
  moved,
}: {
  readonly changes: ReadonlyArray<KitComponentChange>;
  readonly resized: boolean;
  readonly moved: boolean;
}) {
  const applied = changes.flatMap((c) => appliedChange(c, resized, moved) ?? []);
  if (applied.length === 0) return null;
  return (
    <div className="text-xs">
      <div className="font-medium">Kit components</div>
      <ul className="text-muted-foreground mt-1 grid gap-0.5 tabular" aria-label="Kit components">
        {applied.map((c) => (
          <li key={`${c.kind}/${c.partNo}/${c.worksOrderNo}`}>{kitChangeText(c)}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Amend an open line's quantity or due date (go-live questionnaire S2). Staff choose whether
 * the works order's quantity and due date follow (or, down to what has shipped, whether the job
 * closes with the line) and whether the price stays, re-prices at
 * the new quantity or takes a typed price; the cost price follows the quantity. The server
 * records the change on the order's line history.
 */
export function AmendLineDialog({
  line,
  priceAwaited,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  /** A new item's price for the line awaits approval (`SalesOrder.priceChanges`). */
  readonly priceAwaited: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Amend line {line.lineNo}</DialogTitle>
          <DialogDescription>
            <Code>{line.partNo}</Code> {line.description}
            {line.despatchedQty > 0 && <> · {formatInteger(line.despatchedQty)} despatched</>}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AmendForm line={line} priceAwaited={priceAwaited} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AmendForm({
  line,
  priceAwaited,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly priceAwaited: boolean;
  readonly onDone: () => void;
}) {
  const id = useId();
  const { unitPrice } = usePriceUnits();
  const amend = useAtomSet(amendOrderLineAtom, { mode: "promiseExit" });
  const [quantityText, setQuantityText] = useState(String(line.quantity));
  const [dueOn, setDueOn] = useState<string>(line.dueOn);
  const [adjustJob, setAdjustJob] = useState(true);
  const [moveJobDue, setMoveJobDue] = useState(true);
  const [closeJob, setCloseJob] = useState(true);
  const [madeStock, setMadeStock] = useState<CancelLineMadeStock | null>(null);
  const [offTrip, setOffTrip] = useState(true);
  const [priceOption, setPriceOption] = useState<AmendPriceOption>("keep");
  const [priceText, setPriceText] = useState(line.price === null ? "" : String(line.price));
  /** The price is anyone's who enters orders, until a new item's price awaits approval. */
  const mayDecide = useAccess().can("prices.edit");
  const canPrice = mayDecide || !priceAwaited;
  const [note, setNote] = useState("");
  const [move, setMove] = useState(NO_ANSWER);
  const [acceptMinimum, setAcceptMinimum] = useState(false);
  /** The other lines for the item; until answered, they go with this line's price. */
  const [othersAnswer, setOthersAnswer] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);

  // The line's own quantity stands as it is: an old line may hold part of one.
  const typedQuantity =
    quantityText.trim() === String(line.quantity)
      ? line.quantity
      : parseWholeQuantity(quantityText);
  const quantity = typedQuantity ?? 0;
  const quantityValid = typedQuantity !== null;
  const dueValid = ISO_DATE.test(dueOn);
  const settled = useSettled({
    quantity: quantityValid ? quantity : line.quantity,
    dueOn: (dueValid ? dueOn : line.dueOn) as IsoDate,
  });
  const preview = useAtomValue(
    orderLineAmendmentPreviewQuery(line.id, settled.quantity, settled.dueOn),
  );
  const current = AsyncResult.isSuccess(preview) ? preview.value : undefined;

  const quantityChanged = quantityValid && quantity !== line.quantity;
  // Down to what has shipped, nothing is left to make: the line closes, and its job can too.
  const canCloseJob =
    quantityChanged &&
    quantity === line.despatchedQty &&
    (current?.jobStatus === "open" || current?.jobStatus === "in_progress");
  const closesJob = canCloseJob && closeJob;
  // PO lines bought for the line change with it only as ticked here.
  const purchases = usePurchaseLineChanges(current?.purchaseLines, {
    quantityChanged,
    jobFollows: adjustJob && !closesJob && (current?.jobQuantityCanFollow ?? false),
  });
  const closing = useCancelPurchases(
    closesJob ? current?.purchaseLines.filter((l) => l.kind === "board") : undefined,
  );
  const madeQty = closesJob ? (current?.jobMadeQty ?? 0) : 0;
  // The PO quantities on offer were worked out for the quantity typed.
  const previewCurrent = current?.quantity === (quantityValid ? quantity : line.quantity);
  const dueChanged = dueValid && dueOn !== line.dueOn;
  // Later than the customer was promised: say why, and whether they know.
  const later = dueChanged && dueOn > line.dueOn;
  // The trip the line is planned on: the preview's, and the order's own while that loads.
  const trip = current ? current.plannedTrip : line.plannedTrip;
  // Only a trip still being planned gives a line back; one that has left keeps it.
  const leavesTrip = dueChanged && offTrip && trip?.status === "planned";
  const typedPrice = Number(priceText);
  const priceValid =
    priceOption !== "set" ||
    (priceText.trim() !== "" && Number.isFinite(typedPrice) && typedPrice >= 0);
  // Below the quoted or approved price, and what the line is at: the server asks why too.
  const onFile = current?.repricedPrice ?? line.price;
  const priceCut =
    priceOption === "set" &&
    priceValid &&
    onFile !== null &&
    line.price !== null &&
    roundLinePrice(typedPrice) < Math.min(roundLinePrice(onFile), line.price);
  const belowShipped = quantityValid && quantity < line.despatchedQty;
  const newPrice =
    priceOption === "keep"
      ? line.price
      : priceOption === "set"
        ? typedPrice
        : (current?.repricedPrice ?? null);
  // The minimum is held against what the whole order takes of the item, at this line's price.
  const newValue =
    current && quantityValid && priceValid && newPrice !== null
      ? Math.round(
          (current.priceUnitPer === 0
            ? newPrice * (current.orderQuantity / current.quantity)
            : (current.orderQuantity / current.priceUnitPer) * newPrice) * 100,
        ) / 100
      : null;
  // The server checks the same when the quantity or price changes.
  const belowMinimum =
    current?.minimum &&
    newValue !== null &&
    newValue < current.minimum.minOrderValue &&
    (quantityChanged || newPrice !== line.price)
      ? current.minimum
      : null;
  const otherLines = quantityChanged && canPrice ? (current?.otherLines ?? []) : [];
  const repriceOthers = othersAnswer ?? priceOption === "reprice";
  /** Why it can't be saved yet, said beside the greyed Save; null when it can. */
  const missing = !quantityValid
    ? `${quantityProblem(quantityText)}.`
    : belowShipped
      ? "The quantity can't be less than what has shipped."
      : !dueValid
        ? "Pick the due date."
        : later && move.reason === null
          ? "The date is later: pick “Why it moves” to save."
          : !priceValid
            ? "Enter the price."
            : priceCut && note.trim() === ""
              ? "Say why the price is lower."
              : !purchases.valid
                ? "Check the quantities on the purchase order lines."
                : madeQty !== 0 && madeStock === null
                  ? "Say where the boxes already made go."
                  : belowMinimum !== null && !acceptMinimum
                    ? "The line is below the minimum order value: tick to accept it."
                    : quantityChanged && !previewCurrent
                      ? "Working out the new quantity…"
                      : null;
  const canSave = missing === null && !pending;

  const save = async () => {
    setPending(true);
    const exit = await amend({
      payload: {
        lineId: line.id,
        ...(quantityChanged ? { quantity } : {}),
        ...(dueChanged ? { dueOn: dueOn as IsoDate } : {}),
        ...(later && move.reason !== null
          ? { dueReason: move.reason, customerTold: move.told }
          : {}),
        adjustJobQuantity: adjustJob && !closesJob && (current?.jobQuantityCanFollow ?? false),
        moveJobDue,
        ...(closesJob
          ? {
              closeJob: true,
              ...(closing.boardPo === undefined ? {} : { boardPo: closing.boardPo }),
              ...(madeStock === null ? {} : { madeStock }),
            }
          : {}),
        ...(leavesTrip ? { removeFromTrip: true } : {}),
        priceOption,
        ...(priceOption === "set" ? { price: typedPrice } : {}),
        // Always said, so no other line changes price unless it was shown.
        repriceOtherLines: otherLines.length > 0 && repriceOthers,
        ...(belowMinimum ? { acceptBelowMinimum: true } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        // Always said, so no PO line changes unless ticked.
        purchaseLines: purchases.changes,
      },
      reactivityKeys: [
        salesOrdersKey,
        productionKey,
        despatchKey,
        kitsKey,
        purchasingKey,
        stockKey,
        tripsKey,
      ],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      // The trip may have left in the meantime: say the line came off only when it did.
      const cameOff =
        leavesTrip && exit.value.lines.some((l) => l.id === line.id && l.plannedTrip === null);
      const notes = [
        purchases.changes.length > 0
          ? `${purchases.changes.length === 1 ? "A PO line was" : `${purchases.changes.length} PO lines were`} changed with it.`
          : null,
        closesJob ? `Job ${line.worksOrderNo} was closed with it.` : null,
        !closesJob && dueChanged && current?.jobPlannedLate
          ? `Job ${line.worksOrderNo} has steps planned after the new date: production has been told to re-plan it.`
          : null,
        exit.value.priceChanges.some((c) => c.lineId === line.id && c.kind === "cut")
          ? "Its new price is waiting for approval: until then the line keeps the price it had."
          : null,
        cameOff && trip ? `It was taken off ${tripLabel(trip.tripNo)}.` : null,
        otherLines.length > 0 && repriceOthers ? repricedText(otherLines) : null,
      ].filter((text) => text !== null);
      toast.success(`Line ${line.lineNo} amended`, {
        description: notes.length > 0 ? notes.join(" ") : undefined,
      });
      onDone();
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    toast.error(`Couldn't amend line ${line.lineNo}`, {
      description:
        error?._tag === "InvalidState" || error?._tag === "ValidationFailed"
          ? `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}`
          : error?._tag === "Forbidden"
            ? error.permission === "purchasing.edit"
              ? "Changing a PO line needs purchasing permission. Untick it to amend the line alone."
              : "A new item's price for this line is waiting for approval, so its price can't change yet."
            : error?._tag === "NotFound"
              ? "The line no longer exists. Reload the order."
              : error?._tag === "BelowMinimumOrderValue"
                ? "The line would be below its minimum order value."
                : error?._tag === "BoardOnOrder"
                  ? "Board has been ordered for its job since you opened this. Close it and amend the line again."
                  : describeCause(exit.cause),
    });
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-qty`}>Quantity</Label>
          <Input
            reads="quantity"
            id={`${id}-qty`}
            inputMode="numeric"
            value={quantityText}
            onChange={(e) => setQuantityText(e.target.value)}
            aria-invalid={!quantityValid || belowShipped}
            autoFocus
          />
          {!quantityValid && (
            <p className="text-destructive text-xs">{quantityProblem(quantityText)}.</p>
          )}
          {belowShipped && (
            <p className="text-destructive text-xs">
              Not below the {formatInteger(line.despatchedQty)} despatched.
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-due`}>Due date</Label>
          <Input
            id={`${id}-due`}
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
            aria-invalid={!dueValid}
          />
          {dueChanged && <PastDueWarning dueOn={dueOn} />}
          {dueChanged && <ClosedDayHint dueOn={dueOn} />}
        </div>
      </div>

      {later && (
        <div className="grid gap-2">
          <MoveReasonFields value={move} onChange={setMove} />
          <p className="text-muted-foreground text-xs">
            Unless the customer asked or the date was wrong, on-time shipping still counts from the
            day first promised.
          </p>
        </div>
      )}

      {line.worksOrderNo !== null && (
        <JobOptions
          preview={current}
          loading={!current}
          quantity={quantityChanged ? quantity : null}
          dueOn={dueChanged ? dueOn : null}
          adjustJob={adjustJob}
          onAdjustJob={setAdjustJob}
          moveJobDue={moveJobDue}
          onMoveJobDue={setMoveJobDue}
          close={canCloseJob ? closeJob : null}
          onClose={setCloseJob}
        />
      )}
      {madeQty > 0 && (
        <MadeStockChoice
          title={`The ${formatInteger(madeQty)} job ${line.worksOrderNo} made and didn't ship`}
          madeQty={madeQty}
          value={madeStock}
          onChange={setMadeStock}
        />
      )}

      {dueChanged && trip !== null && (
        <TripOption trip={trip} dueOn={dueOn} remove={offTrip} onRemove={setOffTrip} />
      )}

      {closesJob ? closing.element : purchases.element}

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium">Price</legend>
        {!canPrice ? (
          <p className="text-muted-foreground text-sm">
            The price is kept: a new item's price for this line is waiting for approval.
          </p>
        ) : (
          <RadioGroup
            value={priceOption}
            onValueChange={(value) => setPriceOption(value as AmendPriceOption)}
            className="gap-2.5"
          >
            <PriceChoice id={`${id}-keep`} value="keep">
              {line.price === null
                ? "Keep the current price"
                : `Keep ${unitPrice(line.price, line.priceUnitCode, line)}`}
            </PriceChoice>
            <PriceChoice
              id={`${id}-reprice`}
              value="reprice"
              disabled={current?.repricedPrice == null}
              hint={current?.repriceNote}
            >
              {current?.repricedPrice != null
                ? `Re-price to ${unitPrice(current.repricedPrice, line.priceUnitCode, line)}`
                : "Re-price at the new quantity"}
            </PriceChoice>
            <PriceChoice id={`${id}-set`} value="set">
              Another price
            </PriceChoice>
          </RadioGroup>
        )}
        {canPrice && priceOption === "set" && (
          <div className="grid gap-2 pl-6">
            <Label htmlFor={`${id}-price`} className="sr-only">
              New price
            </Label>
            <PriceInput
              twin={cadTwin(line)}
              id={`${id}-price`}
              inputMode="decimal"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              // As the line will save it; one nobody has changed stays as it is.
              onBlur={() =>
                priceText !== String(line.price ?? "") && setPriceText(savedPriceText(priceText))
              }
              aria-invalid={!priceValid}
              className="w-40"
            />
            {priceCut && (
              <PriceCutReason
                from={unitPrice(onFile, line.priceUnitCode, line)}
                needsApproval={undefined}
                value={note}
                onChange={setNote}
              />
            )}
          </div>
        )}
        <p className="text-muted-foreground text-xs">
          The customer's price list is not changed.
          {current &&
            current.costPrice !== null &&
            current.newCostPrice !== null &&
            current.newCostPrice !== current.costPrice && (
              <>
                {" "}
                Cost price ${formatEach(current.costPrice)} → ${formatEach(current.newCostPrice)}{" "}
                each.
              </>
            )}
        </p>
      </fieldset>

      <OtherLines
        currency={line}
        lines={otherLines}
        reprice={repriceOthers}
        onReprice={setOthersAnswer}
      />

      {belowMinimum && newValue !== null && (
        <MinimumWarning
          lineValue={newValue}
          minimum={belowMinimum}
          currency={line}
          accepted={acceptMinimum}
          onAccept={setAcceptMinimum}
        />
      )}

      {!priceCut && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-note`}>Reason</Label>
          <Input
            id={`${id}-note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional: kept on the line's history"
            maxLength={200}
          />
        </div>
      )}

      <WhyNotSaved missing={missing} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSave}>
          {pending ? "Saving…" : "Save amendment"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PriceChoice({
  id,
  value,
  disabled,
  hint,
  children,
}: {
  readonly id: string;
  readonly value: AmendPriceOption;
  readonly disabled?: boolean;
  readonly hint?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <RadioGroupItem id={id} value={value} disabled={disabled} className="mt-0.5" />
      <Label htmlFor={id} className="grid gap-0.5 font-normal">
        <span className={disabled ? "text-muted-foreground" : undefined}>{children}</span>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      </Label>
    </div>
  );
}

/**
 * A line planned onto a delivery trip whose due date is changing: it comes off the trip unless
 * staff untick it, as OrderlineBOX asks "ORDER PLANNED - AMEND AND DELETE FROM TRIP?". A trip
 * that has left keeps its lines.
 */
function TripOption({
  trip,
  dueOn,
  remove,
  onRemove,
}: {
  readonly trip: OrderLineTrip;
  readonly dueOn: string;
  readonly remove: boolean;
  readonly onRemove: (value: boolean) => void;
}) {
  const id = useId();
  const label = tripLabel(trip.tripNo);
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3">
      <legend className="sr-only">Trip</legend>
      <div className="text-sm font-medium">
        {trip.status === "planned" ? "Planned on" : "Out on"} {label}
        <span className="text-muted-foreground font-normal"> · {formatDate(trip.tripDate)}</span>
      </div>
      {trip.status === "planned" ? (
        <>
          <div className="flex items-center gap-2.5">
            <Checkbox
              id={`${id}-trip`}
              checked={remove}
              onCheckedChange={(checked) => onRemove(checked === true)}
            />
            <Label htmlFor={`${id}-trip`} className="font-normal">
              Take it off {label}
            </Label>
          </div>
          <p className="text-muted-foreground flex gap-1.5 text-xs">
            <InfoIcon className="mt-px size-3.5 shrink-0" />
            {remove
              ? `The line goes back to unplanned, ready to plan again for ${formatDate(dueOn)}.`
              : `The line stays on the trip for ${formatDate(trip.tripDate)}.`}
          </p>
        </>
      ) : (
        <p className="text-muted-foreground flex gap-1.5 text-xs">
          <InfoIcon className="mt-px size-3.5 shrink-0" />
          The trip has left, so the line stays on it.
        </p>
      )}
    </fieldset>
  );
}

function JobOptions({
  preview,
  loading,
  quantity,
  dueOn,
  adjustJob,
  onAdjustJob,
  moveJobDue,
  onMoveJobDue,
  close,
  onClose,
}: {
  readonly preview: OrderLineAmendmentPreview | undefined;
  readonly loading: boolean;
  readonly quantity: number | null;
  readonly dueOn: string | null;
  readonly adjustJob: boolean;
  readonly onAdjustJob: (value: boolean) => void;
  readonly moveJobDue: boolean;
  readonly onMoveJobDue: (value: boolean) => void;
  /** Whether the job closes with the line; null when the change doesn't close the line. */
  readonly close: boolean | null;
  readonly onClose: (value: boolean) => void;
}) {
  const id = useId();
  if (loading || !preview) return <Skeleton className="h-16 w-full" />;
  const woNo = preview.worksOrderNo;
  if (woNo === null) return null;
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3">
      <legend className="sr-only">Job</legend>
      <div className="text-sm font-medium">
        Job {woNo}
        <span className="text-muted-foreground font-normal">
          {" "}
          · {formatInteger(preview.jobQuantity ?? 0)} due{" "}
          {preview.jobDueOn ? formatDate(preview.jobDueOn) : "—"}
        </span>
      </div>
      {close !== null && (
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={`${id}-job-close`}
            checked={close}
            onCheckedChange={(checked) => onClose(checked === true)}
          />
          <div className="grid gap-0.5">
            <Label htmlFor={`${id}-job-close`} className="font-normal">
              Close job {woNo}: everything ordered has shipped
            </Label>
            <span className="text-muted-foreground text-xs">
              {preview.jobStarted
                ? "It is completed as it stands: what was booked and issued stays on it, and board not yet used is freed."
                : "Nothing has been done on it, so it is cancelled and its board freed."}
            </span>
          </div>
        </div>
      )}
      {quantity !== null && close !== true && (
        <div className="flex items-center gap-2.5">
          <Checkbox
            id={`${id}-job-qty`}
            checked={adjustJob && preview.jobQuantityCanFollow}
            disabled={!preview.jobQuantityCanFollow}
            onCheckedChange={(checked) => onAdjustJob(checked === true)}
          />
          <Label htmlFor={`${id}-job-qty`} className="font-normal">
            Change the job quantity to {formatInteger(quantity)}
          </Label>
        </div>
      )}
      {dueOn !== null && close !== true && (
        <div className="flex items-center gap-2.5">
          <Checkbox
            id={`${id}-job-due`}
            checked={moveJobDue && preview.jobDueCanFollow}
            disabled={!preview.jobDueCanFollow}
            onCheckedChange={(checked) => onMoveJobDue(checked === true)}
          />
          <Label htmlFor={`${id}-job-due`} className="font-normal">
            Move the job's due date to {formatDate(dueOn)}
          </Label>
        </div>
      )}
      <KitChanges
        changes={preview.kitChanges}
        resized={close !== true && quantity !== null && adjustJob && preview.jobQuantityCanFollow}
        moved={close !== true && dueOn !== null && moveJobDue && preview.jobDueCanFollow}
      />
      {close !== true && preview.jobPlannedLate !== null && (
        <p
          role="note"
          className="bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{preview.jobPlannedLate}</span>
        </p>
      )}
      {(close === true ? [] : preview.jobNotes).map((text) => (
        <p key={text} className="text-muted-foreground flex gap-1.5 text-xs">
          <InfoIcon className="mt-px size-3.5 shrink-0" />
          {text}
        </p>
      ))}
    </fieldset>
  );
}
