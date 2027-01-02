import { useAtomSet } from "@effect/atom-react";
import {
  type IsoDate,
  ORDER_DATE_REASON_LABELS,
  ORDER_DATE_REASONS,
  type OrderDateMove,
  type OrderDateReason,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { OneLine } from "@/components/one-line";
import { ClosedDayHint, PastDueWarning } from "@/components/orders/po-warnings";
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
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { despatchKey, rescheduleDeliveriesAtom } from "@/rpc/despatch";
import { recordCustomerToldAtom, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { tripsKey } from "@/rpc/trips";

/**
 * Giving a promised date a new one (docs/sales.md, "Moved dates"): why it moved and whether the
 * customer knows, on every screen that moves one, and what was promised where a moved date shows.
 */

/** Everything a moved date shows on. */
const MOVED_KEYS = [salesOrdersKey, despatchKey, productionKey, tripsKey];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What staff say of a move. */
export interface MoveAnswer {
  readonly reason: OrderDateReason | null;
  readonly told: boolean;
}
export const NO_ANSWER: MoveAnswer = { reason: null, told: false };

/** Why the date moves, and whether the customer has been told. */
export function MoveReasonFields({
  value,
  onChange,
  className,
}: {
  readonly value: MoveAnswer;
  readonly onChange: (value: MoveAnswer) => void;
  readonly className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      <Select
        none="No reason given"
        value={value.reason ?? ""}
        onValueChange={(reason) =>
          onChange({
            reason: reason === "" ? null : (reason as OrderDateReason),
            told: reason === "customer" ? true : value.told,
          })
        }
      >
        <SelectTrigger size="sm" className="w-52" aria-label="Why it moves">
          <SelectValue placeholder="Why it moves" />
        </SelectTrigger>
        <SelectContent>
          {ORDER_DATE_REASONS.map((reason) => (
            <SelectItem key={reason} value={reason}>
              {ORDER_DATE_REASON_LABELS[reason]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="flex items-center gap-2">
        <Checkbox
          id={`${id}-told`}
          checked={value.told}
          onCheckedChange={(told) => onChange({ ...value, told: told === true })}
        />
        <Label htmlFor={`${id}-told`} className="font-normal">
          Customer told
        </Label>
      </span>
    </div>
  );
}

/** What a greyed Save waits for, above the buttons. */
export function WhyNotSaved({ missing }: { readonly missing: string | null }) {
  return (
    <p role="status" className="text-muted-foreground text-right text-sm empty:hidden">
      {missing}
    </p>
  );
}

/** The order line a new date is for, as the dialog names it. */
export interface DatedLine {
  readonly lineId: number;
  readonly dueOn: string;
  /** "Job 1001 for ZZ Boxes". */
  readonly name: string;
}

/** Gives an order line, and its job with it, a new due date. Closed while `line` is null. */
export function NewDateDialog({
  line,
  onClose,
}: {
  readonly line: DatedLine | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {line && <NewDateForm key={line.lineId} line={line} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function NewDateForm({ line, onDone }: { readonly line: DatedLine; readonly onDone: () => void }) {
  const id = useId();
  const reschedule = useAtomSet(rescheduleDeliveriesAtom, { mode: "promiseExit" });
  const [dueOn, setDueOn] = useState(line.dueOn);
  const [answer, setAnswer] = useState(NO_ANSWER);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  useSavingDialog(pending);
  const { reason } = answer;
  const missing =
    !ISO_DATE.test(dueOn) || dueOn === line.dueOn
      ? "Pick the new date."
      : reason === null
        ? "Pick “Why it moves” to save."
        : null;
  const ready = missing === null;

  const save = async () => {
    if (!ready || reason === null) return;
    setPending(true);
    const exit = await reschedule({
      payload: {
        targets: [{ salesOrderLineId: line.lineId }],
        dueOn: dueOn as IsoDate,
        reason,
        customerTold: answer.told,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: MOVED_KEYS,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${line.name} is now due ${formatDate(dueOn)}`);
      onDone();
    } else {
      toast.error("Couldn't save the new date", { description: describeExit(exit) });
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>New due date</DialogTitle>
        <DialogDescription>
          {line.name}, due {formatDate(line.dueOn)}. The order line and its job move. Unless the
          customer asked or the date was wrong, on-time shipping still counts from the day first
          promised.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-due`}>New due date</Label>
        <Input
          id={`${id}-due`}
          type="date"
          className="w-44"
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
        {dueOn !== line.dueOn && <PastDueWarning dueOn={dueOn} what="The new date" />}
        {dueOn !== line.dueOn && <ClosedDayHint dueOn={dueOn} />}
      </div>
      <MoveReasonFields value={answer} onChange={setAnswer} />
      <div className="grid gap-2">
        <Label htmlFor={`${id}-note`}>Note</Label>
        <Input
          id={`${id}-note`}
          value={note}
          maxLength={200}
          placeholder="Optional: what happened"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <WhyNotSaved missing={missing} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || pending}>
          {pending ? "Saving…" : "Save new date"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Why a date moved: "Board late · Mill down until Friday"; empty when nobody said. */
export const moveReasonText = (move: OrderDateMove) =>
  [move.reason === null ? "" : ORDER_DATE_REASON_LABELS[move.reason], move.note]
    .filter((text) => text !== "")
    .join(" · ");

/** Whether the customer knows of the new date, with a button to say they do. */
export function CustomerTold({
  move,
  short = false,
  tight = false,
}: {
  readonly move: OrderDateMove;
  /** Under a "Customer told" heading, which says the rest. */
  readonly short?: boolean;
  /** In a narrow `@container`, the button alone says the customer has not been told. */
  readonly tight?: boolean;
}) {
  const tell = useAtomSet(recordCustomerToldAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const mayTell = useAccess().canCall("recordCustomerTold");
  if (move.customerToldOn !== null) {
    const by = move.customerToldBy === null ? "" : ` by ${move.customerToldBy}`;
    const told = `Customer told ${formatDate(move.customerToldOn)}${by}`;
    return (
      <span className="text-muted-foreground" title={short ? told : undefined}>
        {short ? formatDate(move.customerToldOn) : told}
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-2", !short && "flex-wrap")}>
      <span
        className={cn("text-critical-ink font-medium", tight && mayTell && "hidden @2xl:inline")}
      >
        {short ? "Not told" : "Customer not told"}
      </span>
      {mayTell && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-xs"
          disabled={pending}
          onClick={async (e) => {
            // An order line's row opens its menu when it is clicked.
            e.stopPropagation();
            setPending(true);
            const exit = await tell({
              payload: { changeId: move.changeId },
              reactivityKeys: MOVED_KEYS,
            });
            setPending(false);
            if (Exit.isFailure(exit)) {
              toast.error("Couldn't save that", { description: describeExit(exit) });
            }
          }}
        >
          Mark told
        </Button>
      )}
    </span>
  );
}

/** The day a moved line was promised for, with why it moved beside it. */
export function PromisedDate({ move }: { readonly move: OrderDateMove }) {
  const why = moveReasonText(move);
  const promised = formatDate(move.promisedOn);
  return (
    <OneLine className="tabular" text={why ? `${promised} · ${why}` : promised}>
      {promised}
      {why && <span className="text-muted-foreground ml-2 text-xs">{why}</span>}
    </OneLine>
  );
}

/** What was promised, on a job due later than that; nothing on any other. */
export function DateMoveNote({
  move,
  className,
}: {
  readonly move: OrderDateMove | null | undefined;
  readonly className?: string;
}) {
  if (!move) return null;
  const why = moveReasonText(move);
  return (
    <span data-testid="date-move" className={cn("block text-xs", className)}>
      <span className="block">
        Promised {formatDate(move.promisedOn)}, now {formatDate(move.dueOn)}
        {why && ` · ${why}`}
      </span>
      <CustomerTold move={move} />
    </span>
  );
}
