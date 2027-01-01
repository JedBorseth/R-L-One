import { HOME_PRICE_CURRENCY, type PriceCurrency } from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { HelpTip } from "@/components/help-tip";
import { PriceInput } from "@/components/price-input";
import { Input } from "@/components/ui/input";
import { readNumber } from "@/lib/format";
import type { PriceTwin } from "@/lib/price-twin";
import { foreignTwin } from "@/lib/price-twin";
import { parseQuantityList } from "@/lib/quantity";
import { readTyped } from "@/lib/typed-number";
import { sayStopped } from "@/lib/unread-number";
import { cn } from "@/lib/utils";

/**
 * Small, dense inputs for quote type forms (docs/quoting.md, "Web"). Every quote type's form
 * builds from these so the forms look alike. Values are committed on every keystroke that
 * parses; a half-typed value ("12 3/") stays in the box without being committed.
 *
 * Shared file: add new primitives at the end; do not change an existing one's props.
 */

/** Whether sections below are a quote form's labelled rows (`QuoteForm`) instead of cards. */
const FormRows = createContext(false);

/**
 * A titled group of fields: a card on the rates and price book screens, and one labelled row
 * of the form inside a `QuoteForm` (the title on the left, `hint` and `help` behind a "?").
 */
export function QuoteSection({
  title,
  hint,
  help,
  actions,
  side,
  children,
  className,
}: {
  readonly title: ReactNode;
  readonly hint?: ReactNode | undefined;
  /** How the section works, a click away in a quote form; a card shows it under its fields. */
  readonly help?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
  /** Ticks under a row's name, beside its fields, so they add no height (`SideTick`). */
  readonly side?: ReactNode | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  const row = useContext(FormRows);
  const titleId = useId();
  if (row) {
    return (
      <section
        aria-labelledby={titleId}
        data-slot="quote-section"
        className={cn(
          "grid min-w-0 gap-x-3 gap-y-1 border-t py-2 first:border-t-0 first:pt-0 compact:py-1 @xl/quote-form:grid-cols-[5.25rem_minmax(0,1fr)]",
          className,
        )}
      >
        <header
          className={cn(
            "flex items-start gap-1 @xl/quote-form:pt-[1.1rem]",
            side !== undefined && "flex-wrap content-start",
          )}
        >
          <h3 id={titleId} className="text-[13px] leading-5 font-semibold">
            {title}
          </h3>
          {(hint || help) && (
            <HelpTip label={typeof title === "string" ? title : "this section"}>
              {hint && <p className="text-foreground font-medium first-letter:uppercase">{hint}</p>}
              {help}
            </HelpTip>
          )}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
          {side && (
            <div className="flex basis-full flex-wrap gap-x-3 gap-y-1 @xl/quote-form:flex-col">
              {side}
            </div>
          )}
        </header>
        <div className="min-w-0 space-y-2 compact:space-y-1">{children}</div>
      </section>
    );
  }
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
      {side && <div className="flex flex-wrap gap-x-3 gap-y-1">{side}</div>}
      {children}
      {/* A div, not QuoteHint's <p>: help is often paragraphs, and a <p> can't hold another. */}
      {help && <div className="text-muted-foreground text-xs leading-relaxed">{help}</div>}
    </section>
  );
}

