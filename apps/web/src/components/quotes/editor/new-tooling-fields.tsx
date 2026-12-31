import type { QuoteTooling } from "@rl-one/domain";
import { isFreeTooling, type OneTimeCharge, oneTimeAmountText } from "@rl-one/domain/quoting";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";

/**
 * "New die needed" and "New print plate needed" with the plates' colours (Trello card 69).
 * When the quote is converted each puts a die or plate set on Tooling to order, with what the
 * quote charges for it, for the buyer to raise a tooling PO. Like the internal notes they can
 * change on a sent or won quote: they say what to buy, not what the customer was quoted.
 */
export function NewToolingFields({
  value,
  onChange,
  charges,
  readOnly,
}: {
  readonly value: QuoteTooling;
  readonly onChange: (next: QuoteTooling) => void;
  /** The quote's one-time charges, to show what the die and plates are charged at. */
  readonly charges: ReadonlyArray<OneTimeCharge>;
  readonly readOnly: boolean;
}) {
  const ids = { die: useId(), plates: useId(), colours: useId() };
  const chargeOf = (kind: OneTimeCharge["kind"]) => {
    const all = charges.filter((c) => c.kind === kind);
    if (all.length === 0) return null;
    const of = all.filter((c) => !isFreeTooling(c.status));
    if (of.length === 0) return oneTimeAmountText(all[0]!);
    if (of.some((c) => c.toConfirm)) return "charged, to be confirmed";
    return `charged ${formatMoney(of.reduce((sum, c) => sum + c.amount, 0))}`;
  };
  const dieCharge = chargeOf("die");
  const plateCharge = chargeOf("plates");
  return (
    <fieldset className="grid gap-2.5 pb-2.5" aria-label="New tooling">
      <p className="text-muted-foreground text-sm">
        What has to be made for this job, ticked when the quote charges for it. Converting the quote
        puts it on Tooling to order for a tooling PO; nothing is ordered until the buyer raises it.
      </p>
      <div className="flex items-center gap-2">
        <Checkbox
          id={ids.die}
          checked={value.newDie}
          disabled={readOnly}
          onCheckedChange={(c) => onChange({ ...value, newDie: c === true })}
        />
        <label htmlFor={ids.die} className="text-sm">
          New die needed
          {dieCharge && <span className="text-muted-foreground"> ({dieCharge})</span>}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          id={ids.plates}
          checked={value.newPlates}
          disabled={readOnly}
          onCheckedChange={(c) =>
            onChange({
              ...value,
              newPlates: c === true,
              ...(c === true ? {} : { plateColours: [] }),
            })
          }
        />
        <label htmlFor={ids.plates} className="text-sm">
          New print plate needed
          {plateCharge && <span className="text-muted-foreground"> ({plateCharge})</span>}
        </label>
        {value.newPlates && (
          <Input
            id={ids.colours}
            aria-label="Plate colours"
            autoComplete="off"
            disabled={readOnly}
            placeholder="Colours, e.g. Black, PMS 186"
            className="h-8 max-w-72 flex-1"
            defaultValue={value.plateColours.join(", ")}
            onBlur={(e) =>
              onChange({
                ...value,
                plateColours: e.target.value
                  .split(/[,;]/)
                  .map((c) => c.trim())
                  .filter((c) => c !== "")
                  .slice(0, 6),
              })
            }
          />
        )}
      </div>
    </fieldset>
  );
}
