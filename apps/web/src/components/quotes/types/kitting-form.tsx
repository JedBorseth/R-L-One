import { useAtomValue } from "@effect/atom-react";
import { isItemNo } from "@rl-one/domain/literals";
import {
  type CalcColumn,
  isPickedPart,
  KITTING_BASES,
  KITTING_DEFAULT_RATES,
  type KittingInputs,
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
import { useEffect, useMemo, useState } from "react";
import { ItemNumberField } from "@/components/kits/item-number-field";
import { PartPicker } from "@/components/stock/part-picker";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoney } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { customerQuotesQuery, kitPartCostsQuery } from "@/rpc/quote-workflow";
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
import { fieldsOf, numberOf, positive, ratesOf, rowsOf, topColumn } from "./fields-of.ts";
import { withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { GpField } from "./pricing.tsx";

const SPEEDS = {
  perHr: { field: "speed", label: "Kits per hour (crew)", className: "w-40" },
  minPer: {
    field: "minPer",
    label: "Minutes per kit",
    suffix: "min",
    hint: "Labour minutes; people only shorten the time",
    className: "w-48",
  },
  hours: {
    field: "hours",
    label: "Hours",
    suffix: "h",
    hint: "Per person, whatever the quantity",
    className: "w-48",
  },
} as const;

/**
 * Kitted quote form (rl-erp laminate.js 'kitting', round 19): labour lines priced by kits per
 * hour, minutes per kit or fixed hours. What else goes in the price is under Extras.
 */
export function KittingForm({
  inputs,
  onChange,
  ctx,
  result,
  readOnly,
  customerCode = null,
}: QuoteFormProps<KittingInputs>) {
  const top = topColumn(result.columns);
  const f = fieldsOf(inputs, (patch) => onChange({ ...inputs, ...patch }));
  const lines = rowsOf(inputs.lines, (next) => f.set({ lines: next }));
  const costs = rowsOf(inputs.costs, (next) => f.set({ costs: next }));
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection title="Kit">
        <TextInput
          label="What goes in the kit"
          placeholder="e.g. tray + 2 inserts + customer's product"
          {...f.of("desc")}
        />
        <NumberInput
          label="Board in one kit"
          suffix="sq ft"
          className="w-48"
          {...f.orBlank("boardSqft")}
          onChange={(v) => onChange(withOptional(inputs, "boardSqft", positive(v) ?? undefined))}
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
          columns={result.columns}
          readOnly={readOnly}
          onChange={(parts) => f.set({ parts })}
        />
      </QuoteSection>

      <QuoteSection
        title="Labour"
        hint="Each task: people × $/hr, by kits per hour, minutes per kit or fixed hours"
      >
        {inputs.lines.length === 0 && <QuoteHint>No labour lines yet.</QuoteHint>}
        {inputs.lines.map((l, i) => {
          const perKit = top?.values[`l_${l.id}`];
          const line = lines.fields(i);
          const { field, ...speed } = SPEEDS[l.basis];
          return (
            <LineItem
              key={l.id}
              title={l.task || `Labour ${i + 1}`}
              hint={
                top && typeof perKit === "number"
                  ? `${unitPriceText(perKit)} a kit at ${formatInteger(top.qty)} · ${formatMoney(perKit * top.qty)}`
                  : undefined
              }
              {...lines.moves(i)}
              onRemove={lines.onRemove(i)}
            >
              <FieldGrid cols={4}>
                <TextInput label="Task" className="col-span-2 sm:col-span-1" {...line.of("task")} />
                <NumberInput label="People" {...line.num("people")} />
                <NumberInput label="Rate each" prefix="$" suffix="/hr" {...line.num("rate")} />
                <NumberInput
                  label="Set-up"
                  suffix="min"
                  hint="The whole crew"
                  {...line.num("setupMin")}
                />
              </FieldGrid>
              <div className="flex flex-wrap items-end gap-3">
                <Segmented label="Speed by" options={KITTING_BASES} {...line.of("basis")} />
                <NumberInput key={field} {...speed} {...line.num(field)} />
              </div>
            </LineItem>
          );
        })}
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => lines.add(newKittingLine(kittingRates(ctx), inputs.lines))}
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
            const cost = costs.fields(i);
            return (
              <LineItem
                key={c.id}
                title={c.desc || `Cost ${i + 1}`}
                hint={
                  top && typeof perKit === "number" ? `${unitPriceText(perKit)} a kit` : undefined
                }
                onRemove={costs.onRemove(i)}
              >
                <FieldGrid cols={3}>
                  <TextInput
                    label="Description"
                    className="col-span-2 sm:col-span-1"
                    {...cost.of("desc")}
                  />
                  <NumberInput label="Amount" prefix="$" {...cost.num("amount")} />
                  <SelectInput
                    label="Per"
                    options={[
                      { value: "kit", label: "per kit" },
                      { value: "job", label: "per job" },
                    ]}
                    {...cost.of("per")}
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

const KINDS = {
  item: { title: "Item", add: "+ Add item" },
  quote: { title: "Quoted part", add: "+ Add quoted part" },
  part: { title: "Bought-in part", add: "+ Add bought-in part" },
} as const;

const sameCosts = (a: KittingPart["costs"], b: KittingPart["costs"]) =>
  a.length === b.length && a.every((x, i) => x.qty === b[i]?.qty && x.cost === b[i]?.cost);

/**
 * The items, bought-in parts and quoted parts in one kit. Picking one reads what it costs at each
 * quantity; a cost typed over it stays, one for every quantity or one for each. The convert dialog
 * starts from these.
 */
function KitParts({
  parts,
  customerCode,
  columns,
  readOnly,
  onChange,
}: {
  readonly parts: ReadonlyArray<KittingPart>;
  readonly customerCode: string | null;
  readonly columns: ReadonlyArray<CalcColumn>;
  readonly readOnly: boolean;
  readonly onChange: (parts: ReadonlyArray<KittingPart>) => void;
}) {
  const { canCall } = useAccess();
  const top = topColumn(columns);
  const quantities = columns.map((c) => c.qty).filter((q) => q > 0);
  const quoted = useAtomValue(
    queryIf(
      customerCode !== null && canCall("listQuotes") && parts.some((p) => p.kind === "quote"),
      () => customerQuotesQuery(customerCode ?? ""),
    ),
  );
  /** The customer's quotes a kit can take a part from. */
  const quotes = (AsyncResult.isSuccess(quoted) ? (quoted.value ?? []) : [])
    .filter((q) => q.quoteType !== "kitting")
    .map((q) => ({
      id: q.quoteNo,
      partNo: q.reference,
      description: q.title || q.description,
      note: q.breaks.map((b) => formatInteger(b.quantity)).join(", "),
    }));
  const stocked = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("pageParts"), () => partsOfKindAtom("other"))),
    () => null,
  );
  const itemNos = parts.flatMap((p) => {
    const no = p.itemNo.trim().toUpperCase();
    return p.kind === "item" && isItemNo(no) ? [no] : [];
  });
  const partIds = parts.flatMap((p) => (p.kind === "part" && p.partId > 0 ? [p.partId] : []));
  const quoteNos = parts.flatMap((p) => (p.kind === "quote" && p.quoteNo ? [p.quoteNo] : []));
  const looked = useAtomValue(
    queryIf(itemNos.length + partIds.length + quoteNos.length > 0, () =>
      kitPartCostsQuery(itemNos, partIds, quoteNos),
    ),
  );
  const found = AsyncResult.isSuccess(looked) ? (looked.value ?? []) : [];
  const foundFor = (p: KittingPart) =>
    found.find((f) =>
      p.kind === "quote"
        ? f.quoteNo !== null && f.quoteNo === p.quoteNo
        : p.kind === "item"
          ? f.quoteNo === null && f.itemNo === p.itemNo.trim().toUpperCase()
          : f.partId !== null && f.partId === p.partId,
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
  /** The line just added: the cursor goes to it, for its name to be typed. */
  const [added, setAdded] = useState<string | null>(null);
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
          p.cost === null &&
          p.costAt === undefined &&
          today !== undefined &&
          today.length > 0 &&
          !sameCosts(p.costs, today);
        const { costAt } = p;
        return (
          <LineItem
            key={p.id}
            title={`${KINDS[p.kind].title} ${n}`}
            hint={
              top !== null && each !== null && isPickedPart(p)
                ? `${unitPriceText(each * p.per)} a kit at ${formatInteger(top.qty)}`
                : undefined
            }
            onRemove={() => onChange(parts.filter((x) => x.id !== p.id))}
          >
            {p.kind === "item" ? (
              <ItemNumberField
                autoFocus={p.id === added}
                label={`Kit item ${n}`}
                value={p.itemNo}
                customerCode={customerCode}
                onChange={(itemNo) => update(p.id, { itemNo, name: "", costs: [] })}
              />
            ) : p.kind === "quote" ? (
              <PartPicker
                startOpen={p.id === added}
                id={`kit-quote-${p.id}`}
                parts={quotes}
                value={p.quoteNo ?? 0}
                onChange={(quoteNo) => update(p.id, { quoteNo, name: "", costs: [] })}
                placeholder={
                  customerCode === null
                    ? "Pick the quote's customer first"
                    : "Choose the part's quote…"
                }
                searchPlaceholder="Search quote no. or title…"
                emptyText="No quotes match."
              />
            ) : (
              <PartPicker
                startOpen={p.id === added}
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
              {costAt === undefined ? (
                <NumberInput
                  label="Cost each"
                  prefix="$"
                  min={0}
                  allowBlank
                  value={p.cost}
                  placeholder={each === null ? "not known" : unitPriceText(each).replace("$", "")}
                  onChange={(cost) => update(p.id, { cost })}
                />
              ) : (
                quantities.map((q) => (
                  <NumberInput
                    key={q}
                    label={`Cost each at ${formatInteger(q)} kits`}
                    prefix="$"
                    min={0}
                    value={kittingPartCost(p, q)}
                    onChange={(cost) =>
                      update(p.id, {
                        costAt: [
                          ...costAt.filter((c) => c.kits !== q),
                          { kits: q, cost: cost ?? 0 },
                        ],
                      })
                    }
                  />
                ))
              )}
            </FieldGrid>
            {isPickedPart(p) && p.cost === null && costAt === undefined && p.costs.length > 1 && (
              <p className="text-muted-foreground text-xs tabular-nums">
                Costs{" "}
                {quantities
                  .map((q) => `${unitPriceText(kittingPartCost(p, q) ?? 0)} at ${formatInteger(q)}`)
                  .join(", ")}
                {p.kind === "quote" && ". Its dies and plates are billed on its own quote"}.
              </p>
            )}
            {isPickedPart(p) && !readOnly && quantities.length > 1 && (
              <Button
                size="xs"
                variant="ghost"
                className="justify-self-start"
                onClick={() => {
                  if (costAt === undefined) {
                    update(p.id, {
                      costAt: quantities.map((q) => ({
                        kits: q,
                        cost: kittingPartCost(p, q) ?? 0,
                      })),
                    });
                    return;
                  }
                  onChange(parts.with(i, withOptional({ ...p, cost: null }, "costAt", undefined)));
                }}
              >
                {costAt === undefined
                  ? "Type a cost for each quantity"
                  : p.costs.length > 0
                    ? "Use its own costing"
                    : "Type one cost"}
              </Button>
            )}
            {isPickedPart(p) && each === null && (
              <p className="text-warning-ink text-xs">
                RL One has no cost for it: type what one costs, or 0 when the customer supplies it.
              </p>
            )}
            {moved && !readOnly && (
              <Button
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
        {(["item", "quote", "part"] as const).map((kind) => (
          <Button
            key={kind}
            size="sm"
            variant="outline"
            onClick={() => {
              const part = newKittingPart(kind, parts);
              setAdded(part.id);
              onChange([...parts, part]);
            }}
          >
            {KINDS[kind].add}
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
          ? `Labour ${numberOf(top.labourHrs).toFixed(1)} person-h at ${formatInteger(top.qty)}`
          : undefined
      }
    />
  );
}

export function KittingRates({ value, onChange }: RatesEditorProps) {
  const R: KittingRateTable = useMemo(() => mergeRates(KITTING_DEFAULT_RATES, value), [value]);
  const { shown, machineOf } = useMachineFedRates("kitting", R);
  const f = ratesOf(shown, KITTING_DEFAULT_RATES, (patch) => onChange({ ...R, ...patch }));
  return (
    <QuoteSection title="Kitted" hint="New quotes copy these; each quote can change them">
      <FieldGrid cols={4}>
        <NumberInput
          label="Labour rate each"
          prefix="$"
          suffix="/hr"
          {...f.rate("ratePerPerson", {
            from: machineOf(R.machineCode),
            hint: "New labour lines start here",
          })}
        />
        <NumberInput label="Margin" suffix="%" {...f.rate("marginPct")} min={undefined} />
        <QField label="Default quantities">
          <QuantityListInput {...f.of("columns")} aria-label="Default quantities" />
        </QField>
        <MachineCodeField hint="Where a won kit's labour steps land" {...f.of("machineCode")} />
      </FieldGrid>
    </QuoteSection>
  );
}
