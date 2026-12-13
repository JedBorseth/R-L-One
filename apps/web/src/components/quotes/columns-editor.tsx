import {
  type ColumnsInput,
  DEFAULT_QTY_COLUMNS,
  DEFAULT_SQFT_COLUMNS,
  intText,
} from "@rl-one/domain/quoting";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CheckChip, QuoteHint, Segmented } from "./fields";

/** Runs under this many sq ft use the small-run rules (rl-erp's `smallSqft`). */
const SMALL_RUN_SQFT = 5000;
const SMALL_RUN_DEFAULT = 20;

const modeDefaults = { qty: DEFAULT_QTY_COLUMNS, sqft: DEFAULT_SQFT_COLUMNS } as const;

/**
 * The quote's price columns (rl-erp quotetpl.js `columnEditor`): a chip per quantity (or total
 * sq ft bracket) to edit or remove, "+ Column", the sq ft / quantity switch when the engine
 * offers both, and the small-run column in sq ft mode. Switching mode keeps each mode's
 * values so switching back restores them.
 */
export function ColumnsEditor({
  value,
  onChange,
  modes,
  unit,
  readOnly,
}: {
  readonly value: ColumnsInput;
  readonly onChange: (next: ColumnsInput) => void;
  /** The engine's `columnModes`. */
  readonly modes: ReadonlyArray<"qty" | "sqft">;
  /** What a unit is called: "boxes", "pads". */
  readonly unit: string;
  readonly readOnly?: boolean | undefined;
}) {
  const remembered = useRef<Partial<Record<"qty" | "sqft", ReadonlyArray<number>>>>({});
  const mode = value.mode;
  const values = value.values;
  const both = modes.includes("qty") && modes.includes("sqft");

  const setValues = (next: ReadonlyArray<number>) => onChange({ ...value, values: next });

  const switchMode = (next: "qty" | "sqft") => {
    if (next === mode) return;
    remembered.current[mode] = values;
    onChange({
      ...value,
      mode: next,
      values: [...(remembered.current[next] ?? modeDefaults[next])],
    });
  };

  const add = () => {
    const last = values.length ? Math.max(...values) : 0;
    setValues([...values, last > 0 ? last * 2 : mode === "qty" ? 1000 : 5000]);
  };

  const small = value.small ?? { show: true, qty: SMALL_RUN_DEFAULT };

  return (
    <div className="space-y-3">
      {both && (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Price columns by"
            value={mode}
            disabled={readOnly}
            onChange={switchMode}
            options={[
              { value: "sqft", label: "By total sq ft" },
              { value: "qty", label: "By quantity" },
            ]}
          />
          <QuoteHint>
            {mode === "sqft"
              ? `Like the sheet: each column is a total-sq-ft bracket; the ${unit} it makes are worked out.`
              : `Type the ${unit} the customer asked for. Runs under ${intText(SMALL_RUN_SQFT)} sq ft use the small-run rules.`}
          </QuoteHint>
        </div>
      )}
      {!both && (
        <QuoteHint>
          {mode === "sqft"
            ? "Each column is a total-sq-ft bracket."
            : `Type the ${unit} the customer asked for.`}
        </QuoteHint>
      )}
      <ul className="flex flex-wrap items-center gap-2" aria-label="Price columns">
        {values.map((v, i) => (
          // Columns are positional; values can repeat while typing.
          <li key={i}>
            <ColumnChip
              value={v}
              label={`Column ${i + 1} ${mode === "sqft" ? "total sq ft" : "quantity"}`}
              suffix={mode === "sqft" ? "sq ft" : undefined}
              disabled={readOnly}
              onChange={(n) => setValues(values.map((x, j) => (j === i ? n : x)))}
              onRemove={
                values.length > 1 ? () => setValues(values.filter((_, j) => j !== i)) : undefined
              }
            />
          </li>
        ))}
        {!readOnly && (
          <li>
            <Button type="button" variant="ghost" size="sm" onClick={add}>
              <PlusIcon />
              Column
            </Button>
          </li>
        )}
      </ul>
      {mode === "sqft" && (
        <div className="flex flex-wrap items-center gap-3">
          <CheckChip
            checked={small.show}
            disabled={readOnly}
            onChange={(show) => onChange({ ...value, small: { ...small, show } })}
          >
            Small-run column (under {intText(SMALL_RUN_SQFT)} sq ft)
          </CheckChip>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground text-xs font-medium" aria-hidden>
              Small-run {unit}
            </span>
            <ColumnChip
              value={small.qty}
              label={`Small-run ${unit}`}
              disabled={readOnly || !small.show}
              onChange={(qty) => onChange({ ...value, small: { ...small, qty } })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** One column's number: commits on every keystroke that parses to a positive number. */
function ColumnChip({
  value,
  onChange,
  onRemove,
  label,
  suffix,
  disabled,
}: {
  readonly value: number;
  readonly onChange: (n: number) => void;
  readonly onRemove?: (() => void) | undefined;
  readonly label: string;
  readonly suffix?: string | undefined;
  readonly disabled?: boolean | undefined;
}) {
  const id = useId();
  const [text, setText] = useState(intText(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(intText(value));
  }, [value, focused]);
  return (
    <span
      className={cn(
        "border-input bg-background inline-flex h-8 items-center rounded-full border pr-1 pl-3 shadow-xs",
        "focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]",
        disabled && "opacity-60",
      )}
    >
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        disabled={disabled}
        value={text}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onBlur={() => {
          setFocused(false);
          setText(intText(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(/[,\s]/g, ""));
          if (Number.isInteger(n) && n > 0) onChange(n);
        }}
        className="h-7 w-[5.5rem] border-0 bg-transparent p-0 text-right text-sm tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      {suffix && <span className="text-muted-foreground ml-1 text-xs">{suffix}</span>}
      {onRemove && !disabled ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label.toLowerCase()}`}
          className="text-muted-foreground hover:bg-muted hover:text-foreground ml-1 flex size-6 items-center justify-center rounded-full"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : (
        <span className="w-2" />
      )}
    </span>
  );
}
