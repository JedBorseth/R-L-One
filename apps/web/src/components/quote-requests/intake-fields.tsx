import { INTAKE_REPEAT_LABELS, type QuoteIntake } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** The intake as typed: a text box each. */
export type IntakeDraft = { readonly [K in keyof Required<QuoteIntake>]: string };

const NUMBERS = ["length", "width", "depth", "firstQuantity", "futureQuantity"] as const;
const NUMBER_LABELS: Readonly<Record<(typeof NUMBERS)[number], string>> = {
  length: "Length",
  width: "Width",
  depth: "Depth",
  firstQuantity: "First quantity",
  futureQuantity: "Later quantity",
};

export const intakeDraftOf = (intake: QuoteIntake): IntakeDraft => {
  const text = (v: string | number | undefined) => (v === undefined ? "" : String(v));
  return {
    length: text(intake.length),
    width: text(intake.width),
    depth: text(intake.depth),
    board: text(intake.board),
    firstQuantity: text(intake.firstQuantity),
    futureQuantity: text(intake.futureQuantity),
    print: text(intake.print),
    use: text(intake.use),
    weight: text(intake.weight),
    deliveryLimits: text(intake.deliveryLimits),
    budget: text(intake.budget),
    currentPrice: text(intake.currentPrice),
    repeat: text(intake.repeat),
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
    if (!(NUMBERS as ReadonlyArray<string>).includes(key)) {
      out[key] = typed;
      continue;
    }
    const label = NUMBER_LABELS[key as (typeof NUMBERS)[number]];
    const isSize = key === "length" || key === "width" || key === "depth";
    const n = isSize ? parseInches(typed.replace(/^\./, "0.")) : Number(typed.replaceAll(",", ""));
    if (!(n > 0) || (isSize && n > 1000)) {
      return {
        error: isSize
          ? `${label}: type inches, like 5.125 or 5 1/8, or leave it blank.`
          : `${label}: type a number, like 1,000, or leave it blank.`,
      };
    }
    if (!isSize && !Number.isInteger(n)) return { error: `${label}: type a whole number.` };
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
    <Field key={key}>
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${key}`}
        // A size may be a fraction ("5 1/8"), which a number pad has no keys for.
        inputMode={key === "firstQuantity" || key === "futureQuantity" ? "numeric" : undefined}
        autoComplete="off"
        value={value[key]}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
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
        <Field>
          <FieldLabel htmlFor={`${id}-repeat`}>One time or repeat</FieldLabel>
          <Select
            value={value.repeat === "" ? NOT_SAID : value.repeat}
            onValueChange={(v) => onChange({ repeat: v === NOT_SAID ? "" : v })}
          >
            <SelectTrigger id={`${id}-repeat`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOT_SAID}>Not said</SelectItem>
              {Object.entries(INTAKE_REPEAT_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {box("budget", "Budget", 100)}
        {box("currentPrice", "What they pay now", 100)}
      </div>
    </fieldset>
  );
}
