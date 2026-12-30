import {
  type BaseInputs,
  MAX_PRICE_EXTRAS,
  PRICE_EXTRA_LABEL_MAX,
  type PriceExtra,
  priceExtraLabel,
} from "@rl-one/domain/quoting";
import { PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput, QuoteForm, QuoteSection, Segmented } from "../fields";

const KINDS: ReadonlyArray<{ readonly value: PriceExtra["kind"]; readonly label: string }> = [
  { value: "outside", label: "Outside work" },
  { value: "bought_in", label: "Bought-in part" },
];
const PER: ReadonlyArray<{ readonly value: PriceExtra["per"]; readonly label: string }> = [
  { value: "piece", label: "a piece" },
  { value: "order", label: "an order" },
];
const PRICED = [
  { value: "markup", label: "With margin" },
  { value: "cost", label: "At cost" },
] as const;

/**
 * Outside work and bought-in parts that go in the unit price (docs/quoting.md, "Outside work and
 * bought-in parts"): a coating a supplier puts on, a handle bought in.
 */
export function ExtrasFields({
  inputs,
  onChange,
  readOnly,
}: {
  readonly inputs: BaseInputs;
  readonly onChange: (inputs: BaseInputs) => void;
  readonly readOnly: boolean;
}) {
  const list = inputs.priceExtras ?? [];
  const set = (next: ReadonlyArray<PriceExtra>) => {
    const { priceExtras: _, ...rest } = inputs;
    onChange(next.length === 0 ? rest : { ...rest, priceExtras: next });
  };
  const change = (i: number, patch: Partial<PriceExtra>) =>
    set(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="In the price"
        help={
          <p>
            Work another company does and parts we buy in, for each piece or for the whole order.
            With margin, each quantity's margin is added; at cost, the customer pays what we pay.
            The customer sees one unit price. What is billed once, such as a die, goes under
            Tooling.
          </p>
        }
      >
        {list.length > 0 && (
          <ul aria-label="Outside work and bought-in parts" className="space-y-2">
            {list.map((x, i) => {
              const what = x.label.trim() || `${priceExtraLabel(x)} ${i + 1}`;
              return (
                // A row is its place in the list: its name is typed here.
                <li key={i} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Segmented
                    label={`${what} kind`}
                    value={x.kind}
                    options={KINDS}
                    onChange={(kind) => change(i, { kind })}
                  />
                  <Input
                    aria-label={`Extra ${i + 1}`}
                    autoComplete="off"
                    maxLength={PRICE_EXTRA_LABEL_MAX}
                    placeholder={x.kind === "outside" ? "e.g. Wax coating" : "e.g. Plastic handle"}
                    className="h-9 min-w-40 flex-1"
                    value={x.label}
                    onChange={(e) => change(i, { label: e.target.value })}
                  />
                  <NumberInput
                    aria-label={`${what} cost`}
                    prefix="$"
                    min={0}
                    className="w-28"
                    value={x.cost}
                    onChange={(cost) => change(i, { cost: cost ?? 0 })}
                  />
                  <Segmented
                    label={`${what} is for`}
                    value={x.per}
                    options={PER}
                    onChange={(per) => change(i, { per })}
                  />
                  <Segmented
                    label={`${what} is priced`}
                    value={x.markup ? "markup" : "cost"}
                    options={PRICED}
                    onChange={(v) => change(i, { markup: v === "markup" })}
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
        {list.length < MAX_PRICE_EXTRAS && (
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map(({ value: kind, label }) => (
              <Button
                key={kind}
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  set([...list, { kind, label: "", cost: 0, per: "piece", markup: true }])
                }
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
