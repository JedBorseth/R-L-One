// The sheeter engine's own exports are not re-exported from "@rl-one/domain/quoting" yet.
import {
  defaultSheeterRates,
  mergeRates,
  type SheeterChip,
  type SheeterInputs,
  type SheeterRates as SheeterRateTable,
  type SheeterRolls,
  sheeterPerSheet,
  sheeterRates,
  sheeterRollCalc,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger, formatMoney } from "@/lib/format";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  NumberInput,
  QuoteHint,
  QuoteSection,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";

/**
 * Sheeter & laminating (rl-erp legacy/js/templates/sheeter.js): sheets cut from roll stock
 * priced per ton, two sheets laminated into one piece, and the roll-length calculators.
 */

const money4 = (v: number) => (Math.abs(v) < 10 ? `$${v.toFixed(4)}` : formatMoney(v));
const MARKUPS = Array.from({ length: 31 }, (_, i) => i * 5);

function Live({ children }: { readonly children: ReactNode }) {
  return (
    <div className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs leading-relaxed [&_b]:text-foreground [&_b]:font-semibold [&_b]:tabular-nums">
      {children}
    </div>
  );
}

export function SheeterForm({ inputs: I, onChange, ctx, readOnly }: QuoteFormProps<SheeterInputs>) {
  const set = (patch: Partial<SheeterInputs>) => onChange({ ...I, ...patch });
  const R = useMemo(() => sheeterRates(ctx), [ctx]);
  const p = sheeterPerSheet(I, R);
  const rc = sheeterRollCalc(I.rolls);
  const setRoll = (k: keyof SheeterRolls) => (v: number | null) =>
    set({ rolls: { ...I.rolls, [k]: v ?? 0 } });
  const rollField = (label: string, k: keyof SheeterRolls, suffix: string) => (
    <NumberInput label={label} value={I.rolls[k]} suffix={suffix} min={0} onChange={setRoll(k)} />
  );
  const pickChip = (c: SheeterChip) =>
    set({
      material: c.label,
      costPerTon: Number(c.ton) || 0,
      weightPerMSF: Number(c.weight) || 0,
      ...(c.convert === undefined || c.convert === null ? {} : { convert: Number(c.convert) || 0 }),
    });
  const markups = MARKUPS.includes(I.markupPct)
    ? MARKUPS
    : [...MARKUPS, I.markupPct].sort((a, b) => a - b);

  return (
    <fieldset
      disabled={readOnly}
      className="m-0 grid min-w-0 items-start gap-4 border-0 p-0 xl:grid-cols-2"
    >
      <QuoteSection title="Roll stock" hint="priced per ton">
        <div className="flex flex-wrap gap-2">
          {R.chips.map((c) => (
            <Button
              key={c.label}
              type="button"
              size="sm"
              variant={I.material === c.label ? "secondary" : "ghost"}
              aria-pressed={I.material === c.label}
              onClick={() => pickChip(c)}
            >
              {c.label}
            </Button>
          ))}
        </div>
        <FieldGrid cols={3}>
          <TextInput
            label="Material"
            value={I.material}
            onChange={(material) => set({ material })}
            className="col-span-2 sm:col-span-3"
          />
          <NumberInput
            label="Cost per ton"
            value={I.costPerTon}
            prefix="$"
            min={0}
            onChange={(v) => set({ costPerTon: v ?? 0 })}
          />
          <NumberInput
            label="Weight per MSF"
            value={I.weightPerMSF}
            suffix="lb"
            min={0}
            onChange={(v) => set({ weightPerMSF: v ?? 0 })}
          />
        </FieldGrid>
        <QuoteHint>
          The reference prices fill cost and weight; edit them in Quoting rates.
        </QuoteHint>
      </QuoteSection>

      <QuoteSection title="Sheet">
        <FieldGrid cols={3}>
          <InchInput label="Width" value={I.sheetW} onChange={(sheetW) => set({ sheetW })} />
          <InchInput label="Length" value={I.sheetL} onChange={(sheetL) => set({ sheetL })} />
          <NumberInput
            label="Convert + overhead"
            value={I.convert}
            prefix="$"
            suffix="/sh"
            min={0}
            onChange={(v) => set({ convert: v ?? 0 })}
          />
        </FieldGrid>
        <ChipRow>
          <CheckChip
            checked={I.addTransport}
            onChange={(addTransport) => set({ addTransport })}
            title="Adds the transport cost to the price"
          >
            Add transportation
          </CheckChip>
        </ChipRow>
        {I.addTransport && (
          <FieldGrid cols={3}>
            <NumberInput
              label="Transportation"
              value={I.transport}
              prefix="$"
              suffix="/sh"
              min={0}
              onChange={(v) => set({ transport: v ?? 0 })}
            />
          </FieldGrid>
        )}
        <Live>
          <b>{p.sqft.toFixed(3)}</b> sq ft · <b>{p.sheetsPerMSF.toFixed(2)}</b> sheets/MSF ·{" "}
          <b>{p.sheetsPerTon.toFixed(1)}</b> sheets/ton
          <br />
          Total cost per sheet <b>{money4(p.total)}</b>
        </Live>
      </QuoteSection>

      <QuoteSection title="Laminating">
        <ChipRow>
          <CheckChip checked={I.laminate} onChange={(laminate) => set({ laminate })}>
            Laminate 2 sheets · priced per laminated piece
          </CheckChip>
        </ChipRow>
        {I.laminate && (
          <>
            <FieldGrid cols={3}>
              <NumberInput
                label="Glue per sheet"
                value={I.lamGlue}
                prefix="$"
                min={0}
                onChange={(v) => set({ lamGlue: v ?? 0 })}
              />
              <NumberInput
                label="Pieces per hour"
                value={I.lamPcsHr}
                min={0}
                onChange={(v) => set({ lamPcsHr: v ?? 0 })}
              />
              <NumberInput
                label="Hourly (2 people)"
                value={I.lamHourly}
                prefix="$"
                suffix="/hr"
                min={0}
                onChange={(v) => set({ lamHourly: v ?? 0 })}
              />
            </FieldGrid>
            <Live>
              Laminate <b>{money4(p.laminate)}</b> + 2 sheets <b>{money4(p.twoSheets)}</b> ={" "}
              <b>{money4(p.lamTotal)}</b> per piece
            </Live>
          </>
        )}
      </QuoteSection>

      <QuoteSection title="Pricing">
        <FieldGrid cols={2}>
          <SelectInput
            label="Markup"
            value={String(I.markupPct)}
            options={markups.map((v) => ({ value: String(v), label: `${v}%` }))}
            onChange={(v) => set({ markupPct: Number(v) })}
          />
        </FieldGrid>
        <QuoteHint>Selling = total cost × (1 + markup).</QuoteHint>
      </QuoteSection>

      <QuoteSection
        title="Roll calculators"
        hint="approximate — productivity losses not included"
        className="lg:col-span-2"
      >
        <details>
          <summary className="cursor-pointer text-sm font-medium">Length from diameter</summary>
          <div className="mt-3 space-y-3">
            <FieldGrid cols={3}>
              {rollField("Roll OD", "do", "in")}
              {rollField("Core OD", "di", "in")}
              {rollField("Thickness", "pt", "pt")}
            </FieldGrid>
            <Live>
              Length <b>{formatInteger(rc.ftByDia)}</b> ft
            </Live>
            <FieldGrid cols={3}>
              {rollField("Roll OD", "doCm", "cm")}
              {rollField("Core OD", "diCm", "cm")}
              {rollField("Thickness", "micron", "µm")}
            </FieldGrid>
            <Live>
              Length <b>{formatInteger(rc.mByDia)}</b> m
            </Live>
          </div>
        </details>
        <details>
          <summary className="cursor-pointer text-sm font-medium">Length from weight</summary>
          <div className="mt-3 space-y-3">
            <FieldGrid cols={4}>
              {rollField("Gross weight", "grossKg", "kg")}
              {rollField("Core weight", "coreKg", "kg")}
              {rollField("Roll width", "widthCm", "cm")}
              {rollField("Basis weight", "gsm", "g/m²")}
            </FieldGrid>
            <Live>
              Length <b>{formatInteger(rc.mByWeight)}</b> m
            </Live>
            <FieldGrid cols={4}>
              {rollField("Gross weight", "grossLb", "lb")}
              {rollField("Core weight", "coreLb", "lb")}
              {rollField("Roll width", "widthIn", "in")}
              {rollField("Basis weight", "gsm2", "g/m²")}
            </FieldGrid>
            <Live>
              Length <b>{formatInteger(rc.ftByWeight)}</b> ft
            </Live>
          </div>
        </details>
        <details>
          <summary className="cursor-pointer text-sm font-medium">Conversions</summary>
          <div className="mt-3 space-y-3">
            <FieldGrid cols={3}>
              {rollField("Points", "ptConv", "pt")}
              {rollField("Density", "density", "")}
              {rollField("× points", "densPt", "pt")}
            </FieldGrid>
            <Live>
              <b>{I.rolls.ptConv}</b> pt ≈ <b>{rc.gsm.toFixed(1)}</b> g/m² · density × pt ={" "}
              <b>{rc.lbMSF.toFixed(1)}</b> lb / 1,000 sq ft
            </Live>
          </div>
        </details>
      </QuoteSection>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------
// Rates

const PLACEHOLDER = "placeholder — enter your rate";
const ph = (v: unknown, d: unknown) => (v === d ? PLACEHOLDER : undefined);

export function SheeterRates({ value, onChange }: RatesEditorProps) {
  const D = useMemo(() => defaultSheeterRates(), []);
  const R = useMemo(() => mergeRates(D, value) as SheeterRateTable, [D, value]);
  const set = (patch: Partial<SheeterRateTable>) => onChange({ ...R, ...patch });
  const num = (
    label: string,
    k:
      | "wastePct"
      | "convert"
      | "transport"
      | "markupPct"
      | "lamGlue"
      | "lamPcsHr"
      | "lamHourly"
      | "sheeterSetupHrs"
      | "sheeterRunPerHr",
    opts: { prefix?: string; suffix?: string } = {},
  ) => (
    <NumberInput
      label={label}
      hint={ph(R[k], D[k])}
      value={R[k]}
      prefix={opts.prefix}
      suffix={opts.suffix}
      min={0}
      onChange={(v) => set({ [k]: v ?? 0 })}
    />
  );
  const setChip = (i: number, patch: Partial<SheeterChip>) =>
    set({ chips: R.chips.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <div className="space-y-4">
      <QuoteHint>
        Numbers marked <em>{PLACEHOLDER}</em> are made-up starting values.
      </QuoteHint>
      <QuoteSection title="Sheeter rates">
        <FieldGrid cols={3}>
          {num("Board waste", "wastePct", { suffix: "%" })}
          {num("Convert + overhead", "convert", { prefix: "$", suffix: "/sh" })}
          {num("Transportation", "transport", { prefix: "$", suffix: "/sh" })}
          {num("Default markup", "markupPct", { suffix: "%" })}
          {num("Laminating glue", "lamGlue", { prefix: "$", suffix: "/sh" })}
          {num("Laminating pieces/hr", "lamPcsHr")}
          {num("Laminating hourly", "lamHourly", { prefix: "$", suffix: "/hr" })}
          {num("Sheeter set-up", "sheeterSetupHrs", { suffix: "hr" })}
          {num("Sheeter speed", "sheeterRunPerHr", { suffix: "/hr" })}
          <TextInput
            label="Sheeter machine"
            hint="RL One machine"
            value={R.sheeterMachineCode ?? ""}
            onChange={(v) => set({ sheeterMachineCode: v.trim() || null })}
          />
          <TextInput
            label="Laminator machine"
            hint="RL One machine"
            value={R.laminatorMachineCode ?? ""}
            onChange={(v) => set({ laminatorMachineCode: v.trim() || null })}
          />
        </FieldGrid>
      </QuoteSection>
      <QuoteSection
        title="Reference prices"
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => set({ chips: [...R.chips, { label: "New", weight: 0, ton: 0 }] })}
          >
            Add a reference price
          </Button>
        }
      >
        <div className="space-y-2">
          {R.chips.map((c, i) => (
            <FieldGrid key={i} cols={3}>
              <TextInput
                label={i === 0 ? "Name" : undefined}
                aria-label="Name"
                value={c.label}
                onChange={(label) => setChip(i, { label })}
              />
              <NumberInput
                label={i === 0 ? "lb / MSF" : undefined}
                aria-label={`${c.label} lb per MSF`}
                value={c.weight}
                min={0}
                onChange={(v) => setChip(i, { weight: v ?? 0 })}
              />
              <NumberInput
                label={i === 0 ? "$ / ton" : undefined}
                aria-label={`${c.label} $ per ton`}
                hint={ph(c.ton, D.chips.find((x) => x.label === c.label)?.ton)}
                value={c.ton}
                prefix="$"
                min={0}
                onChange={(v) => setChip(i, { ton: v ?? 0 })}
              />
            </FieldGrid>
          ))}
        </div>
      </QuoteSection>
    </div>
  );
}
