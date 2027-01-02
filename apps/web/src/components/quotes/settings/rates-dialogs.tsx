import type { QuotingRatesImpactInput } from "@rl-one/domain";
import { useId, useState } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { MarginImpact } from "@/components/quotes/price-books/margin-impact";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { addDays, todayIso } from "@/lib/format";
import { quotingRatesImpactAtom } from "@/rpc/quoting-setup";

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
          <DialogHead title={<>Save the {title} rates for a date</>}>
            Quotes use today's rates until then and what you changed from that day. Nobody has to do
            anything on the day.
          </DialogHead>
          <Labelled tight id={id} label="Start on">
            <Input
              id={id}
              type="date"
              required
              min={tomorrow}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Labelled>
          <DialogButtons
            quiet
            onCancel={onClose}
            save={saving ? "Saving…" : "Save for this date"}
            disabled={saving || date < tomorrow}
          />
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
        <DialogHead title={<>What the {title} rates affect</>}>
          Every item and open quote of these quote types is costed at both rates. Nothing is
          changed.
        </DialogHead>
        <MarginImpact
          of="rate"
          description={description}
          query={(target) => quotingRatesImpactAtom({ ...input, ...target })}
        />
      </DialogContent>
    </Dialog>
  );
}
