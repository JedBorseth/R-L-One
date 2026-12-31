import { useAtomValue } from "@effect/atom-react";
import { isItemNo } from "@rl-one/domain/literals";
import {
  type CalcColumn,
  isPickedPart,
  KITTING_BASES,
  KITTING_DEFAULT_RATES,
  type KittingCost,
  type KittingInputs,
  type KittingLine,
  type KittingPart,
  type KittingRates as KittingRateTable,
  kittingPartCost,
  kittingRates,
  mergeRates,
  newKittingLine,
  newKittingPart,
  unitPriceText,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useMemo } from "react";
import { ItemNumberField } from "@/components/kits/item-number-field";
import { PartPicker } from "@/components/stock/part-picker";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoney } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { kitPartCostsQuery } from "@/rpc/quote-workflow";
import { partsOfKindAtom } from "@/rpc/stock";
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
  customerCode = null,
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
        title="Items and parts in one kit"
        hint="Each adds what it costs to the kit, before the margin"
      >
        <KitParts
          parts={inputs.parts ?? []}
          customerCode={customerCode}
          top={top}
          readOnly={readOnly}
          onChange={(parts) => set({ parts })}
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

const sameCosts = (a: KittingPart["costs"], b: KittingPart["costs"]) =>
  a.length === b.length && a.every((x, i) => x.qty === b[i]?.qty && x.cost === b[i]?.cost);

/**
 * The items and bought-in parts in one kit. Picking one reads what it costs; a cost typed over it
 * stays. The convert dialog starts from these.
 */
function KitParts({
  parts,
  customerCode,
  top,
  readOnly,
  onChange,
}: {
  readonly parts: ReadonlyArray<KittingPart>;
  readonly customerCode: string | null;
  readonly top: CalcColumn | null;
  readonly readOnly: boolean;
  readonly onChange: (parts: ReadonlyArray<KittingPart>) => void;
}) {
  const { canCall } = useAccess();
  const stocked = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("pageParts"), () => partsOfKindAtom("other"))),
    () => null,
  );
  const itemNos = parts.flatMap((p) => {
    const no = p.itemNo.trim().toUpperCase();
    return p.kind === "item" && isItemNo(no) ? [no] : [];
  });
  const partIds = parts.flatMap((p) => (p.kind === "part" && p.partId > 0 ? [p.partId] : []));
  const looked = useAtomValue(
    queryIf(itemNos.length + partIds.length > 0, () => kitPartCostsQuery(itemNos, partIds)),
  );
  const found = AsyncResult.isSuccess(looked) ? (looked.value ?? []) : [];
  const foundFor = (p: KittingPart) =>
    found.find((f) =>
      p.kind === "item" ? f.itemNo === p.itemNo.trim().toUpperCase() : f.partId === p.partId,
    );
  // One just picked has no name and no costs yet: they come with the answer.
  const filled = parts.map((p) => {
    const f = foundFor(p);
    return f !== undefined && p.name === "" && p.costs.length === 0
      ? { ...p, name: f.name, costs: f.costs }
      : p;
  });
  const waiting = !readOnly && filled.some((p, i) => p !== parts[i] && p.name !== "");
  useEffect(() => {
    if (waiting) onChange(filled);
  });
  const update = (id: string, patch: Partial<KittingPart>) =>
    onChange(parts.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  return (
    <>
      {parts.length === 0 && (
        <QuoteHint>
          Nothing yet: the price is the labour alone. Add each item and bought-in part that goes in.
        </QuoteHint>
      )}
      {parts.map((p, i) => {
        const n = i + 1;
        const each = top === null ? null : kittingPartCost(p, top.qty);
        const today = foundFor(p)?.costs;
        const moved =
          p.cost === null && today !== undefined && today.length > 0 && !sameCosts(p.costs, today);
        return (
          <LineItem
            key={p.id}
            title={p.kind === "item" ? `Item ${n}` : `Bought-in part ${n}`}
            hint={
              top !== null && each !== null && isPickedPart(p)
                ? `${unitPriceText(each * p.per)} a kit at ${formatInteger(top.qty)}`
                : undefined
            }
            onRemove={() => onChange(parts.filter((x) => x.id !== p.id))}
          >
            {p.kind === "item" ? (
              <ItemNumberField
                label={`Kit item ${n}`}
                value={p.itemNo}
                customerCode={customerCode}
                onChange={(itemNo) => update(p.id, { itemNo, name: "", costs: [] })}
              />
            ) : (
              <PartPicker
                id={`kit-part-${p.id}`}
                parts={stocked ?? []}
                value={p.partId}
                onChange={(partId) => update(p.id, { partId, name: "", costs: [] })}
                placeholder="Choose the bought-in part…"
              />
            )}
            <FieldGrid cols={3}>
              <NumberInput
                label="How many in a kit"
                min={0}
                value={p.per}
                onChange={(per) => update(p.id, { per: per ?? 0 })}
              />
              <NumberInput
                label="Cost each"
                prefix="$"
                min={0}
                allowBlank
                value={p.cost}
                placeholder={each === null ? "not known" : unitPriceText(each).replace("$", "")}
                onChange={(cost) => update(p.id, { cost })}
              />
            </FieldGrid>
            {isPickedPart(p) && each === null && (
              <p className="text-warning-ink text-xs">
                RL One has no cost for it: type what one costs, or 0 when the customer supplies it.
              </p>
            )}
            {moved && !readOnly && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="justify-self-start"
                onClick={() => update(p.id, { costs: today })}
              >
                Its cost has changed: use today's
              </Button>
            )}
          </LineItem>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {(["item", "part"] as const).map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange([...parts, newKittingPart(kind, parts)])}
          >
            {kind === "item" ? "+ Add item" : "+ Add bought-in part"}
          </Button>
        ))}
      </div>
    </>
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
