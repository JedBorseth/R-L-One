import { useAtomSet } from "@effect/atom-react";
import type { QuotingRatesImpactInput, ScheduledQuotingRates } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { MarginImpact } from "@/components/quotes/price-books/margin-impact";
import { Button } from "@/components/ui/button";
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
import { describeExit } from "@/lib/errors";
import { addDays, formatDate, todayIso } from "@/lib/format";
import {
  cancelScheduledQuotingRatesMutation,
  quotingRatesImpactAtom,
  quotingSetupKey,
} from "@/rpc/quoting-setup";

/** A rate table's changes that wait for their day, on its card. */
export function WaitingRates({
  waiting,
  opened,
  readOnly,
  openDisabled,
  onOpen,
  onRemoved,
}: {
  readonly waiting: ReadonlyArray<ScheduledQuotingRates>;
  /** The changes the card is showing now, if any. */
  readonly opened: number | null;
  readonly readOnly: boolean;
  /** The card has changes that opening these would throw away. */
  readonly openDisabled: boolean;
  readonly onOpen: (rates: ScheduledQuotingRates) => void;
  readonly onRemoved: (id: number) => void;
}) {
  const cancel = useAtomSet(cancelScheduledQuotingRatesMutation, { mode: "promiseExit" });
  const [removing, setRemoving] = useState<number | null>(null);
  if (waiting.length === 0) return null;
  const remove = async (rates: ScheduledQuotingRates) => {
    setRemoving(rates.id);
    const exit = await cancel({ payload: { id: rates.id }, reactivityKeys: [quotingSetupKey] });
    setRemoving(null);
    if (Exit.isSuccess(exit)) {
      toast.success(`Removed the rates for ${formatDate(rates.effectiveDate)}`);
      onRemoved(rates.id);
    } else toast.error(describeExit(exit) ?? "Couldn't remove them");
  };
  return (
    <ul aria-label="Rates waiting for their date" className="mb-4 grid gap-2">
      {waiting.map((w) => {
        const count = Object.keys(w.changes).length;
        const day = formatDate(w.effectiveDate);
        return (
          <li
            key={w.id}
            className="bg-info-soft text-info-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              {opened === w.id
                ? `You are looking at the rates that start on ${day}. Quotes use today's until then.`
                : `${count} ${count === 1 ? "change starts" : "changes start"} on ${day}${w.createdByName ? `, saved by ${w.createdByName}` : ""}.`}
            </span>
            {opened !== w.id && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={openDisabled}
                title={openDisabled ? "Save or discard your changes first" : undefined}
                aria-label={`${readOnly ? "Open" : "Open and edit"} the rates for ${day}`}
                onClick={() => onOpen(w)}
              >
                {readOnly ? "Open" : "Open and edit"}
              </Button>
            )}
            {!readOnly && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={removing !== null}
                aria-label={`Remove the rates for ${day}`}
                onClick={() => void remove(w)}
              >
                {removing === w.id ? "Removing…" : "Remove"}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Asks for the day the changed rates start. */
export function RatesDateDialog({
  title,
  start,
  saving,
  onClose,
  onSave,
}: {
  readonly title: string;
  /** The day they wait for now, when they already wait. */
  readonly start: string | null;
  readonly saving: boolean;
  readonly onClose: () => void;
  readonly onSave: (effectiveDate: string) => void;
}) {
  const id = useId();
  const tomorrow = addDays(todayIso(), 1);
  const [date, setDate] = useState(start ?? "");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (date >= tomorrow) onSave(date);
          }}
        >
          <DialogHeader>
            <DialogTitle>Save the {title} rates for a date</DialogTitle>
            <DialogDescription>
              Quotes use today's rates until then and what you changed from that day. Nobody has to
              do anything on the day.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={id}>Start on</Label>
            <Input
              id={id}
              type="date"
              required
              min={tomorrow}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || date < tomorrow}>
              {saving ? "Saving…" : "Save for this date"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The items and open quotes a rate change leaves short on margin. */
export function RatesImpactDialog({
  title,
  input,
  description,
  onClose,
}: {
  readonly title: string;
  readonly input: QuotingRatesImpactInput;
  readonly description: string;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>What the {title} rates affect</DialogTitle>
          <DialogDescription>
            Every item and open quote of these quote types is costed at both rates. Nothing is
            changed.
          </DialogDescription>
        </DialogHeader>
        <MarginImpact
          of="rate"
          description={description}
          query={(target) => quotingRatesImpactAtom({ ...input, ...target })}
        />
      </DialogContent>
    </Dialog>
  );
}
