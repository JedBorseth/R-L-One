import {
  type BoxesInputs,
  boxesRatesOf,
  boxGeometry,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import { PencilRulerIcon, RotateCcwIcon } from "lucide-react";
import { type ComponentProps, useId, useState } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { parseSixteenths, sixteenthsText } from "@/components/specs/spec-format";
import {
  BlankDrawing,
  CalcState,
  manualSheetSizeNote,
  parseScoreRows,
  partsOf,
  ReverseScorePicker,
  reverseLinesWithin,
  ScoreListEditor,
  ScoresOffBlank,
  SheetSizeLock,
  scoreRows,
  scoreRowsError,
} from "@/components/specs/spec-scores-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fieldsOf } from "../fields-of.ts";
import { withOptional } from "../flags.ts";

/**
 * The quote's score editor (Trello card 50): Edit item's score editor in a dialog, starting
 * from the scores in use (set by hand, else worked out from the sizes). Saving keeps them on
 * the quote as `scoreOverride`; scores that match the worked-out ones, with no reverse scores,
 * save as none, so they follow the sizes again. The blank's width and length are locked until
 * Change sheet size (Trello card 52); a size other than the worked-out one saves as
 * `blankOverride`.
 */

const to16ths = (inches: ReadonlyArray<number>) => inches.map((x) => Math.round(x * 16));
const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

interface Props {
  readonly inputs: BoxesInputs;
  readonly onChange: (next: BoxesInputs) => void;
  readonly ctx: QuotingContext;
}

interface Draft {
  readonly mill: ReadonlyArray<string>;
  readonly cross: ReadonlyArray<string>;
  readonly reverse: ReadonlyArray<number>;
  readonly note: string;
  /** The blank's width and length as typed, inches. */
  readonly width: string;
  readonly length: string;
}

/** A size typed in inches, to sixteenths; 0 when blank or not a size. */
const typed16ths = (text: string) => parseSixteenths(text) ?? 0;

function ScoreEditorBody({
  inputs,
  ctx,
  onCancel,
  onChange,
}: Props & { readonly onCancel: () => void }) {
  const id = useId();
  const g = boxGeometry(inputs, boxesRatesOf(ctx), ctx.settings, "");
  const worked = g.workedOutScores;
  const inUse = g.scores;
  const millOf = (sl: typeof worked) => to16ths(sl?.corrugator ?? []);
  const crossOf = (sl: typeof worked) => to16ths(sl?.panels.filter((p) => p > 0) ?? []);
  const scoresOf = (sl: typeof worked) => ({
    mill: scoreRows(millOf(sl)),
    cross: scoreRows(crossOf(sl)),
    reverse: sl?.reverse ?? [],
  });
  const [draft, setDraft] = useState<Draft>(() => ({
    ...scoresOf(inUse),
    note: inputs.scoreNote,
    width: sixteenthsText(Math.round((inUse?.width ?? 0) * 16)),
    length: sixteenthsText(Math.round((inUse?.length ?? 0) * 16)),
  }));
  const { set, of } = fieldsOf(draft, (patch) => setDraft({ ...draft, ...patch }));
  const [locked, setLocked] = useState(true);
  if (!worked) return null;
  // The worked-out blank (the scores' own layout); the one in use is the draft's.
  const calcWidth16ths = Math.round(worked.width * 16);
  const calcLength16ths = Math.round(worked.length * 16);
  const width16ths = typed16ths(draft.width);
  const length16ths = typed16ths(draft.length);
  const sizeError =
    width16ths > 0 && length16ths > 0
      ? undefined
      : "Enter the blank width and length in inches, e.g. 22.5625";
  const blankManual = width16ths !== calcWidth16ths || length16ths !== calcLength16ths;
  const millError = scoreRowsError(draft.mill);
  const crossError = scoreRowsError(draft.cross);
  const resetSize = () => {
    set({ width: sixteenthsText(calcWidth16ths), length: sixteenthsText(calcLength16ths) });
    setLocked(true);
  };
  const save = () => {
    const mill = parseScoreRows(draft.mill);
    const cross = parseScoreRows(draft.cross);
    if (!mill || !cross || sizeError) return;
    const reverse = reverseLinesWithin(draft.reverse, draft.cross);
    const asWorkedOut =
      reverse.length === 0 && same(mill, millOf(worked)) && same(cross, crossOf(worked));
    const inches = (sixteenths: ReadonlyArray<number>) => sixteenths.map((s) => s / 16);
    const sized = withOptional(
      { ...inputs, scoreNote: draft.note },
      "blankOverride",
      blankManual ? { width: width16ths / 16, length: length16ths / 16 } : undefined,
    );
    onChange(
      withOptional(
        sized,
        "scoreOverride",
        asWorkedOut ? undefined : { mill: inches(mill), cross: inches(cross), reverse },
      ),
    );
  };
  return (
    <>
      <DialogHead title="Scores and sheet size">
        Starts from the scores and blank worked out from the sizes. Saved changes stay on the quote
        in place of them, and go on the sheet order and the item it becomes.
      </DialogHead>
      <div className="grid gap-5">
        <div className="grid gap-2" data-testid="quote-sheet-size">
          <CalcState
            what="Blank"
            manual={blankManual}
            available
            manualNote={manualSheetSizeNote(calcWidth16ths, calcLength16ths)}
            resetLabel="Reset to calculated"
            onRecalculate={resetSize}
          />
          <SheetSizeLock
            locked={locked}
            onUnlock={() => setLocked(false)}
            onLock={() => setLocked(true)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["width", width16ths],
                ["length", length16ths],
              ] as const
            ).map(([side, size]) => (
              <Labelled key={side} id={`${id}-${side}`} label={`Blank ${side} (in)`}>
                <Input
                  reads="size"
                  id={`${id}-${side}`}
                  value={draft[side]}
                  inputMode="decimal"
                  readOnly={locked}
                  aria-invalid={(!locked && !(size > 0)) || undefined}
                  onChange={(e) => set({ [side]: e.target.value })}
                />
              </Labelled>
            ))}
          </div>
          {sizeError && (
            <p role="alert" className="text-destructive text-xs">
              {sizeError}
            </p>
          )}
        </div>
        <BlankDrawing
          width16ths={width16ths}
          length16ths={length16ths}
          mill={partsOf(draft.mill)}
          cross={partsOf(draft.cross)}
        />
        {blankManual && (
          <ScoresOffBlank
            mill={draft.mill}
            cross={draft.cross}
            width16ths={width16ths}
            length16ths={length16ths}
          />
        )}
        <div className="grid gap-6 sm:grid-cols-2">
          <ScoreListEditor
            id="quote-mill-scores"
            label="Mill scores"
            description="Across the blank width, in order."
            rows={draft.mill}
            onChange={of("mill").onChange}
            blank16ths={width16ths}
            blankLabel="blank width"
            error={millError}
          />
          <ScoreListEditor
            id="quote-cross-scores"
            label="Cross scores"
            description="Along the blank length, glue tab first."
            rows={draft.cross}
            onChange={of("cross").onChange}
            blank16ths={length16ths}
            blankLabel="blank length"
            error={crossError}
          />
          <div className="sm:col-span-2">
            <ReverseScorePicker
              id="quote-reverse-scores"
              rows={draft.cross}
              lines={draft.reverse}
              onChange={of("reverse").onChange}
            />
          </div>
          <Labelled id={`${id}-note`} label="Score notes" className="sm:col-span-2">
            <Textarea
              id={`${id}-note`}
              value={draft.note}
              placeholder="e.g. depth scores at 10 and 12"
              onChange={(e) => set({ note: e.target.value })}
            />
            <p className="text-muted-foreground text-xs">
              For the sheet supplier and the job, at no charge.
            </p>
          </Labelled>
        </div>
      </div>
      <DialogButtons
        className="gap-2 sm:justify-between"
        onCancel={() => set(scoresOf(worked))}
        cancel={
          <>
            <RotateCcwIcon />
            Use worked-out scores
          </>
        }
      >
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!!millError || !!crossError || !!sizeError}>
            Save scores
          </Button>
        </div>
      </DialogButtons>
    </>
  );
}

/** A link among the sheet's figures (`SheetAndScores`), its icon in line with the text. */
export function ScoresLink(props: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto gap-1 p-0 text-xs leading-4 [&_svg:not([class*='size-'])]:size-3.5"
      {...props}
    />
  );
}

/** "Edit scores…": opens the score editor, for a box whose scores are worked out. */
export function EditScoresButton({ inputs, onChange, ctx }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ScoresLink onClick={() => setOpen(true)}>
        <PencilRulerIcon />
        Edit scores…
      </ScoresLink>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          {open && (
            <ScoreEditorBody
              inputs={inputs}
              ctx={ctx}
              onCancel={() => setOpen(false)}
              onChange={(next) => {
                onChange(next);
                setOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
