// The sheeter engine's own exports are not re-exported from "@rl-one/domain/quoting" yet.
import {
  defaultSheeterRates,
  mergeRates,
  ROLL_PRICED_BY,
  type RollStock,
  type SheeterChip,
  type SheeterInputs,
  type SheeterRates as SheeterRateTable,
  type SheeterRolls,
  sheeterPerSheet,
  sheeterRates,
  sheeterRollCalc,
  sheeterWithStock,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { RollPriceLinks } from "../price-book-link.tsx";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { MachineCodeField } from "./machine-code-field.tsx";
import { PricingField } from "./pricing.tsx";
import { CURRENCIES } from "./roll-form.tsx";

/**
 * Sheeter & laminating (rl-erp legacy/js/templates/sheeter.js): sheets cut from roll stock
 * priced per ton, two sheets laminated into one piece, and the roll-length calculators.
 */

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
  const pickChip = (c: SheeterChip) => onChange(sheeterWithStock(I, c, R));

  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Roll stock"
        hint="priced per ton"
        help={<p>The reference prices fill cost and weight; edit them in Quoting rates.</p>}
      >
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
        <RollPriceLinks rates="Prices on Quoting rates" />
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
          Total cost per sheet <b>{unitPriceText(p.total)}</b>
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
              Laminate <b>{unitPriceText(p.laminate)}</b> + 2 sheets{" "}
              <b>{unitPriceText(p.twoSheets)}</b> = <b>{unitPriceText(p.lamTotal)}</b> per piece
            </Live>
          </>
        )}
      </QuoteSection>

      <JobPrintSection inputs={I} onChange={onChange} />

      <QuoteSection title="Roll calculators" hint="approximate — productivity losses not included">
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
    </QuoteForm>
  );
}

// ---------------------------------------------------------------------------------------
// Rates

/** The markup every break takes unless it has a margin of its own. */
export function SheeterPricing({ inputs, onChange }: QuoteFormProps<SheeterInputs>) {
  return (
    <PricingField
      label="Markup, all breaks"
      max={1000}
      value={inputs.markupPct}
      onChange={(v) => v !== null && onChange({ ...inputs, markupPct: v, gpByCol: {} })}
      note="Selling = total cost × (1 + markup)."
    />
  );
}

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
  const setRollStock = (i: number, patch: Partial<RollStock>) =>
    set({ rolls: R.rolls.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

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
          <MachineCodeField
            label="Sheeter: RL One machine"
            value={R.sheeterMachineCode}
            onChange={(sheeterMachineCode) => set({ sheeterMachineCode })}
          />
          <MachineCodeField
            label="Laminator: RL One machine"
            value={R.laminatorMachineCode}
            onChange={(laminatorMachineCode) => set({ laminatorMachineCode })}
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
      <QuoteSection
        title="Rolls sold by the roll"
        help={
          <p>
            What a Rolls quote offers, with the reference prices above. Leave the width or length at
            0 when the supplier's price is for any.
          </p>
        }
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              set({
                rolls: [
                  ...R.rolls,
                  {
                    label: "New roll",
                    pricedBy: "roll",
                    cost: 0,
                    currency: "CAD",
                    rollW: 0,
                    lengthFt: 0,
                    weight: 0,
                  },
                ],
              })
            }
          >
            Add a roll
          </Button>
        }
      >
        <FieldGrid cols={3}>
          <NumberInput
            label="Default margin, rolls"
            hint={ph(R.rollMarginPct, D.rollMarginPct)}
            value={R.rollMarginPct}
            suffix="%"
            min={0}
            onChange={(v) => set({ rollMarginPct: Math.min(95, v ?? 0) })}
          />
          <QField label="Roll quantities a new quote starts with">
            <QuantityListInput
              aria-label="Roll quantities a new quote starts with"
              value={R.rollColumns}
              onChange={(rollColumns) => set({ rollColumns })}
            />
          </QField>
        </FieldGrid>
        {R.rolls.map((r, i) => (
          <div key={i} className="space-y-2 rounded-lg border p-3">
            <FieldGrid cols={4}>
              <TextInput
                label="Roll"
                value={r.label}
                onChange={(label) => setRollStock(i, { label })}
                className="col-span-2"
              />
              <NumberInput
                label="Width"
                value={r.rollW}
                suffix="in"
                min={0}
                onChange={(v) => setRollStock(i, { rollW: v ?? 0 })}
              />
              <NumberInput
                label="Length"
                value={r.lengthFt}
                suffix="ft"
                min={0}
                onChange={(v) => setRollStock(i, { lengthFt: v ?? 0 })}
              />
              <SelectInput
                label="Priced by"
                value={r.pricedBy}
                options={ROLL_PRICED_BY}
                onChange={(pricedBy) => setRollStock(i, { pricedBy })}
              />
              <SelectInput
                label="Currency"
                value={r.currency}
                options={CURRENCIES}
                onChange={(currency) => setRollStock(i, { currency })}
              />
              <NumberInput
                label="Price"
                value={r.cost}
                prefix="$"
                min={0}
                onChange={(v) => setRollStock(i, { cost: v ?? 0 })}
              />
              <NumberInput
                label="lb / MSF"
                value={r.weight}
                min={0}
                onChange={(v) => setRollStock(i, { weight: v ?? 0 })}
              />
            </FieldGrid>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => set({ rolls: R.rolls.filter((_, j) => j !== i) })}
            >
              Remove {r.label || "this roll"}
            </Button>
          </div>
        ))}
      </QuoteSection>
    </div>
  );
}
