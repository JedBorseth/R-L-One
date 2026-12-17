import { inchesText, parseInches } from "@rl-one/domain/quoting";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Small, dense inputs for quote type forms (docs/quoting.md, "Web"). Every quote type's form
 * builds from these so the forms look alike. Values are committed on every keystroke that
 * parses; a half-typed value ("12 3/") stays in the box without being committed.
 *
 * Shared file: add new primitives at the end; do not change an existing one's props.
 */

/** A titled group of fields inside a form (a card on desktop, stacked on a phone). */
export function QuoteSection({
  title,
  hint,
  actions,
  children,
  className,
}: {
  readonly title: ReactNode;
  readonly hint?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <section
      className={cn(
        "bg-card shadow-card ring-border/60 space-y-3 rounded-xl p-4 ring-1",
        className,
      )}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A responsive grid of fields: 2 columns on a phone, up to `cols` on wide screens. */
export function FieldGrid({
  children,
  cols = 4,
}: {
  readonly children: ReactNode;
  readonly cols?: 2 | 3 | 4 | 6 | undefined;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3",
        cols === 3 && "sm:grid-cols-3",
        cols === 4 && "sm:grid-cols-4",
        cols === 6 && "sm:grid-cols-3 lg:grid-cols-6",
      )}
    >
      {children}
    </div>
  );
}

/** A label above a control. */
export function QField({
  label,
  hint,
  children,
  className,
  htmlFor,
}: {
  readonly label: ReactNode;
  readonly hint?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly htmlFor?: string | undefined;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={htmlFor} className="text-muted-foreground truncate text-xs font-medium">
        {label}
      </label>
      {children}
      {hint && <span className="text-muted-foreground text-[11px] leading-tight">{hint}</span>}
    </div>
  );
}

/** Keeps the typed text while it does not parse, and follows `value` when it changes elsewhere. */
function useDraft(value: number | null, show: (v: number) => string) {
  const [text, setText] = useState(value === null ? "" : show(value));
  const [last, setLast] = useState(value);
  useEffect(() => {
    if (value !== last) {
      setLast(value);
      setText(value === null ? "" : show(value));
    }
  }, [value, last, show]);
  return [text, setText, setLast] as const;
}

const showNumber = (v: number) => String(v);

/** A number. Blank commits `null` when `allowBlank`, else nothing. */
export function NumberInput({
  label,
  value,
  onChange,
  suffix,
  prefix,
  hint,
  min,
  allowBlank = false,
  disabled,
  className,
  placeholder,
  "aria-label": ariaLabel,
}: {
  readonly label?: ReactNode | undefined;
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  readonly suffix?: ReactNode | undefined;
  readonly prefix?: ReactNode | undefined;
  readonly hint?: ReactNode | undefined;
  readonly min?: number | undefined;
  readonly allowBlank?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /** Shown while blank, e.g. the value a blank stands for. */
  readonly placeholder?: string | undefined;
  readonly "aria-label"?: string | undefined;
}) {
  const id = useId();
  const [text, setText, setLast] = useDraft(value, showNumber);
  const input = (
    <div className="relative flex items-center">
      {prefix && (
        <span className="text-muted-foreground pointer-events-none absolute left-2 text-sm">
          {prefix}
        </span>
      )}
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
        className={cn("h-9 text-right tabular-nums", prefix && "pl-6", suffix && "pr-10")}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          const clean = t.replace(/[$,\s%]/g, "");
          if (clean === "") {
            if (allowBlank) {
              setLast(null);
              onChange(null);
            }
            return;
          }
          const n = Number(clean);
          if (Number.isFinite(n) && (min === undefined || n >= min)) {
            setLast(n);
            onChange(n);
          }
        }}
        onBlur={() => setText(value === null ? "" : showNumber(value))}
      />
      {suffix && (
        <span className="text-muted-foreground pointer-events-none absolute right-2 text-xs">
          {suffix}
        </span>
      )}
    </div>
  );
  if (label === undefined) return <div className={className}>{input}</div>;
  return (
    <QField label={label} hint={hint} htmlFor={id} className={className}>
      {input}
    </QField>
  );
}

/** Inches, typed as "12.375", "12 3/8" or "12-3/8"; shown back in decimals, to the sixteenth. */
export function InchInput({
  label,
  value,
  onChange,
  hint,
  disabled,
  className,
}: {
  readonly label: ReactNode;
  readonly value: number;
  readonly onChange: (inches: number) => void;
  readonly hint?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const id = useId();
  const [text, setText, setLast] = useDraft(value, inchesText);
  return (
    <QField label={label} hint={hint} htmlFor={id} className={className}>
      <div className="relative flex items-center">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          disabled={disabled}
          className="h-9 pr-6 text-right tabular-nums"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseInches(e.target.value);
            if (Number.isFinite(v) && v >= 0) {
              setLast(v);
              onChange(v);
            }
          }}
          onBlur={() => setText(inchesText(value))}
        />
        <span className="text-muted-foreground pointer-events-none absolute right-2 text-xs">
          in
        </span>
      </div>
    </QField>
  );
}

