import type { ScheduledQuotingRates } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { cancelScheduledQuotingRatesMutation, quotingSetupKey } from "@/rpc/quoting-setup";

export function WaitingRates({
  waiting,
  opened,
  readOnly,
  openDisabled,
  onOpen,
  onRemoved,
}: {
  readonly waiting: ReadonlyArray<ScheduledQuotingRates>;
  readonly opened: number | null;
  readonly readOnly: boolean;
  readonly openDisabled: boolean;
  readonly onOpen: (rates: ScheduledQuotingRates) => void;
  readonly onRemoved: (id: number) => void;
}) {
  const cancel = useSave(
    cancelScheduledQuotingRatesMutation,
    [quotingSetupKey],
    toastRefusal("Couldn't remove them"),
  );
  const [removing, setRemoving] = useState<number | null>(null);
  if (waiting.length === 0) return null;
  const remove = async (rates: ScheduledQuotingRates) => {
    setRemoving(rates.id);
    const removed = await cancel.run({ id: rates.id });
    setRemoving(null);
    if (!removed) return;
    toast.success(`Removed the rates for ${formatDate(rates.effectiveDate)}`);
    onRemoved(rates.id);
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
