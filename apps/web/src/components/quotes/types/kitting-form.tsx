import {
  type CalcColumn,
  KITTING_BASES,
  KITTING_DEFAULT_RATES,
  type KittingCost,
  type KittingInputs,
  type KittingLine,
  type KittingRates as KittingRateTable,
  kittingRates,
  mergeRates,
  newKittingLine,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger, formatMoney } from "@/lib/format";
import {
  FieldGrid,
  LineItem,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { fedHint, MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { GpField } from "./pricing.tsx";
import { StartingRate } from "./starting-rate.tsx";

/**
 * Kitted quote form (rl-erp laminate.js 'kitting', round 19): labour lines priced by kits per
 * hour, minutes per kit or fixed hours. What else goes in the price is under Extras. The editor host
 * draws the quantities and prices, with `KittingPricing` under them.
 */

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const replace = <T,>(list: ReadonlyArray<T>, i: number, patch: Partial<T>): ReadonlyArray<T> =>
  list.map((x, j) => (j === i ? { ...x, ...patch } : x));
const move = <T,>(list: ReadonlyArray<T>, i: number, to: number): ReadonlyArray<T> => {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [x] = out.splice(i, 1);
  if (x !== undefined) out.splice(to, 0, x);
  return out;
};
const topColumn = (columns: ReadonlyArray<CalcColumn>): CalcColumn | null =>
  columns.reduce<CalcColumn | null>((a, c) => (a === null || c.qty > a.qty ? c : a), null);

export function KittingForm({
  inputs,
  onChange,
  ctx,
  result,
  readOnly,
}: QuoteFormProps<KittingInputs>) {
  const R = kittingRates(ctx);
  const top = topColumn(result.columns);
  const set = (patch: Partial<KittingInputs>) => onChange({ ...inputs, ...patch });
  const setLines = (lines: ReadonlyArray<KittingLine>) => set({ lines });
  const setCosts = (costs: ReadonlyArray<KittingCost>) => set({ costs });
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection title="Kit">
        <TextInput
          label="What goes in the kit"
          value={inputs.desc}
          placeholder="e.g. tray + 2 inserts + customer's product"
          onChange={(desc) => set({ desc })}
        />
        <NumberInput
          label="Board in one kit"
          suffix="sq ft"
          className="w-48"
          allowBlank
          min={0}
          value={inputs.boardSqft ?? null}
          onChange={(v) => onChange(withOptional(inputs, "boardSqft", v && v > 0 ? v : undefined))}
          hint="Only for price breaks by sq ft"
        />
      </QuoteSection>

      <QuoteSection
        title="Labour"
        hint="Each task: people × $/hr, by kits per hour, minutes per kit or fixed hours"
      >
        {inputs.lines.length === 0 && <QuoteHint>No labour lines yet.</QuoteHint>}
        {inputs.lines.map((l, i) => {
          const perKit = top?.values[`l_${l.id}`];
          return (
            <LineItem
              key={l.id}
              title={l.task || `Labour ${i + 1}`}
              hint={
                top && typeof perKit === "number"
                  ? `${unitPriceText(perKit)} a kit at ${formatInteger(top.qty)} · ${formatMoney(perKit * top.qty)}`
                  : undefined
              }
              onUp={i > 0 ? () => setLines(move(inputs.lines, i, i - 1)) : undefined}
              onDown={
                i < inputs.lines.length - 1
                  ? () => setLines(move(inputs.lines, i, i + 1))
                  : undefined
              }
              onRemove={() => setLines(inputs.lines.filter((x) => x.id !== l.id))}
            >
              <FieldGrid cols={4}>
                <TextInput
                  label="Task"
                  value={l.task}
                  onChange={(task) => setLines(replace(inputs.lines, i, { task }))}
                  className="col-span-2 sm:col-span-1"
                />
                <NumberInput
                  label="People"
                  min={0}
                  value={l.people}
                  onChange={(people) => setLines(replace(inputs.lines, i, { people: people ?? 0 }))}
                />
                <NumberInput
                  label="Rate each"
                  prefix="$"
                  suffix="/hr"
                  min={0}
                  value={l.rate}
                  onChange={(rate) => setLines(replace(inputs.lines, i, { rate: rate ?? 0 }))}
                />
                <NumberInput
                  label="Set-up"
                  suffix="min"
                  min={0}
                  value={l.setupMin}
                  onChange={(setupMin) =>
                    setLines(replace(inputs.lines, i, { setupMin: setupMin ?? 0 }))
                  }
                  hint="The whole crew"
                />
              </FieldGrid>
              <div className="flex flex-wrap items-end gap-3">
                <Segmented
                  label="Speed by"
                  value={l.basis}
                  options={KITTING_BASES}
                  onChange={(basis) => setLines(replace(inputs.lines, i, { basis }))}
                />
                {l.basis === "perHr" && (
                  <NumberInput
                    label="Kits per hour (crew)"
                    min={0}
                    value={l.speed}
                    onChange={(speed) => setLines(replace(inputs.lines, i, { speed: speed ?? 0 }))}
                    className="w-40"
                  />
                )}
                {l.basis === "minPer" && (
                  <NumberInput
                    label="Minutes per kit"
                    suffix="min"
                    min={0}
                    value={l.minPer}
                    onChange={(minPer) =>
                      setLines(replace(inputs.lines, i, { minPer: minPer ?? 0 }))
                    }
                    hint="Labour minutes; people only shorten the time"
                    className="w-48"
                  />
                )}
                {l.basis === "hours" && (
                  <NumberInput
                    label="Hours"
                    suffix="h"
                    min={0}
                    value={l.hours}
                    onChange={(hours) => setLines(replace(inputs.lines, i, { hours: hours ?? 0 }))}
                    hint="Per person, whatever the quantity"
                    className="w-48"
                  />
                )}
              </div>
            </LineItem>
          );
        })}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setLines([...inputs.lines, newKittingLine(R, inputs.lines)])}
          >
            + Add labour
          </Button>
        </div>
      </QuoteSection>

      {inputs.costs.length > 0 && (
        <QuoteSection
          title="Other costs"
          hint="costs saved in this quote's own list; add new ones under Extras"
        >
          {inputs.costs.map((c, i) => {
            const perKit = top?.values[`x_${c.id}`];
            return (
              <LineItem
                key={c.id}
                title={c.desc || `Cost ${i + 1}`}
                hint={
                  top && typeof perKit === "number" ? `${unitPriceText(perKit)} a kit` : undefined
                }
                onRemove={() => setCosts(inputs.costs.filter((x) => x.id !== c.id))}
              >
                <FieldGrid cols={3}>
                  <TextInput
                    label="Description"
                    value={c.desc}
                    onChange={(desc) => setCosts(replace(inputs.costs, i, { desc }))}
                    className="col-span-2 sm:col-span-1"
                  />
                  <NumberInput
                    label="Amount"
                    prefix="$"
                    min={0}
                    value={c.amount}
                    onChange={(amount) =>
                      setCosts(replace(inputs.costs, i, { amount: amount ?? 0 }))
                    }
                  />
                  <SelectInput
                    label="Per"
                    value={c.per}
                    options={[
                      { value: "kit", label: "per kit" },
                      { value: "job", label: "per job" },
                    ]}
                    onChange={(per) => setCosts(replace(inputs.costs, i, { per }))}
                  />
                </FieldGrid>
              </LineItem>
            );
          })}
        </QuoteSection>
      )}
    </QuoteForm>
  );
}