/** A small tick under a section's name (`QuoteSection.side`): a short word, its full name said. */
export function SideTick({
  label,
  title,
  checked,
  onChange,
  children,
}: {
  /** The full name, for a screen reader: "Customer supplies the board". */
  readonly label: string;
  readonly title: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <label
      title={title}
      className={cn(
        "inline-flex cursor-pointer items-start gap-1.5 text-xs leading-4 select-none",
        checked ? "font-medium" : "text-muted-foreground",
      )}
    >
      <input
        type="checkbox"
        aria-label={label}
        className="accent-foreground mt-px size-3.5 shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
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

/**
 * Keeps the typed text while it does not parse, and follows `value` when it changes elsewhere. It
 * follows as it renders, not in an effect after: a box unlocked once its value has loaded was
 * otherwise on screen empty for a moment, and the value landed beside what was typed by then.
 */
function useDraft(value: number | null, show: (v: number) => string) {
  const [text, setText] = useState(value === null ? "" : show(value));
  const [last, setLast] = useState(value);
  if (!Object.is(value, last)) {
    setLast(value);
    setText(value === null ? "" : show(value));
  }
  return [text, setText, setLast] as const;
}

const showNumber = (v: number) => String(v);

/**
 * What the quote's customer pays in, for the amounts among a quote type's fields that go on their
 * copy (a die, plates): `NumberInput` with `toCustomer` takes those in either currency.
 */
export const CustomerCurrency = createContext<PriceCurrency>(HOME_PRICE_CURRENCY);

/** A number. Blank commits `null` when `allowBlank`, else nothing. */
export function NumberInput({
  label,
  value,
  onChange,
  suffix,
  prefix,
  hint,
  min,
  max,
  whole = false,
  allowBlank = false,
  disabled,
  className,
  inputClassName,
  placeholder,
  twin: given = null,
  toCustomer = false,
  decimals,
  "aria-label": ariaLabel,
}: {
  readonly label?: ReactNode | undefined;
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  readonly suffix?: ReactNode | undefined;
  readonly prefix?: ReactNode | undefined;
  readonly hint?: ReactNode | undefined;
  readonly min?: number | undefined;
  /** The most it takes: more is refused, not cut down to it. */
  readonly max?: number | undefined;
  /** A count: 2.5 is refused, not rounded. */
  readonly whole?: boolean | undefined;
  readonly allowBlank?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /** Classes for the box itself, e.g. less padding where the field is narrow. */
  readonly inputClassName?: string | undefined;
  /** Shown while blank, e.g. the value a blank stands for. */
  readonly placeholder?: string | undefined;
  /** For a price: the linked box of its other currency. Each box then shows its own sign. */
  readonly twin?: PriceTwin | null | undefined;
  /** An amount the customer is charged, kept in Canadian dollars (`CustomerCurrency`). */
  readonly toCustomer?: boolean | undefined;
  /** The decimals a `twin`'s price is kept to. */
  readonly decimals?: number | undefined;
  readonly "aria-label"?: string | undefined;
}) {
  const id = useId();
  const customerPays = useContext(CustomerCurrency);
  const twin = toCustomer ? foreignTwin(customerPays) : given;
  const [text, setText, setLast] = useDraft(value, showNumber);
  /** The value when the box was entered: what stays when the text left in it can't be used. */
  const entered = useRef(value);
  const [refused, setRefused] = useState<string | null>(null);
  const kind = whole ? "whole number" : "number";
  // What can't be read at all says so; a number out of range says the range.
  const wanted =
    readTyped(text, whole ? "whole" : "number")?.problem ??
    (min === undefined
      ? `Enter a ${kind}`
      : max === undefined
        ? `Enter a ${kind}, ${showNumber(min)} or more`
        : `Enter a ${kind} from ${showNumber(min)} to ${showNumber(max)}`);
  const problem = refused !== null && refused === text ? wanted : null;
  const fits = (n: number) =>
    (min === undefined || n >= min) &&
    (max === undefined || n <= max) &&
    (!whole || Number.isInteger(n));
  const isUsable = (t: string) => {
    const n = readNumber(t);
    return t.trim() === "" ? allowBlank : n !== null && fits(n);
  };
  // Said beside the box once it is left, but it stops a save (Ctrl+S) before that too.
  const unread =
    text !== (value === null ? "" : showNumber(value)) && !isUsable(text) ? wanted : problem;
  const input = (
    <div className="relative flex items-center">
      {prefix && twin === null && (
        <span className="text-muted-foreground pointer-events-none absolute left-2 text-sm">
          {prefix}
        </span>
      )}
      <PriceInput
        twin={twin}
        decimals={decimals ?? (toCustomer ? 2 : undefined)}
        id={id}
        reads="text"
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
        className={cn(
          "h-9 text-right tabular-nums",
          prefix && "pl-6",
          // A unit in words takes more room than "%" or "/hr".
          suffix && (typeof suffix === "string" && suffix.length > 6 ? "pr-24" : "pr-10"),
          inputClassName,
        )}
        placeholder={placeholder}
        aria-invalid={problem !== null || undefined}
        title={problem ?? undefined}
        data-unread={unread ?? undefined}
        value={text}
        onFocus={() => {
          if (problem === null) entered.current = value;
        }}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (t.trim() === "") {
            if (allowBlank) {
              setLast(null);
              onChange(null);
            }
            return;
          }
          const n = readNumber(t);
          if (n !== null && fits(n)) {
            setLast(n);
            onChange(n);
          }
        }}
        onBlur={() => {
          if (isUsable(text)) {
            setText(value === null ? "" : showNumber(value));
            return;
          }
          // Left as typed and marked, not put back without a word. What the first keystrokes
          // of it gave ("1" of "1,35") is undone.
          setRefused(text);
          if (value !== entered.current) {
            setLast(entered.current);
            onChange(entered.current);
          }
        }}
      />
      {suffix && (
        <span className="text-muted-foreground pointer-events-none absolute right-2 text-xs">
          {suffix}
        </span>
      )}
    </div>
  );
  if (label === undefined) {
    return (
      <div className={className}>
        {input}
        {problem && (
          <span role="alert" className="text-critical-ink block text-[11px] leading-tight">
            {problem}
          </span>
        )}
      </div>
    );
  }
  return (
    <QField
      label={label}
      hint={problem ? <span className="text-critical-ink">{problem}</span> : hint}
      htmlFor={id}
      className={className}
    >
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
  inputClassName,
}: {
  readonly label: ReactNode;
  readonly value: number;
  readonly onChange: (inches: number) => void;
  readonly hint?: ReactNode | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /** Classes for the box itself, e.g. less padding where the field is narrow. */
  readonly inputClassName?: string | undefined;
}) {
  const id = useId();
  const [text, setText, setLast] = useDraft(value, inchesText);
  return (
    <QField label={label} hint={hint} htmlFor={id} className={className}>
      <div className="relative flex items-center">
        <Input
          id={id}
          reads="size"
          autoComplete="off"
          disabled={disabled}
          className={cn("h-9 pr-6 text-right tabular-nums", inputClassName)}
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
  "aria-label": ariaLabel,
  value,
  options,
  onChange,
  hint,
  disabled,
  className,
}: {
  readonly label?: ReactNode;
  /** The name for a screen reader where no label is shown, as in a table. */
  readonly "aria-label"?: string | undefined;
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
        aria-label={ariaLabel}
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
  list,
  "aria-label": ariaLabel,
}: {
  readonly label?: ReactNode | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string | undefined;
  /** The id of a `datalist` whose options are offered as it is typed. */
  readonly list?: string | undefined;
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
      list={list}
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

/** Several quantities: "250, 500, 1000", "1,000 2,500". Commits when every one of them reads. */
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
  /** Left in the box though it can't be read. */
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (!focused && refused === null) setText(formatted);
  }, [formatted, focused, refused]);
  return (
    <div className="grid gap-1">
      <Input
        id={id}
        className="h-9 tabular-nums"
        reads="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={text}
        aria-label={ariaLabel}
        aria-invalid={refused !== null || undefined}
        title={
          refused === null
            ? undefined
            : "Type whole numbers with commas between, like 250, 500, 1000."
        }
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setText(e.target.value);
          setRefused(null);
          const list = parseQuantityList(e.target.value);
          if (list !== null) onChange(list);
        }}
        onBlur={() => {
          setFocused(false);
          const unread = text.trim() !== "" && parseQuantityList(text) === null;
          setRefused(unread ? text : null);
          if (!unread) setText(formatted);
        }}
      />
      {refused !== null && (
        <span role="alert" className="text-critical-ink text-[11px] leading-tight">
          Type whole numbers with commas between, like 250, 500, 1000. Still using {formatted}.
        </span>
      )}
    </div>
  );
}

