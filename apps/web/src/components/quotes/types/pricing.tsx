import type { ReactNode } from "react";
import { NumberInput } from "../fields.tsx";

/**
 * The margin a quote's breaks take unless they have their own, under the rows of "Quantities
 * and prices". Each quote type's `Pricing` is made of these.
 */
export function PricingField({
  label,
  value,
  onChange,
  note,
  allowBlank,
  placeholder,
  max = 95,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (pct: number | null) => void;
  /** Said after the field: what a blank means, a guide. */
  readonly note?: ReactNode | undefined;
  readonly allowBlank?: boolean | undefined;
  readonly placeholder?: string | undefined;
  /** The most it takes; more is refused, and says so. */
  readonly max?: number | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="text-muted-foreground" aria-hidden>
        {label}
      </span>
      <NumberInput
        aria-label={label}
        suffix="%"
        min={0}
        max={max}
        className="w-20"
        allowBlank={allowBlank}
        placeholder={placeholder}
        value={value}
        onChange={(v) => {
          if (v !== null) onChange(v);
          else if (allowBlank) onChange(null);
        }}
      />
      {note && <span className="text-muted-foreground">{note}</span>}
    </div>
  );
}

/** A quote's gross profit %, from 0 to 95. */
export function GpField({
  label,
  value,
  onChange,
  note,
}: {
  readonly label: string;
  readonly value: number;
  readonly onChange: (gpPct: number) => void;
  readonly note?: ReactNode | undefined;
}) {
  return (
    <PricingField
      label={label}
      value={value}
      onChange={(v) => v !== null && onChange(v)}
      note={note}
    />
  );
}
