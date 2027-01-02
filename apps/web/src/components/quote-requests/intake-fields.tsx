import { INTAKE_REPEAT_LABELS, type QuoteIntake } from "@rl-one/domain";
import { useId } from "react";
import { Choice } from "@/components/choice";
import { FieldBox, InputField } from "@/components/field-box";
import { readTyped } from "@/lib/typed-number";

/** The intake as typed: a text box each. */
export type IntakeDraft = { readonly [K in keyof Required<QuoteIntake>]: string };

const SIZES: ReadonlyArray<string> = ["length", "width", "depth"];
const QUANTITIES: ReadonlyArray<string> = ["firstQuantity", "futureQuantity"];
/** How a box's number is read; undefined for one that holds words. */
const readsAs = (key: string) =>
  SIZES.includes(key) ? "size" : QUANTITIES.includes(key) ? "whole" : undefined;

export const intakeDraftOf = (intake: QuoteIntake): IntakeDraft => {
  const text = (key: keyof QuoteIntake) => String(intake[key] ?? "");
  return {
    length: text("length"),
    width: text("width"),
    depth: text("depth"),
    board: text("board"),
    firstQuantity: text("firstQuantity"),
    futureQuantity: text("futureQuantity"),
    print: text("print"),
    use: text("use"),
    weight: text("weight"),
    deliveryLimits: text("deliveryLimits"),
    budget: text("budget"),
    currentPrice: text("currentPrice"),
    repeat: text("repeat"),
  };
};

/** The intake to save, or what is wrong with a box. Blank boxes are left out. */
export const intakeOf = (
  draft: IntakeDraft,
): { readonly intake: QuoteIntake } | { readonly error: string } => {
  const out: Record<string, string | number> = {};
  for (const [key, raw] of Object.entries(draft)) {
    const typed = raw.trim();
    if (typed === "") continue;
    const reads = readsAs(key);
    if (reads === undefined) {
      out[key] = typed;
      continue;
    }
    const isSize = reads === "size";
    const n = readTyped(typed, reads)?.value ?? 0;
    if (!(n > 0) || (isSize && n > 1000)) {
      return {
        error: isSize
          ? `The ${key} isn't a size. Type inches, like 12.5 or 12 1/2, or leave it blank.`
          : `The ${key === "firstQuantity" ? "first" : "later"} quantity isn't a whole number. Type one like 1,250, or leave it blank.`,
      };
    }
    out[key] = n;
  }
  return { intake: out as QuoteIntake };
};

const NOT_SAID = "not-said";

/** What to ask when somebody wants a price, all of it optional (domain `QuoteIntake`). */
export function IntakeFields({
  value,
  onChange,
}: {
  readonly value: IntakeDraft;
  readonly onChange: (patch: Partial<IntakeDraft>) => void;
}) {
  const id = useId();
  const box = (key: keyof IntakeDraft, label: string, maxLength: number, placeholder?: string) => (
    <InputField
      key={key}
      id={`${id}-${key}`}
      label={label}
      reads={readsAs(key)}
      autoComplete="off"
      value={value[key]}
      maxLength={maxLength}
      placeholder={placeholder}
      onValue={(value) => onChange({ [key]: value })}
    />
  );
  return (
    <fieldset className="grid gap-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">What to ask</legend>
      <p className="text-muted-foreground text-xs">
        All optional. A quote started from the request takes the size, quantities and print, and
        keeps the rest in its internal notes.
      </p>
      <div className="grid grid-cols-3 gap-3">
        {box("length", "Length (in)", 12)}
        {box("width", "Width (in)", 12)}
        {box("depth", "Depth (in)", 12)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {box("firstQuantity", "First quantity", 12)}
        {box("futureQuantity", "Later quantity", 12)}
        {box("board", "Board", 200, "e.g. 32 ECT C kraft")}
        {box("print", "Print", 200, "e.g. 1 colour, 2 sides")}
        {box("use", "What goes in it", 500)}
        {box("weight", "How heavy", 100)}
        {box("deliveryLimits", "Delivery limits", 500, "No dock, pallet height, hours…")}
        <FieldBox id={`${id}-repeat`} label="One time or repeat">
          <Choice
            value={value.repeat === "" ? NOT_SAID : value.repeat}
            onChange={(v) => onChange({ repeat: v === NOT_SAID ? "" : v })}
            options={[[NOT_SAID, "Not said"], ...Object.entries(INTAKE_REPEAT_LABELS)]}
            id={`${id}-repeat`}
            className="w-full"
          />
        </FieldBox>
        {box("budget", "Budget", 100)}
        {box("currentPrice", "What they pay now", 100)}
      </div>
    </fieldset>
  );
}
