import {
  defaultSheeterRates,
  mergeRates,
  type SheeterInputs,
  type SheeterRates as SheeterRateTable,
  type SheeterRolls,
  sheeterPerSheet,
  sheeterRates,
  sheeterRollCalc,
  sheeterWithStock,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  NumberInput,
  QuoteForm,
  QuoteSection,
  TextInput,
} from "../fields.tsx";
import { RollPriceLinks } from "../price-book-link.tsx";
import { fieldsOf, ratesOf, rowsOf, within } from "./fields-of.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { Fold, Live, RollStockButtons } from "./parts.tsx";
import { PricingField } from "./pricing.tsx";
import { startingHint } from "./starting-rate.tsx";

/**
 * Sheeter & laminating (rl-erp legacy/js/templates/sheeter.js): sheets cut from roll stock
 * priced per ton, two sheets laminated into one piece, and the roll-length calculators.
 */
export function SheeterForm({ inputs: I, onChange, ctx, readOnly }: QuoteFormProps<SheeterInputs>) {
  const f = fieldsOf(I, (patch) => onChange({ ...I, ...patch }));
  const R = useMemo(() => sheeterRates(ctx), [ctx]);
  const p = sheeterPerSheet(I, R);
  const rc = sheeterRollCalc(I.rolls);
  const rolls = within(f, "rolls");
  const rollFields = (
    ...fields: ReadonlyArray<readonly [label: string, key: keyof SheeterRolls, unit: string]>
  ) => (
    <FieldGrid cols={fields.length === 4 ? 4 : 3}>
      {fields.map(([label, key, unit]) => (
        <NumberInput key={key} label={label} suffix={unit} {...rolls.num(key)} />
      ))}
    </FieldGrid>
  );
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Roll stock"
        hint="priced per ton"
        help={<p>The reference prices fill cost and weight; edit them in Quoting rates.</p>}
      >
        <RollStockButtons
          chips={R.chips}
          picked={I.material}
          onPick={(c) => onChange(sheeterWithStock(I, c, R))}
        />
        <FieldGrid cols={3}>
          <TextInput label="Material" className="col-span-2 sm:col-span-3" {...f.of("material")} />
          <NumberInput label="Cost per ton" prefix="$" {...f.num("costPerTon")} />
          <NumberInput label="Weight per MSF" suffix="lb" {...f.num("weightPerMSF")} />
        </FieldGrid>
        <RollPriceLinks rates="Prices on Quoting rates" />
      </QuoteSection>

      <QuoteSection title="Sheet">
        <FieldGrid cols={3}>
          <InchInput label="Width" {...f.of("sheetW")} />
          <InchInput label="Length" {...f.of("sheetL")} />
          <NumberInput label="Convert + overhead" prefix="$" suffix="/sh" {...f.num("convert")} />
        </FieldGrid>
        <ChipRow>
          <CheckChip title="Adds the transport cost to the price" {...f.tick("addTransport")}>
            Add transportation
          </CheckChip>
        </ChipRow>
        {I.addTransport && (
          <FieldGrid cols={3}>
            <NumberInput label="Transportation" prefix="$" suffix="/sh" {...f.num("transport")} />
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
          <CheckChip {...f.tick("laminate")}>
            Laminate 2 sheets · priced per laminated piece
          </CheckChip>
        </ChipRow>
        {I.laminate && (
          <>
            <FieldGrid cols={3}>
              <NumberInput label="Glue per sheet" prefix="$" {...f.num("lamGlue")} />
              <NumberInput label="Pieces per hour" {...f.num("lamPcsHr")} />
              <NumberInput
                label="Hourly (2 people)"
                prefix="$"
                suffix="/hr"
                {...f.num("lamHourly")}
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
        <Fold title="Length from diameter">
          {rollFields(["Roll OD", "do", "in"], ["Core OD", "di", "in"], ["Thickness", "pt", "pt"])}
          <Live>
            Length <b>{formatInteger(rc.ftByDia)}</b> ft
          </Live>
          {rollFields(
            ["Roll OD", "doCm", "cm"],
            ["Core OD", "diCm", "cm"],
            ["Thickness", "micron", "µm"],
          )}
          <Live>
            Length <b>{formatInteger(rc.mByDia)}</b> m
          </Live>
        </Fold>
        <Fold title="Length from weight">
          {rollFields(
            ["Gross weight", "grossKg", "kg"],
            ["Core weight", "coreKg", "kg"],
            ["Roll width", "widthCm", "cm"],
            ["Basis weight", "gsm", "g/m²"],
          )}
          <Live>
            Length <b>{formatInteger(rc.mByWeight)}</b> m
          </Live>
          {rollFields(
            ["Gross weight", "grossLb", "lb"],
            ["Core weight", "coreLb", "lb"],
            ["Roll width", "widthIn", "in"],
            ["Basis weight", "gsm2", "g/m²"],
          )}
          <Live>
            Length <b>{formatInteger(rc.ftByWeight)}</b> ft
          </Live>
        </Fold>
        <Fold title="Conversions">
          {rollFields(
            ["Points", "ptConv", "pt"],
            ["Density", "density", ""],
            ["× points", "densPt", "pt"],
          )}
          <Live>
            <b>{I.rolls.ptConv}</b> pt ≈ <b>{rc.gsm.toFixed(1)}</b> g/m² · density × pt ={" "}
            <b>{rc.lbMSF.toFixed(1)}</b> lb / 1,000 sq ft
          </Live>
        </Fold>
      </QuoteSection>
    </QuoteForm>
  );
}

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

export function SheeterRates({ value, onChange }: RatesEditorProps) {
  const D = useMemo(() => defaultSheeterRates(), []);
  const R = useMemo(() => mergeRates(D, value) as SheeterRateTable, [D, value]);
  const { shown, machineOf } = useMachineFedRates("sheeter", R);
  const sheeter = machineOf(R.sheeterMachineCode);
  const laminator = machineOf(R.laminatorMachineCode);
  const f = ratesOf(shown, D, (patch) => onChange({ ...R, ...patch }));
  const chips = rowsOf(R.chips, (next) => f.set({ chips: next }));
  return (
    <div className="space-y-4">
      <QuoteSection title="Sheeter rates">
        <FieldGrid cols={3}>
          <NumberInput label="Board waste" suffix="%" {...f.rate("wastePct")} />
          <NumberInput label="Convert + overhead" prefix="$" suffix="/sh" {...f.rate("convert")} />
          <NumberInput label="Transportation" prefix="$" suffix="/sh" {...f.rate("transport")} />
          <NumberInput label="Default markup" suffix="%" {...f.rate("markupPct")} />
          <NumberInput label="Laminating glue" prefix="$" suffix="/sh" {...f.rate("lamGlue")} />
          <NumberInput
            label="Laminating pieces/hr"
            {...f.rate("lamPcsHr", { from: laminator, gives: "speed" })}
          />
          <NumberInput
            label="Laminating hourly"
            prefix="$"
            suffix="/hr"
            {...f.rate("lamHourly", { from: laminator })}
          />
          <NumberInput
            label="Sheeter set-up"
            suffix="hr"
            {...f.rate("sheeterSetupHrs", { from: sheeter, gives: "setup" })}
          />
          <NumberInput
            label="Sheeter speed"
            suffix="/hr"
            {...f.rate("sheeterRunPerHr", { from: sheeter, gives: "speed" })}
          />
          <MachineCodeField label="Sheeter: RL One machine" {...f.of("sheeterMachineCode")} />
          <MachineCodeField label="Laminator: RL One machine" {...f.of("laminatorMachineCode")} />
        </FieldGrid>
      </QuoteSection>
      <QuoteSection
        title="Reference prices"
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => chips.add({ label: "New", weight: 0, ton: 0 })}
          >
            Add a reference price
          </Button>
        }
      >
        <div className="space-y-2">
          {R.chips.map((c, i) => {
            const chip = chips.fields(i);
            const heading = (text: string) => (i === 0 ? text : undefined);
            return (
              <FieldGrid key={i} cols={3}>
                <TextInput label={heading("Name")} aria-label="Name" {...chip.of("label")} />
                <NumberInput
                  label={heading("lb / MSF")}
                  aria-label={`${c.label} lb per MSF`}
                  {...chip.num("weight")}
                />
                <NumberInput
                  label={heading("$ / ton")}
                  aria-label={`${c.label} $ per ton`}
                  hint={startingHint(c.ton, D.chips.find((x) => x.label === c.label)?.ton)}
                  prefix="$"
                  {...chip.num("ton")}
                />
              </FieldGrid>
            );
          })}
        </div>
      </QuoteSection>
    </div>
  );
}
