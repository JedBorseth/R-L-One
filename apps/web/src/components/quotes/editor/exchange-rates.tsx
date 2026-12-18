import type { QuoteRates } from "@rl-one/domain/quoting";
import { RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumberInput } from "../fields";

/** A rate as Setup shows it, to four decimals at most. */
const showRate = (rate: number) => String(Math.round(rate * 10_000) / 10_000);

/**
 * The exchange rates this quote is priced with (docs/quoting.md, "A quote's own exchange
 * rates"): the US$ buying rate its US$ price books are costed at, and the US$ selling divisor
 * its customer's copy divides by. They start as Setup's and are saved with the quote; one that
 * is not Setup's says so, with Setup's beside it to go back to.
 */
export function ExchangeRatesField({
  value,
  setup,
  readOnly,
  onChange,
}: {
  readonly value: QuoteRates;
  /** Setup's rates now. */
  readonly setup: QuoteRates;
  readonly readOnly: boolean;
  readonly onChange: (patch: Partial<QuoteRates>) => void;
}) {
  return (
    <section aria-label="Exchange rates" className="basis-full space-y-1 text-xs">
      <RateRow
        label="US$ buying rate"
        hint="CA$ per US$ for US$ board prices"
        value={value.fxUSDCAD}
        setup={setup.fxUSDCAD}
        readOnly={readOnly}
        onChange={(fxUSDCAD) => onChange({ fxUSDCAD })}
      />
      <RateRow
        label="US$ selling divisor"
        hint="CA$ price ÷ this = the customer's US$ price"
        value={value.usdSell}
        setup={setup.usdSell}
        readOnly={readOnly}
        onChange={(usdSell) => onChange({ usdSell })}
      />
    </section>
  );
}

function RateRow({
  label,
  hint,
  value,
  setup,
  readOnly,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: number;
  readonly setup: number;
  readonly readOnly: boolean;
  readonly onChange: (rate: number) => void;
}) {
  const changed = value !== setup;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-muted-foreground w-32 shrink-0" title={hint}>
        {label}
      </span>
      <NumberInput
        aria-label={label}
        min={0.0001}
        className="w-24"
        value={value}
        disabled={readOnly}
        onChange={(v) => v !== null && v > 0 && onChange(v)}
      />
      {changed ? (
        <>
          <span className="font-medium text-amber-700 dark:text-amber-400">
            Changed from Setup's {showRate(setup)}
          </span>
          {!readOnly && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={`Use Setup's ${label}`}
              onClick={() => onChange(setup)}
            >
              <RotateCcwIcon />
              Use Setup's
            </Button>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">Setup's</span>
      )}
    </div>
  );
}
