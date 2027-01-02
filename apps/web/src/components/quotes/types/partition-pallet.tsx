import {
  boxesRatesOf,
  inchesText,
  intText,
  type PartitionInputs,
  type PartitionPallet,
  partitionBundleQty,
  partitionHints,
} from "@rl-one/domain/quoting";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { fillsBox } from "@/lib/fills-box";
import { FieldGrid, NumberInput, QuoteForm, QuoteSection, SelectInput } from "../fields.tsx";
import { bundlesText, PalletAnswer, PalletLayerView } from "./boxes/pallet-card.tsx";
import type { QuoteFormProps } from "./form-types.ts";

/**
 * A partition quote's pallet (Trello card 56; docs/quoting.md, "Partitions on a pallet"):
 * assembled partitions collapse flat and go on the pallet in bundles of 5, 10, 15, 20 or 25,
 * picked from a list (15 unless Quoting rates say otherwise),
 * so many bundles a layer and so many layers high. The card says the conclusion only, "650 per
 * pallet (26 bundles of 25)"; the pallet, bundles a layer, layers and collapsed size wait
 * behind "How", as on a box quote (Trello card 59).
 */

const BUNDLES = [5, 10, 15, 20, 25] as const;

/**
 * The sums behind the answer: "13 bundles of 25 a layer × 2 layers on a 40 × 48 pallet = 650
 * per pallet".
 */
const workedText = (p: PartitionPallet) => {
  const f = p.facts;
  const L = f.load;
  const n = p.bundlesPerLayer;
  return `${intText(n)} ${n === 1 ? "bundle" : "bundles"} of ${intText(f.bundleQty)} a layer × ${intText(L.layers)} ${L.layers === 1 ? "layer" : "layers"} on a ${inchesText(L.pallet.w)} × ${inchesText(L.pallet.l)} pallet = ${intText(f.worked)} per pallet`;
};

export function PartitionShipping({
  inputs: I,
  onChange,
  ctx,
  result,
  readOnly,
}: QuoteFormProps<PartitionInputs>) {
  const h = useMemo(() => partitionHints(I, ctx), [I, ctx]);
  const B = useMemo(() => boxesRatesOf(ctx), [ctx]);
  const pallet = h.pallet;
  const setPallet = (patch: Partial<PartitionInputs["pallet"]>) =>
    onChange({ ...I, pallet: { ...I.pallet, ...patch } });
  const bundleQty = partitionBundleQty(I.pallet.bundleQty ?? h.rates.bundleQty);
  // A quote saved with another bundle quantity keeps it as a choice.
  const bundleOptions = BUNDLES.includes(bundleQty as (typeof BUNDLES)[number])
    ? BUNDLES
    : [...BUNDLES, bundleQty].sort((a, b) => a - b);
  const typed = I.pallet.perPallet > 0;
  const worked = pallet?.facts.worked ?? 0;
  const pad = h.geometry.cell.pad === true;
  const unit = pad ? "pads" : "partitions";
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Pallet"
        help={
          <p>
            {pad
              ? "Pads go flat on the pallet in bundles."
              : "Assembled partitions collapse flat and go on the pallet in bundles: as many bundles a layer as fit either way round, as many layers as the stack height allows."}{" "}
            Blank takes the worked-out quantity and the box quotes&apos; pallet and stack height;
            what you type is for this job only. What a pallet costs the customer is under the
            prices.
          </p>
        }
      >
        <FieldGrid cols={3}>
          <SelectInput
            label="Bundle qty"
            value={String(bundleQty)}
            options={bundleOptions.map((q) => ({ value: String(q), label: intText(q) }))}
            onChange={(v) => setPallet({ bundleQty: Number(v) })}
          />
          <NumberInput
            label="Qty per pallet"
            value={typed ? I.pallet.perPallet : null}
            allowBlank
            min={0}
            placeholder={worked > 0 ? `auto ${intText(worked)}` : "auto"}
            whole
            onChange={(v) => setPallet({ perPallet: v && v > 0 ? Math.round(v) : 0 })}
            hint={
              typed ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-[11px]"
                  {...fillsBox}
                  onClick={() => setPallet({ perPallet: 0 })}
                >
                  Use the worked-out {worked > 0 ? intText(worked) : "quantity"}
                </Button>
              ) : undefined
            }
          />
          <NumberInput
            label="Max stack"
            suffix="in"
            allowBlank
            min={0}
            value={I.pallet.loadHeight}
            placeholder={String(B.palletLoadHeightIn)}
            onChange={(v) => setPallet({ loadHeight: v && v > 0 ? v : null })}
          />
          <NumberInput
            label="Pallet W"
            suffix="in"
            allowBlank
            min={0}
            value={I.pallet.palletW}
            placeholder={String(B.palletWidthIn)}
            onChange={(v) => setPallet({ palletW: v && v > 0 ? v : null })}
          />
          <NumberInput
            label="Pallet L"
            suffix="in"
            allowBlank
            min={0}
            value={I.pallet.palletL}
            placeholder={String(B.palletLengthIn)}
            onChange={(v) => setPallet({ palletL: v && v > 0 ? v : null })}
          />
        </FieldGrid>
        {pallet === null ? (
          <p className="text-muted-foreground text-xs">
            Shipped knocked down: type the quantity per pallet, or tick Assembly to work it out.
          </p>
        ) : (
          <section
            aria-label="Partition pallet"
            className="bg-muted/60 flex flex-col gap-3 rounded-md p-3 text-xs leading-relaxed tabular-nums sm:flex-row sm:items-start"
          >
            {pallet.bundlesPerLayer > 0 && (
              <PalletLayerView pallet={pallet.facts} unit={unit} className="self-center" />
            )}
            <div className="min-w-0 space-y-1.5">
              {pallet.facts.perPallet > 0 ? (
                <PalletAnswer
                  perPallet={pallet.facts.perPallet}
                  notes={[
                    pallet.facts.typed ? "typed" : null,
                    bundlesText(pallet.facts.bundles, pallet.facts.bundleQty),
                  ].filter((x): x is string => x !== null)}
                >
                  <p className="text-muted-foreground">Worked out: {workedText(pallet)}</p>
                  {pallet.shipped.thickness > 0 && (
                    <p className="text-muted-foreground">
                      {pad ? "Flat" : "Collapsed"} {inchesText(pallet.shipped.w)} ×{" "}
                      {inchesText(pallet.shipped.l)} in, {inchesText(pallet.shipped.thickness)} in
                      thick · a bundle of {intText(pallet.facts.bundleQty)} is{" "}
                      {inchesText(pallet.bundleThickness)} in
                    </p>
                  )}
                </PalletAnswer>
              ) : (
                <p>
                  <b>—</b>
                </p>
              )}
              {pallet.facts.perPallet > 0 && result.columns.length > 0 && (
                <ul aria-label="Pallets per quantity" className="space-y-0.5">
                  {result.columns.map((c) => {
                    const n = c.values.pallets;
                    return (
                      <li key={c.key}>
                        {intText(c.qty)} {unit}:{" "}
                        {typeof n === "number"
                          ? `${intText(n)} ${n === 1 ? "pallet" : "pallets"}`
                          : "—"}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
