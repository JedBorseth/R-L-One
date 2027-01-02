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
import { FieldGrid, NumberInput, QuoteForm, QuoteSection, SelectInput } from "../fields.tsx";
import { PalletAnswer, PalletPanel, plural } from "./boxes/pallet-card.tsx";
import { fieldsOf, within } from "./fields-of.ts";
import type { QuoteFormProps } from "./form-types.ts";
import { PerPalletInput } from "./parts.tsx";

const BUNDLES: ReadonlyArray<number> = [5, 10, 15, 20, 25];

/**
 * The sums behind the answer: "13 bundles of 25 a layer × 2 layers on a 40 × 48 pallet = 650
 * per pallet".
 */
const workedText = ({ facts, bundlesPerLayer: n }: PartitionPallet) => {
  const { layers, pallet } = facts.load;
  return `${intText(n)} ${plural(n, "bundle")} of ${intText(facts.bundleQty)} a layer × ${intText(layers)} ${plural(layers, "layer")} on a ${inchesText(pallet.w)} × ${inchesText(pallet.l)} pallet = ${intText(facts.worked)} per pallet`;
};

/**
 * A partition quote's pallet (Trello card 56; docs/quoting.md, "Partitions on a pallet"):
 * assembled partitions collapse flat and go on the pallet in bundles, so many a layer and so many
 * layers high.
 */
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
  const f = within(
    fieldsOf(I, (patch) => onChange({ ...I, ...patch })),
    "pallet",
  );
  const bundleQty = partitionBundleQty(I.pallet.bundleQty ?? h.rates.bundleQty);
  // A quote saved with another bundle quantity keeps it as a choice.
  const bundles = BUNDLES.includes(bundleQty)
    ? BUNDLES
    : [...BUNDLES, bundleQty].sort((a, b) => a - b);
  const pad = h.geometry.cell.pad === true;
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
            options={bundles.map((q) => ({ value: String(q), label: intText(q) }))}
            onChange={(v) => f.set({ bundleQty: Number(v) })}
          />
          <PerPalletInput whole worked={pallet?.facts.worked ?? 0} {...f.of("perPallet")} />
          <NumberInput
            label="Max stack"
            suffix="in"
            placeholder={String(B.palletLoadHeightIn)}
            {...f.orAuto("loadHeight")}
          />
          <NumberInput
            label="Pallet W"
            suffix="in"
            placeholder={String(B.palletWidthIn)}
            {...f.orAuto("palletW")}
          />
          <NumberInput
            label="Pallet L"
            suffix="in"
            placeholder={String(B.palletLengthIn)}
            {...f.orAuto("palletL")}
          />
        </FieldGrid>
        {pallet === null ? (
          <p className="text-muted-foreground text-xs">
            Shipped knocked down: type the quantity per pallet, or tick Assembly to work it out.
          </p>
        ) : (
          <PalletPanel
            label="Partition pallet"
            pallet={pallet.facts}
            drawn={pallet.bundlesPerLayer > 0}
            columns={result.columns}
            unit={pad ? "pads" : "partitions"}
          >
            {pallet.facts.perPallet > 0 ? (
              <PalletAnswer pallet={pallet.facts}>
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
          </PalletPanel>
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