/**
 * The sizes of the quote page's fields, for `QuoteForm` and the panels beside it: controls a
 * step smaller than the rest of the app's (32px, and 28px in compact view), so a whole quote
 * fits the screen. Also sizes the pieces placed inside as they are (the board picker, the
 * printing fields).
 */
export const QUOTE_DENSE = cn(
  "[&_.gap-1]:gap-0.5 [&_.h-9]:h-8 [&_.min-h-8]:min-h-7 [&_.min-h-9]:min-h-7 [&_.space-y-3]:space-y-2",
  "[&_label.rounded-full]:rounded-md [&_label.rounded-full]:px-2 [&_label.rounded-full]:py-0.5 [&_label.rounded-full]:text-[13px] [&_label.rounded-full>input]:size-3.5",
  "compact:[&_.h-9]:h-7 compact:[&_.min-h-8]:min-h-6 compact:[&_.min-h-9]:min-h-6.5 compact:[&_.gap-2]:gap-1.5 compact:[&_.gap-3]:gap-2",
);

/**
 * A quote type's form: its `QuoteSection`s as labelled rows, all disabled while the quote
 * can't be changed. It lays itself out by its own width (`quote-form`), not the screen's.
 */
export function QuoteForm({
  readOnly = false,
  children,
  className,
}: {
  readonly readOnly?: boolean | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <FormRows value={true}>
      <fieldset
        disabled={readOnly}
        data-slot="quote-form"
        className={cn("@container/quote-form m-0 min-w-0 border-0 p-0", QUOTE_DENSE, className)}
      >
        {children}
      </fieldset>
    </FormRows>
  );
}

