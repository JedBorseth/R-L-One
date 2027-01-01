import { useState } from "react";
import { PriceInput } from "@/components/price-input";
import type { PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { fmt4, parsePrice } from "./draft";

/**
 * Compact inline inputs for the price-book tables. A number cell keeps what is typed while
 * it can't be used (and says so), commits on every keystroke that can, and follows its
 * value when it changes elsewhere (a paste, a restored version).
 */

const cellClass =
  "border-input bg-background focus-visible:ring-ring/50 h-9 rounded-md border px-2 text-sm compact:h-(--control-h-sm) compact:px-1.5 compact:text-[13px] outline-none focus-visible:ring-[3px] aria-invalid:border-critical";

export function NumCell({
  value,
  onChange,
  label,
  blank = "—",
  allowBlank = true,
  min,
  className,
  title,
  twin = null,
}: {
  readonly value: number | null | undefined;
  readonly onChange: (value: number | null) => void;
  readonly label: string;
  /** Placeholder when blank. */
  readonly blank?: string | undefined;
  readonly allowBlank?: boolean | undefined;
  /** The smallest number it takes: a price can't be a minus. */
  readonly min?: number | undefined;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
  /** For a price in another currency: the linked box of what it is in Canadian dollars. */
  readonly twin?: PriceTwin | null | undefined;
}) {
  const shown = fmt4(value);
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  const [last, setLast] = useState(value);
  // As it renders, not after: a late value must not land beside what is typed by then.
  if (!Object.is(value, last)) {
    setLast(value);
    const n = parsePrice(text);
    const same =
      n === (value ?? null) || (n != null && value != null && Math.abs(n - value) < 1e-9);
    if (!same) {
      setText(fmt4(value));
      setBad(false);
    }
  }
  return (
    <PriceInput
      twin={twin}
      stacked
      type="text"
      inputMode="decimal"
      autoComplete="off"
      data-book-cell=""
      refuses={(n) => (min !== undefined && n < min ? `Enter a number, ${min} or more.` : null)}
      aria-label={label}
      aria-invalid={bad || undefined}
      title={
        bad
          ? min === undefined
            ? "Enter a number"
            : `Enter a number, ${min} or more`
          : (title ?? (shown !== String(value ?? "") ? `Exact: ${value}` : undefined))
      }
      placeholder={blank}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        const n = parsePrice(t);
        if (
          Number.isNaN(n) ||
          (n === null && !allowBlank) ||
          (n !== null && min != null && n < min)
        ) {
          setBad(true);
          return;
        }
        setBad(false);
        onChange(n);
      }}
      onBlur={() => {
        if (bad) {
          setText(fmt4(value));
          setBad(false);
        }
      }}
      className={cn(
        cellClass,
        "w-24 text-right tabular-nums placeholder:text-muted-foreground/60",
        className,
      )}
    />
  );
}

export function TextCell({
  value,
  onChange,
  label,
  placeholder,
  className,
  title,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
}) {
  return (
    <input
      type="text"
      autoComplete="off"
      aria-label={label}
      title={title}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(cellClass, "w-32", className)}
    />
  );
}

/** A text cell committed on blur (lists and rules, which only parse once typed in full). */
export function BlurCell({
  value,
  onCommit,
  label,
  placeholder,
  className,
}: {
  readonly value: string;
  readonly onCommit: (value: string) => void;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
}) {
  const [text, setText] = useState(value);
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(value);
  }
  return (
    <input
      type="text"
      autoComplete="off"
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== value) onCommit(text);
      }}
      className={cn(cellClass, "w-28", className)}
    />
  );
}

export function SelectCell<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
  readonly label: string;
  readonly className?: string | undefined;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cn(cellClass, "px-1.5", className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
