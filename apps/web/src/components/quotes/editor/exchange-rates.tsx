import type { QuoteRates } from "@rl-one/domain/quoting";
import { Button } from "@/components/ui/button";
import { NumberInput } from "../fields";

/** A rate as Setup shows it, to four decimals at most. */
const showRate = (rate: number) => String(Math.round(rate * 10_000) / 10_000);

/**
 * The exchange rates this quote is priced with (docs/quoting.md, "A quote's own exchange
 * rates"): the US$ buying rate its US$ price books are costed at, and the US$ selling divisor
 * its customer's copy divides by. They start as Setup's and are saved with the quote; one that
 * is not Setup's says so, with Setup's beside it to go back to. While both are Setup's they share
 * one line, so the prices and what is under them fit the screen.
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
  const bothSetups = value.fxUSDCAD === setup.fxUSDCAD && value.usdSell === setup.usdSell;
  return (
    <section
      aria-label="Exchange rates"
      className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-xs"
    >
      <RateRow
        label="US$ buying rate"
        hint="CA$ per US$ for US$ board prices"
        value={value.fxUSDCAD}
        setup={setup.fxUSDCAD}
        readOnly={readOnly}
        says={!bothSetups}
        onChange={(fxUSDCAD) => onChange({ fxUSDCAD })}
      />
      <RateRow
        label="US$ selling divisor"
        hint="CA$ price ÷ this = the customer's US$ price"
        value={value.usdSell}
        setup={setup.usdSell}
        readOnly={readOnly}
        says={!bothSetups}
        onChange={(usdSell) => onChange({ usdSell })}
      />
      {bothSetups && <span className="text-muted-foreground">Both Setup's</span>}
    </section>
  );
}

function RateRow({
  label,
  hint,
  value,
  setup,
  readOnly,
  says,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly value: number;
  readonly setup: number;
  readonly readOnly: boolean;
  /** Whether it says whose rate it is; not when one word does for both. */
  readonly says: boolean;
  readonly onChange: (rate: number) => void;
}) {
  const changed = value !== setup;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className="text-muted-foreground shrink-0" title={hint}>
        {label}
      </span>
      <NumberInput
        aria-label={label}
        min={0.0001}
        className="w-18"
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
              // No icon: "Changed from Setup's 1.4434" and this fit the rate's own line.
              className="text-info-ink px-1"
              aria-label={`Use Setup's ${label}`}
              onClick={() => onChange(setup)}
            >
              Use Setup's
            </Button>
          )}
        </>
      ) : (
        says && <span className="text-muted-foreground">Setup's</span>
      )}
    </div>
  );
}
