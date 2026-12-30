import {
  DIE_CUTTERS,
  type DieProcess,
  inchesText,
  LAMINATION_DIE_CUTTERS,
  type LaminationDieCut,
  laminationNumberOut,
  newDieSheet,
  newLaminationDieCut,
  type QuotingContext,
  strippedByHand,
  withNumberOut,
} from "@rl-one/domain/quoting";
import { Button } from "@/components/ui/button";
import {
  CheckChip,
  FieldGrid,
  NumberInput,
  QField,
  QuoteHint,
  QuoteSection,
  Segmented,
  TextInput,
} from "../fields.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { ratesFor } from "./boxes/shared.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";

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
  piece,
  noSheet,
  ctx,
  readOnly,
  processes,
  onProcessesChange,
}: {
  readonly value: LaminationDieCut | undefined;
  readonly onChange: (value: LaminationDieCut | undefined) => void;
  /** One laminated piece, inches, when the die can be laid out on a sheet; else null. */
  readonly piece: { readonly w: number; readonly l: number } | null;
  /** Why it can't be, for the hint under the number out. */
  readonly noSheet: string;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
  /** The process its larger quantities run on (`DieProcessesFields`). */
  readonly processes: ReadonlyArray<DieProcess> | undefined;
  readonly onProcessesChange: (value: ReadonlyArray<DieProcess> | undefined) => void;
}) {
  const set = (patch: Partial<LaminationDieCut>) => value && onChange({ ...value, ...patch });
  const R = ratesFor(ctx);
  const sheet = piece ? value?.sheet : undefined;
  return (
    <QuoteSection
      title="Die cutting"
      hint="after it is laminated"
      help={
        <p>
          The laminated piece goes through a die cutter at the machine's double-wall speed from the
          Boxes rates, as many to a stroke as the die has out. The boards are bought, printed and
          laminated at the sheet size: the finished size (the die, every piece it cuts out) and the
          trim, which starts at {inchesText(R.dcTrim)}" (both sides together). A new die is billed
          as its own line; with the customer's existing die there is no die charge.
        </p>
      }
    >
      <CheckChip
        checked={value !== undefined}
        onChange={(on) => onChange(on ? newLaminationDieCut(R.dcTrim) : undefined)}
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
            {!sheet && (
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
            )}
          </div>
          {sheet && piece && (
            <DieSheetFields
              value={sheet}
              onChange={(next) => set({ sheet: next })}
              piece={piece}
              pieceNote="the blank above"
              gutter={R.dcGutter}
              readOnly={readOnly}
            />
          )}
          {!sheet && !piece && <QuoteHint>{noSheet}</QuoteHint>}
          {!sheet && piece && !readOnly && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">
                Quoted with each piece laminated on its own board, with no sheet or trim.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  set({
                    sheet: withNumberOut(newDieSheet(R.dcTrim), laminationNumberOut(value), piece),
                  })
                }
              >
                Set the sheet size and trim
              </Button>
            </div>
          )}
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