/** A pill checkbox, for machine and option ticks. */
export function CheckChip({
  checked,
  onChange,
  children,
  disabled,
  title,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly title?: string | undefined;
}) {
  return (
    <label
      title={title}
      className={cn(
        "inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium select-none",
        checked ? "border-foreground bg-muted" : "border-border bg-card",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        type="checkbox"
        className="accent-foreground size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

/** A row of CheckChips. */
export function ChipRow({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

/** A segmented choice between a few options. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  className,
}: {
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: ReactNode }>;
  readonly onChange: (value: T) => void;
  readonly label?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <fieldset
      aria-label={label}
      disabled={disabled}
      className={cn(
        "bg-muted inline-flex flex-wrap gap-0.5 rounded-lg border-0 p-0.5",
        disabled && "opacity-60",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-8 rounded-md px-3 text-sm font-medium",
            o.value === value
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

/** A native select (fast, phone-friendly) styled like the inputs. */
export function SelectInput<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  disabled,
  className,
}: {
  readonly label: ReactNode;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly onChange: (value: T) => void;
  readonly hint?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const id = useId();
  return (
    <QField label={label} hint={hint} htmlFor={id} className={className}>
      <select
        id={id}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </QField>
  );
}

/** A note under a section: muted, small. */
export function QuoteHint({ children }: { readonly children: ReactNode }) {
  return <p className="text-muted-foreground text-xs leading-relaxed">{children}</p>;
}

/** A line of text (a description, a task). Commits on every keystroke. */
export function TextInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  readonly label?: ReactNode | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string | undefined;
  readonly hint?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly "aria-label"?: string | undefined;
}) {
  const id = useId();
  const input = (
    <Input
      id={id}
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
      className="h-9"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  if (label === undefined) return <div className={className}>{input}</div>;
  return (
    <QField label={label} hint={hint} htmlFor={id} className={className}>
      {input}
    </QField>
  );
}

/**
 * One row of a repeating list (a board line, an operation, a labour line): a bordered block
 * with a title, a live hint and move up / move down / remove buttons. Omit a handler to hide
 * its button.
 */
export function LineItem({
  title,
  hint,
  onUp,
  onDown,
  onRemove,
  disabled,
  children,
}: {
  readonly title: ReactNode;
  readonly hint?: ReactNode | undefined;
  readonly onUp?: (() => void) | undefined;
  readonly onDown?: (() => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const btn =
    "text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-8 items-center justify-center rounded-md text-sm disabled:opacity-40";
  return (
    <div className="border-border/70 space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{title}</span>
        {hint && <span className="text-muted-foreground text-xs tabular-nums">{hint}</span>}
        <span className="ml-auto flex items-center">
          {onUp && (
            <button
              type="button"
              className={btn}
              onClick={onUp}
              disabled={disabled}
              aria-label="Move up"
            >
              ↑
            </button>
          )}
          {onDown && (
            <button
              type="button"
              className={btn}
              onClick={onDown}
              disabled={disabled}
              aria-label="Move down"
            >
              ↓
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              className={btn}
              onClick={onRemove}
              disabled={disabled}
              aria-label="Remove"
            >
              ×
            </button>
          )}
        </span>
      </div>
      {children}
    </div>
  );
}

/** A list of quantities typed as "250, 500, 1000". Commits when at least one parses. */
export function QuantityListInput({
  value,
  onChange,
  disabled,
  id,
  "aria-label": ariaLabel = "Quantities",
}: {
  readonly value: ReadonlyArray<number>;
  readonly onChange: (next: ReadonlyArray<number>) => void;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly "aria-label"?: string | undefined;
}) {
  const formatted = value.join(", ");
  const [text, setText] = useState(formatted);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(formatted);
  }, [formatted, focused]);
  return (
    <Input
      id={id}
      className="h-9 tabular-nums"
      inputMode="numeric"
      autoComplete="off"
      disabled={disabled}
      value={text}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        setText(e.target.value);
        const list = e.target.value
          .split(/[\s,;]+/)
          .map((x) => Number(x.replace(/[^0-9.]/g, "")))
          .filter((x) => Number.isFinite(x) && x > 0);
        if (list.length) onChange(list);
      }}
      onBlur={() => {
        setFocused(false);
        setText(formatted);
      }}
    />
  );
}