/** Twelfths of a form row's width, and the sixths they take where the form is narrow. */
const SPANS = {
  2: "col-span-2 @xl/quote-form:col-span-2",
  3: "col-span-3 @xl/quote-form:col-span-3",
  4: "col-span-3 @xl/quote-form:col-span-4",
  5: "col-span-6 @xl/quote-form:col-span-5",
  6: "col-span-6 @xl/quote-form:col-span-6",
  7: "col-span-6 @xl/quote-form:col-span-7",
  8: "col-span-6 @xl/quote-form:col-span-8",
  12: "col-span-6 @xl/quote-form:col-span-12",
} as const;

/** The class that gives a field its share of a `FieldRow`: so many twelfths of the row. */
export const span = (twelfths: keyof typeof SPANS) => SPANS[twelfths];

/** One row of fields in a `QuoteForm`, in twelfths (`span`); it wraps when they come to more. */
export function FieldRow({ children }: { readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-6 gap-x-2.5 gap-y-2 compact:gap-y-1 @xl/quote-form:grid-cols-12">
      {children}
    </div>
  );
}

/** A label on the same line as the controls after it (a row of ticks). */
export function InlineField({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 items-start gap-x-2 gap-y-1 @xl/quote-form:grid-cols-[4.25rem_minmax(0,1fr)]">
      <span className="text-muted-foreground text-xs leading-5 font-medium @xl/quote-form:leading-7">
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * Whether a box inside `root` still holds something that can't be used, for a Save button to stop
 * at. It gets the focus, and a message says which box it is and why.
 */
export function refusedBox(root: Element | null): boolean {
  const box = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (box === null || box === undefined) return false;
  sayStopped(box, box.title || "What is typed there can't be used.");
  return true;
}
