import { useAtomValue } from "@effect/atom-react";
import {
  inchesText,
  isRollStock,
  ROLL_PRICED_BY,
  ROLL_SUPPLIER_MAX,
  type RollInputs,
  type RollStock,
  rollFacts,
  rollStocks,
  rollWithStock,
  sheeterRates,
  unitPriceText,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import { suppliersAtom } from "@/rpc/suppliers";
import {
  FieldGrid,
  InchInput,
  NumberInput,
  QuoteForm,
  QuoteSection,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { RollPriceLinks } from "../price-book-link.tsx";
import type { QuoteFormProps } from "./form-types.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { GpField } from "./pricing.tsx";

/**
 * Rolls sold by the roll (docs/quoting.md, "Rolls"): the roll, what the supplier charges for it
 * and shipping it in.
 */

export const CURRENCIES = [
  { value: "CAD", label: "CA$" },
  { value: "USD", label: "US$" },
] as const;

/** A supplier who is not on file: the name is typed. */
const NOT_ON_FILE = "other";

/** The stock's name, with its size when it comes in just the one. */
const stockText = (s: RollStock) =>
  [
    s.label,
    s.rollW > 0 ? `${inchesText(s.rollW)} in` : "",
    s.lengthFt > 0 ? `${formatInteger(s.lengthFt)} ft` : "",
  ]
    .filter(Boolean)
    .join(" · ");

function SupplierField({
  inputs: I,
  onChange,
}: {
  readonly inputs: RollInputs;
  readonly onChange: (next: RollInputs) => void;
}) {
  const suppliersResult = useAtomValue(suppliersAtom);
  const onFile = AsyncResult.isSuccess(suppliersResult)
    ? suppliersResult.value.filter((s) => !s.inactive || s.code === I.supplierCode)
    : [];
  const [typing, setTyping] = useState(!I.supplierCode && I.supplier !== "");
  const { supplierCode: _, ...rest } = I;
  const name = (
    <TextInput
      label={onFile.length > 0 ? "Supplier's name" : "Supplier"}
      value={I.supplier}
      className="col-span-2"
      onChange={(supplier) => onChange({ ...rest, supplier: supplier.slice(0, ROLL_SUPPLIER_MAX) })}
    />
  );
  // Whoever may not see the suppliers types the name.
  if (onFile.length === 0) return name;
  return (
    <>
      <SelectInput
        label="Supplier"
        className="col-span-2"
        value={I.supplierCode ?? (typing ? NOT_ON_FILE : "")}
        options={[
          { value: "", label: "Not picked" },
          ...onFile
            .map((s) => ({ value: s.code as string, label: `${s.name} (${s.code})` }))
            .sort((a, b) => a.label.localeCompare(b.label)),
          { value: NOT_ON_FILE, label: "Not on file: type the name" },
        ]}
        onChange={(code) => {
          const picked = onFile.find((s) => s.code === code);
          setTyping(code === NOT_ON_FILE);
          if (!picked) return onChange({ ...rest, supplier: "" });
          onChange({
            ...rest,
            supplierCode: picked.code,
            supplier: picked.name.slice(0, ROLL_SUPPLIER_MAX),
            // The supplier bills in one currency, so that is what the price is in.
            currency:
              picked.currencyCode === "USD" || picked.currencyCode === "CAD"
                ? picked.currencyCode
                : I.currency,
          });
        }}
      />
      {typing && !I.supplierCode && name}
    </>
  );
}

export function RollForm({ inputs: I, onChange, ctx, readOnly }: QuoteFormProps<RollInputs>) {
  const set = (patch: Partial<RollInputs>) => onChange({ ...I, ...patch });
  const stocks = useMemo(() => rollStocks(sheeterRates(ctx)), [ctx]);
  const f = rollFacts(I, ctx);
  const worked = f.msf * I.weightPerMSF;
  const us = I.currency === "USD";

  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Roll"
        help={
          <p>
            Pick a roll to fill in its size, weight and price, or type your own. The list is on
            Quoting rates, under Sheeter & laminating.
          </p>
        }
      >
        <div className="flex flex-wrap gap-2">
          {stocks.map((s, i) => {
            const on = isRollStock(I, s);
            return (
              <Button
                key={i}
                type="button"
                size="sm"
                variant={on ? "secondary" : "ghost"}
                aria-pressed={on}
                onClick={() => onChange(rollWithStock(I, s))}
              >
                {stockText(s)}
              </Button>
            );
          })}
        </div>
        <FieldGrid cols={4}>
          <TextInput
            label="Material"
            value={I.material}
            placeholder="B flute single face"
            onChange={(material) => set({ material })}
            className="col-span-2 sm:col-span-4"
          />
          <InchInput label="Width" value={I.rollW} onChange={(rollW) => set({ rollW })} />
          <NumberInput
            label="Length"
            value={I.lengthFt}
            suffix="ft"
            min={0}
            onChange={(v) => set({ lengthFt: v ?? 0 })}
          />
          <NumberInput
            label="Weight per MSF"
            value={I.weightPerMSF || null}
            suffix="lb"
            min={0}
            allowBlank
            placeholder="Not known"
            onChange={(v) => set({ weightPerMSF: v ?? 0 })}
          />
          <NumberInput
            label="Weight of a roll"
            value={I.rollWeight ?? null}
            suffix="lb"
            min={0}
            allowBlank
            placeholder={worked > 0 ? formatInteger(worked) : "Not known"}
            onChange={(v) => {
              const { rollWeight: _, ...rest } = I;
              onChange(v !== null && v > 0 ? { ...rest, rollWeight: v } : rest);
            }}
          />
        </FieldGrid>
      </QuoteSection>

      <QuoteSection
        title="Supplier's price"
        help={
          <p>
            Rolls are bought in finished. US$ prices are converted at the quote's buying rate, and
            shipping is shared by the rolls ordered.
          </p>
        }
      >
        <FieldGrid cols={4}>
          <SupplierField inputs={I} onChange={onChange} />
          <SelectInput
            label="Priced by"
            value={I.pricedBy}
            options={ROLL_PRICED_BY}
            onChange={(pricedBy) => set({ pricedBy })}
          />
          <SelectInput
            label="Currency"
            value={I.currency}
            options={CURRENCIES}
            onChange={(currency) => set({ currency })}
          />
          <NumberInput
            label={`Price ${ROLL_PRICED_BY.find((p) => p.value === I.pricedBy)?.per ?? ""}`}
            value={I.cost || null}
            prefix="$"
            min={0}
            allowBlank
            placeholder="Type it"
            onChange={(v) => set({ cost: v ?? 0 })}
          />
          <NumberInput
            label="Shipping it in, per order"
            value={I.freight || null}
            prefix="$"
            min={0}
            allowBlank
            placeholder="None"
            onChange={(v) => set({ freight: v ?? 0 })}
          />
        </FieldGrid>
        <p className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs leading-relaxed [&_b]:text-foreground [&_b]:font-semibold [&_b]:tabular-nums">
          {f.material > 0 ? (
            <>
              A roll costs <b>{unitPriceText(f.material)}</b>
              {us && ` (US${unitPriceText(f.supplierPrice)} × ${f.fx})`} before shipping
            </>
          ) : (
            "No cost yet"
          )}{" "}
          · <b>{f.msf.toFixed(3)}</b> MSF
          {f.lbs > 0 && (
            <>
              {" "}
              · <b>{formatInteger(f.lbs)}</b> lb a roll
            </>
          )}
        </p>
        <RollPriceLinks rates="Prices on Quoting rates" />
      </QuoteSection>

      <JobPrintSection inputs={I} onChange={onChange} />
    </QuoteForm>
  );
}

/** The margin every break takes unless it has one of its own. */
export function RollPricing({ inputs, onChange }: QuoteFormProps<RollInputs>) {
  return (
    <GpField
      label="Margin, all breaks"
      value={inputs.marginPct}
      onChange={(marginPct) => onChange({ ...inputs, marginPct, gpByCol: {} })}
      note="Selling = total cost ÷ (1 − margin)."
    />
  );
}