/** The margin every break takes unless it has its own. */
export function KittingPricing({ inputs, onChange, result }: QuoteFormProps<KittingInputs>) {
  const top = topColumn(result.columns);
  return (
    <GpField
      label="Margin, all breaks"
      value={inputs.marginPct}
      onChange={(marginPct) => onChange({ ...inputs, marginPct, gpByCol: {} })}
      note={
        top
          ? `Labour ${n(top.labourHrs).toFixed(1)} person-h at ${formatInteger(top.qty)}`
          : undefined
      }
    />
  );
}

export function KittingRates({ value, onChange }: RatesEditorProps) {
  const R: KittingRateTable = useMemo(() => mergeRates(KITTING_DEFAULT_RATES, value), [value]);
  const { shown, machineOf } = useMachineFedRates("kitting", R);
  const bench = machineOf(R.machineCode);
  const set = (patch: Partial<KittingRateTable>) => onChange({ ...R, ...patch });
  return (
    <QuoteSection title="Kitted" hint="New quotes copy these; each quote can change them">
      <FieldGrid cols={4}>
        <NumberInput
          label="Labour rate each"
          prefix="$"
          suffix="/hr"
          min={0}
          value={shown.ratePerPerson}
          disabled={bench !== null}
          onChange={(v) => set({ ratePerPerson: v ?? 0 })}
          hint={
            fedHint(bench) ??
            (R.ratePerPerson === KITTING_DEFAULT_RATES.ratePerPerson ? (
              <StartingRate>New labour lines start here</StartingRate>
            ) : (
              "New labour lines start here"
            ))
          }
        />
        <NumberInput
          label="Margin"
          suffix="%"
          value={R.marginPct}
          onChange={(v) => set({ marginPct: v ?? 0 })}
          hint={R.marginPct === KITTING_DEFAULT_RATES.marginPct ? <StartingRate /> : undefined}
        />
        <QField label="Default quantities">
          <QuantityListInput
            value={R.columns}
            onChange={(columns) => set({ columns })}
            aria-label="Default quantities"
          />
        </QField>
        <MachineCodeField
          value={R.machineCode}
          hint="Where a won kit's labour steps land"
          onChange={(machineCode) => set({ machineCode })}
        />
      </FieldGrid>
    </QuoteSection>
  );
}
