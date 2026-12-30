import type { LaminationGluing } from "@rl-one/domain/quoting";
import { CheckChip, QField, QuoteSection, Segmented } from "../fields.tsx";

/**
 * Gluing the joint after the laminator (docs/quoting.md, "Gluing a laminated quote"). Laminated
 * and Custom laminated share it; undefined is not glued.
 */
export function LaminationGluingSection({
  value,
  onChange,
}: {
  readonly value: LaminationGluing | undefined;
  readonly onChange: (value: LaminationGluing | undefined) => void;
}) {
  return (
    <QuoteSection
      title="Gluing the joint"
      hint="after it is laminated"
      help={
        <p>
          Set-up and running on the gluer from the Boxes rates, times the difficulty. A box joined
          from two sheets has two joints to glue.
        </p>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <CheckChip
          checked={value !== undefined}
          onChange={(on) => onChange(on ? { difficulty: 1 } : undefined)}
        >
          Glue the joint
        </CheckChip>
        {value && (
          <QField label="Gluing difficulty">
            <Segmented
              label="Gluing difficulty"
              value={String(value.difficulty)}
              options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
              onChange={(v) => onChange({ difficulty: Number(v) })}
            />
          </QField>
        )}
      </div>
    </QuoteSection>
  );
}
