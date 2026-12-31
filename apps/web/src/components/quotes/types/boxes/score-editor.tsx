import {
  type BoxBlankOverride,
  type BoxesInputs,
  type BoxScoreOverride,
  boxesRates,
  boxGeometry,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import { PencilRulerIcon, RotateCcwIcon } from "lucide-react";
import { useId, useState } from "react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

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

/** The inputs with the scores following the sizes again. */
export const withoutScoreOverride = (inputs: BoxesInputs): BoxesInputs => {
  const { scoreOverride: _dropped, ...rest } = inputs;
  return rest;
};

/** The inputs with the blank's size following the sizes again (Reset to calculated). */
export const withoutBlankOverride = (inputs: BoxesInputs): BoxesInputs => {
  const { blankOverride: _dropped, ...rest } = inputs;
  return rest;
};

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

export function ScoreEditorDialog({
  open,
  onOpenChange,
  inputs,
  onChange,
  ctx,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly inputs: BoxesInputs;
  readonly onChange: (next: BoxesInputs) => void;
  readonly ctx: QuotingContext;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        {open && (
          <ScoreEditorBody
            inputs={inputs}
            ctx={ctx}
            onCancel={() => onOpenChange(false)}
            onSave={(next) => {
              onChange(next);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ScoreEditorBody({
  inputs,
  ctx,
  onCancel,
  onSave,
}: {
  readonly inputs: BoxesInputs;
  readonly ctx: QuotingContext;
  readonly onCancel: () => void;
  readonly onSave: (next: BoxesInputs) => void;
}) {
  const id = useId();
  const g = boxGeometry(inputs, boxesRates(ctx.savedRates("boxes")), ctx.settings, "");
  const worked = g.workedOutScores;
  const inUse = g.scores;
  const scoresOf = (sl: typeof worked) => ({
    mill: scoreRows(to16ths(sl?.corrugator ?? [])),
    cross: scoreRows(to16ths(sl?.panels.filter((p) => p > 0) ?? [])),
    reverse: sl?.reverse ?? [],
  });
  const [draft, setDraft] = useState<Draft>(() => ({
    ...scoresOf(inUse),
    note: inputs.scoreNote,
    width: sixteenthsText(Math.round((inUse?.width ?? 0) * 16)),
    length: sixteenthsText(Math.round((inUse?.length ?? 0) * 16)),
  }));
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
    setDraft({
      ...draft,
      width: sixteenthsText(calcWidth16ths),
      length: sixteenthsText(calcLength16ths),
    });
    setLocked(true);
  };
  const save = () => {
    const mill = parseScoreRows(draft.mill);
    const cross = parseScoreRows(draft.cross);
    if (!mill || !cross || sizeError) return;
    const reverse = reverseLinesWithin(draft.reverse, draft.cross);
    const asWorkedOut =
      reverse.length === 0 &&
      same(mill, to16ths(worked.corrugator)) &&
      same(cross, to16ths(worked.panels.filter((p) => p > 0)));
    const blankOverride: BoxBlankOverride | undefined = blankManual
      ? { width: width16ths / 16, length: length16ths / 16 }
      : undefined;
    const base = {
      ...withoutBlankOverride(withoutScoreOverride(inputs)),
      scoreNote: draft.note,
      ...(blankOverride ? { blankOverride } : {}),
    };
    if (asWorkedOut) {
      onSave(base);
      return;
    }
    const scoreOverride: BoxScoreOverride = {
      mill: mill.map((s) => s / 16),
      cross: cross.map((s) => s / 16),
      reverse,
    };
    onSave({ ...base, scoreOverride });
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Scores and sheet size</DialogTitle>
        <DialogDescription>
          Starts from the scores and blank worked out from the sizes. Saved changes stay on the
          quote in place of them, and go on the sheet order and the item it becomes.
        </DialogDescription>
      </DialogHeader>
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
            <div className="grid gap-2">
              <Label htmlFor={`${id}-width`}>Blank width (in)</Label>
              <Input
                reads="size"
                id={`${id}-width`}
                value={draft.width}
                inputMode="decimal"
                readOnly={locked}
                aria-invalid={(!locked && !!sizeError && !(width16ths > 0)) || undefined}
                onChange={(e) => setDraft({ ...draft, width: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-length`}>Blank length (in)</Label>
              <Input
                reads="size"
                id={`${id}-length`}
                value={draft.length}
                inputMode="decimal"
                readOnly={locked}
                aria-invalid={(!locked && !!sizeError && !(length16ths > 0)) || undefined}
                onChange={(e) => setDraft({ ...draft, length: e.target.value })}
              />
            </div>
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
            onChange={(mill) => setDraft({ ...draft, mill })}
            blank16ths={width16ths}
            blankLabel="blank width"
            error={millError}
          />
          <ScoreListEditor
            id="quote-cross-scores"
            label="Cross scores"
            description="Along the blank length, glue tab first."
            rows={draft.cross}
            onChange={(cross) => setDraft({ ...draft, cross })}
            blank16ths={length16ths}
            blankLabel="blank length"
            error={crossError}
          />
          <div className="sm:col-span-2">
            <ReverseScorePicker
              id="quote-reverse-scores"
              rows={draft.cross}
              lines={draft.reverse}
              onChange={(reverse) => setDraft({ ...draft, reverse })}
            />
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor={`${id}-note`}>Score notes</Label>
            <Textarea
              id={`${id}-note`}
              value={draft.note}
              placeholder="e.g. depth scores at 10 and 12"
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
            <p className="text-muted-foreground text-xs">
              For the sheet supplier and the job, at no charge.
            </p>
          </div>
        </div>
      </div>
      <DialogFooter className="gap-2 sm:justify-between">
        <Button
          type="button"
          variant="outline"
          onClick={() => setDraft({ ...draft, ...scoresOf(worked) })}
        >
          <RotateCcwIcon />
          Use worked-out scores
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={save}
            disabled={!!millError || !!crossError || !!sizeError}
          >
            Save scores
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/** "Edit scores…": opens the score editor, for a box whose scores are worked out. */
export function EditScoresButton({
  inputs,
  onChange,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly onChange: (next: BoxesInputs) => void;
  readonly ctx: QuotingContext;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto gap-1 p-0 text-xs leading-4 [&_svg:not([class*='size-'])]:size-3.5"
        onClick={() => setOpen(true)}
      >
        <PencilRulerIcon />
        Edit scores…
      </Button>
      <ScoreEditorDialog
        open={open}
        onOpenChange={setOpen}
        inputs={inputs}
        onChange={onChange}
        ctx={ctx}
      />
    </>
  );
}
