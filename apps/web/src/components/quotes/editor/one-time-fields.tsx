import type { PriceCurrency, QuoteTypeId } from "@rl-one/domain";
import {
  type BaseInputs,
  MAX_ONE_TIME_CHARGES,
  ONE_TIME_LABEL_MAX,
  type OneTimeInput,
  type PadRollStock,
} from "@rl-one/domain/quoting";
import { PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { foreignTwin } from "@/lib/price-twin";
import { NumberInput, QuoteForm, QuoteSection } from "../fields";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm";

/** The quote types with a field of their own for the die, or for the plates. */
const OWN_DIE: ReadonlySet<QuoteTypeId> = new Set(["diecut", "partition"]);
const OWN_PLATES: ReadonlySet<QuoteTypeId> = new Set([
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
  "lamination",
  "custom_lamination",
]);

/**
 * Plates, dies and tooling the quote type has no field for (docs/quoting.md, "Plates, dies and
 * tooling"): each is billed once, as its own line.
 */
export function OneTimeFields({
  quoteType,
  inputs,
  onChange,
  currency,
  readOnly,
}: {
  readonly quoteType: QuoteTypeId;
  readonly inputs: BaseInputs;
  /** What the customer pays in. */
  readonly currency: PriceCurrency;
  readonly onChange: (inputs: BaseInputs) => void;
  readonly readOnly: boolean;
}) {
  const twin = foreignTwin(currency);
  const list = inputs.oneTimeCharges ?? [];
  const set = (next: ReadonlyArray<OneTimeInput>) => {
    const { oneTimeCharges: _, ...rest } = inputs;
    onChange(next.length === 0 ? rest : { ...rest, oneTimeCharges: next });
  };
  const change = (i: number, next: OneTimeInput) => set(list.map((c, j) => (j === i ? next : c)));
  // Pads die cut off a roll have the die beside their cutter.
  const { rollStock } = inputs as { readonly rollStock?: PadRollStock };
  const ownDie = OWN_DIE.has(quoteType) || rollStock?.cut === "die";
  const offers = [
    ...(ownDie ? [] : ["Cutting die"]),
    ...(OWN_PLATES.has(quoteType) ? [] : ["Printing plates"]),
    "Tooling",
  ];
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Billed once"
        help={
          <p>
            Each is a line of its own on the quote and on the first invoice, never in the unit
            price. Tick “To be confirmed” when the cost isn't known yet: the quote says so, and
            converting asks for the amount. The status prints beside it: tooling on file or the
            customer's own is listed at no charge.
          </p>
        }
      >
        {list.length > 0 && (
          <ul aria-label="Tooling" className="space-y-1.5">
            {list.map((c, i) => {
              const what = c.label.trim() || `Charge ${i + 1}`;
              return (
                // A row is its place in the list: its name is typed here.
                <li key={i} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Input
                    aria-label={`Charge ${i + 1}`}
                    autoComplete="off"
                    maxLength={ONE_TIME_LABEL_MAX}
                    placeholder="Tooling"
                    className="h-9 min-w-40 flex-1"
                    value={c.label}
                    onChange={(e) => change(i, { ...c, label: e.target.value })}
                  />
                  <NumberInput
                    aria-label={`${what} amount`}
                    prefix="$"
                    min={0}
                    className={twin ? undefined : "w-28"}
                    twin={twin}
                    decimals={2}
                    disabled={hasNoAmount(c)}
                    value={c.amount}
                    onChange={(v) => change(i, { ...c, amount: v ?? 0 })}
                  />
                  <ToolingStateFields
                    what={what}
                    value={c}
                    onChange={(state) => change(i, withToolingState(c, state))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground"
                    aria-label={`Remove ${what}`}
                    onClick={() => set(list.filter((_, j) => j !== i))}
                  >
                    <XIcon />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {list.length < MAX_ONE_TIME_CHARGES && (
          <div className="flex flex-wrap gap-1.5">
            {offers.map((label) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => set([...list, { label, amount: 0 }])}
              >
                <PlusIcon />
                {label}
              </Button>
            ))}
          </div>
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
