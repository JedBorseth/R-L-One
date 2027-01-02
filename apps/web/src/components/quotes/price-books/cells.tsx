import { PlusIcon, XIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { fmt4, parseList, parsePrice } from "./draft";

/**
 * A number cell keeps what is typed while it can't be used (and says so), and commits on every
 * keystroke that can.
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
  twin = null,
}: {
  readonly value: number | null | undefined;
  readonly onChange: (value: number | null) => void;
  readonly label: string;
  readonly blank?: string;
  readonly allowBlank?: boolean;
  readonly min?: number;
  readonly className?: string;
  /** The linked Canadian box of a price in another currency. */
  readonly twin?: PriceTwin | null;
}) {
  const shown = fmt4(value);
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  const [last, setLast] = useState(value);
  const reset = () => {
    setText(shown);
    setBad(false);
  };
  // As it renders, not after: a late value must not land beside what is typed by then.
  if (!Object.is(value, last)) {
    setLast(value);
    const n = parsePrice(text);
    const same =
      n === (value ?? null) || (n != null && value != null && Math.abs(n - value) < 1e-9);
    if (!same) reset();
  }
  const wanted = min === undefined ? "Enter a number" : `Enter a number, ${min} or more`;
  const isUnder = (n: number) => min !== undefined && n < min;
  return (
    <PriceInput
      twin={twin}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      data-book-cell=""
      refuses={(n) => (isUnder(n) ? `${wanted}.` : null)}
      aria-label={label}
      aria-invalid={bad || undefined}
      title={bad ? wanted : shown !== String(value ?? "") ? `Exact: ${value}` : undefined}
      placeholder={blank}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parsePrice(e.target.value);
        const unusable = n === null ? !allowBlank : Number.isNaN(n) || isUnder(n);
        setBad(unusable);
        if (!unusable) onChange(n);
      }}
      onBlur={() => bad && reset()}
      className={cn(
        cellClass,
        "w-24 text-right tabular-nums placeholder:text-muted-foreground/60",
        className,
      )}
    />
  );
}

export function TextCell({
  label,
  onChange,
  className,
  ...input
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
} & Omit<ComponentProps<"input">, "value" | "onChange">) {
  return (
    <input
      type="text"
      autoComplete="off"
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      className={cn(cellClass, "w-32", className)}
      {...input}
    />
  );
}

/** Committed on blur: a list or a rule only parses once typed in full. */
export function BlurCell({
  value,
  onCommit,
  className,
  ...cell
}: {
  readonly label: string;
  readonly value: string;
  readonly onCommit: (value: string) => void;
  readonly placeholder: string;
  readonly className?: string;
}) {
  const [text, setText] = useState(value);
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(value);
  }
  return (
    <TextCell
      {...cell}
      value={text}
      onChange={setText}
      onBlur={() => text !== value && onCommit(text)}
      className={cn("w-28", className)}
    />
  );
}

export function FlutesCell({
  flutes,
  onCommit,
}: {
  readonly flutes: ReadonlyArray<string> | null | undefined;
  readonly onCommit: (flutes: Array<string> | null) => void;
}) {
  return (
    <BlurCell
      label="Flutes"
      placeholder="any"
      className="w-20"
      value={(flutes ?? []).join(",")}
      onCommit={(v) => onCommit(parseList(v, true))}
    />
  );
}

type Options<T extends string> = ReadonlyArray<readonly [value: T, label: string]>;

const optionsOf = <T extends string>(options: Options<T>) =>
  options.map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));

export function SelectCell<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  readonly value: T;
  readonly options: Options<T>;
  readonly onChange: (value: T) => void;
  readonly label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cn(cellClass, "px-1.5")}
    >
      {optionsOf(options)}
    </select>
  );
}

export function WallCell({
  wall,
  onChange,
}: {
  readonly wall: "SW" | "DW" | undefined;
  readonly onChange: (wall: "SW" | "DW" | undefined) => void;
}) {
  return (
    <SelectCell
      label="Wall"
      value={wall ?? ""}
      options={[
        ["", "Any"],
        ["SW", "SW"],
        ["DW", "DW"],
      ]}
      onChange={(v) => onChange(v === "" ? undefined : v)}
    />
  );
}

export function RemoveButton({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-muted-foreground hover:text-critical hover:border-critical flex size-9 items-center justify-center rounded-md border"
    >
      <XIcon className="size-4" />
    </button>
  );
}

export function AddRow({
  label,
  hint,
  onAdd,
}: {
  readonly label: string;
  readonly hint: ReactNode;
  readonly onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={onAdd}>
        <PlusIcon />
        {label}
      </Button>
      <span className="text-muted-foreground text-xs">{hint}</span>
    </div>
  );
}

export function WideTable({
  caption,
  children,
}: {
  readonly caption: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table
        data-many-lines=""
        className={cn("min-w-full border-separate border-spacing-0 text-sm", condensedTable)}
      >
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

interface FieldProps {
  readonly label: string;
  readonly hint?: string;
  readonly small?: boolean;
}

export function BookField({
  label,
  hint,
  small = false,
  children,
}: FieldProps & { readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        htmlFor={id}
        className={small ? "text-muted-foreground text-xs font-medium" : "text-sm font-medium"}
      >
        {label}
      </label>
      {children(id)}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </div>
  );
}

export function BookInput({
  label,
  hint,
  small,
  onValue,
  ...input
}: FieldProps & { readonly onValue: (value: string) => void } & Omit<
    ComponentProps<typeof Input>,
    "id" | "onChange"
  >) {
  return (
    <BookField label={label} {...(hint && { hint })} {...(small && { small })}>
      {(id) => <Input id={id} onChange={(e) => onValue(e.target.value)} {...input} />}
    </BookField>
  );
}

export function BookSelect<T extends string>({
  value,
  options,
  onChange,
  ...field
}: FieldProps & {
  readonly value: T;
  readonly options: Options<T>;
  readonly onChange: (value: T) => void;
}) {
  return (
    <BookField {...field}>
      {(id) => (
        <select
          id={id}
          className="border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {optionsOf(options)}
        </select>
      )}
    </BookField>
  );
}

export const CURRENCIES = [
  ["CAD", "CAD"],
  ["USD", "USD"],
] as const;
