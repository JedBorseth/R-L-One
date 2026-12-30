import {
  DIE_CUTTERS,
  type DieProcess,
  LAMINATION_DIE_CUTTERS,
  type LaminationDieCut,
  laminationNumberOut,
  newLaminationDieCut,
  strippedByHand,
} from "@rl-one/domain/quoting";
import {
  CheckChip,
  FieldGrid,
  NumberInput,
  QField,
  QuoteSection,
  Segmented,
  TextInput,
} from "../fields.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";

const CUTTERS = (
  Object.keys(LAMINATION_DIE_CUTTERS) as ReadonlyArray<LaminationDieCut["machine"]>
).map((value) => ({ value, label: LAMINATION_DIE_CUTTERS[value] }));
const STRIPPING = ["0", "1", "2", "3", "4"].map((value) => ({ value, label: value }));

/**
 * Die cutting after the laminator (docs/quoting.md, "Die cutting a laminated quote"). Laminated
 * and Custom laminated share it; undefined is not die cut.
 */
export function LaminationDieCutSection({
  value,
  onChange,
  processes,
  onProcessesChange,
}: {
  readonly value: LaminationDieCut | undefined;
  readonly onChange: (value: LaminationDieCut | undefined) => void;
  /** The process its larger quantities run on (`DieProcessesFields`). */
  readonly processes: ReadonlyArray<DieProcess> | undefined;
  readonly onProcessesChange: (value: ReadonlyArray<DieProcess> | undefined) => void;
}) {
  const set = (patch: Partial<LaminationDieCut>) => value && onChange({ ...value, ...patch });
  return (
    <QuoteSection
      title="Die cutting"
      hint="after it is laminated"
      help={
        <p>
          The laminated piece goes through a die cutter at the machine's double-wall speed from the
          Boxes rates, as many to a stroke as the die has out. The sheet sizes stay each piece's
          own: the number out only sets how many strokes the job takes. A new die is billed as its
          own line; with the customer's existing die there is no die charge.
        </p>
      }
    >
      <CheckChip
        checked={value !== undefined}
        onChange={(on) => onChange(on ? newLaminationDieCut() : undefined)}
      >
        Die cut after laminating
      </CheckChip>
      {value && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <QField label="Die cutter">
              <Segmented
                label="Die cutter"
                value={value.machine}
                options={CUTTERS}
                onChange={(machine) => set({ machine })}
              />
            </QField>
            {strippedByHand(value.machine) && (
              <QField label="Hand stripping, 0 none to 4 hardest">
                <Segmented
                  label="Stripping difficulty"
                  value={String(value.stripDiff)}
                  options={STRIPPING}
                  onChange={(v) => set({ stripDiff: Number(v) })}
                />
              </QField>
            )}
            <NumberInput
              label="Number out on the die"
              className="w-40"
              min={1}
              value={value.numberOut ?? 1}
              onChange={(v) => {
                const { numberOut: _, ...rest } = value;
                const out = laminationNumberOut({ numberOut: v ?? 1 });
                onChange(out > 1 ? { ...rest, numberOut: out } : rest);
              }}
            />
          </div>
          <FieldGrid cols={3}>
            <TextInput
              label="Customer's existing die"
              value={value.die.existingId}
              placeholder="Die number, if they have one"
              onChange={(existingId) => set({ die: { ...value.die, existingId } })}
            />
            {!value.die.existingId.trim() && (
              <>
                <NumberInput
                  label="New die (one-time)"
                  prefix="$"
                  min={0}
                  disabled={hasNoAmount(value.die)}
                  value={value.die.cost}
                  onChange={(cost) => set({ die: { ...value.die, cost: cost ?? 0 } })}
                />
                <ToolingStateFields
                  what="New die"
                  className="self-end"
                  value={value.die}
                  onChange={(state) => set({ die: withToolingState(value.die, state) })}
                />
              </>
            )}
          </FieldGrid>
          <DieProcessesFields
            value={processes}
            cutters={DIE_CUTTERS}
            onChange={onProcessesChange}
          />
        </>
      )}
    </QuoteSection>
  );
}
