import type { BaseInputs } from "@rl-one/domain/quoting";
import { FieldGrid, NumberInput, QuoteForm, QuoteSection } from "../fields.tsx";
import type { QuoteFormProps } from "./form-types.ts";

/**
 * Pieces per pallet on the quote types that work out no pallet of their own (laminated,
 * sheeter, kitted, custom): typed here, it goes on the item when the quote is converted.
 */
export function PiecesPerPallet({ inputs, onChange, readOnly }: QuoteFormProps<BaseInputs>) {
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Pallet"
        help={
          <p>
            Says how many pallets each quantity takes, and what a price per pallet comes to. It goes
            on the item when the quote is converted: the job's pallet tickets and Pallets to order
            count by it. It does not change the unit price.
          </p>
        }
      >
        <FieldGrid cols={3}>
          <NumberInput
            label="Pieces per pallet"
            allowBlank
            min={0}
            placeholder="Not set"
            value={inputs.piecesPerPallet ?? null}
            whole
            onChange={(v) => {
              const { piecesPerPallet: _, ...rest } = inputs;
              const typed = Math.round(v ?? 0);
              onChange(typed > 0 ? { ...rest, piecesPerPallet: typed } : rest);
            }}
          />
        </FieldGrid>
      </QuoteSection>
    </QuoteForm>
  );
}
