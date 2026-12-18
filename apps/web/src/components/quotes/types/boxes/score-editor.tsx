import {
  type BoxesInputs,
  type BoxScoreOverride,
  boxesRates,
  boxGeometry,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import { PencilRulerIcon, RotateCcwIcon } from "lucide-react";
import { useId, useState } from "react";
import {
  BlankDrawing,
  parseScoreRows,
  partsOf,
  ReverseScorePicker,
  reverseLinesWithin,
  ScoreListEditor,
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * The quote's score editor (Trello card 50): Edit item's score editor in a dialog, starting
 * from the scores in use (set by hand, else worked out from the sizes). Saving keeps them on
 * the quote as `scoreOverride`; scores that match the worked-out ones, with no reverse scores,
 * save as none, so they follow the sizes again.
 */

const to16ths = (inches: ReadonlyArray<number>) => inches.map((x) => Math.round(x * 16));
const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The inputs with the scores following the sizes again. */
export const withoutScoreOverride = (inputs: BoxesInputs): BoxesInputs => {
  const { scoreOverride: _dropped, ...rest } = inputs;
  return rest;
};

interface Draft {
  readonly mill: ReadonlyArray<string>;
  readonly cross: ReadonlyArray<string>;
  readonly reverse: ReadonlyArray<number>;
  readonly note: string;
}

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
  const fromLayout = (sl: typeof worked, note: string): Draft => ({
    mill: scoreRows(to16ths(sl?.corrugator ?? [])),
    cross: scoreRows(to16ths(sl?.panels.filter((p) => p > 0) ?? [])),
    reverse: sl?.reverse ?? [],
    note,
  });
  const [draft, setDraft] = useState<Draft>(() => fromLayout(inUse, inputs.scoreNote));
  if (!worked) return null;
  const width16ths = Math.round(worked.width * 16);
  const length16ths = Math.round(worked.length * 16);
  const millError = scoreRowsError(draft.mill);
  const crossError = scoreRowsError(draft.cross);
  const save = () => {
    const mill = parseScoreRows(draft.mill);
    const cross = parseScoreRows(draft.cross);
    if (!mill || !cross) return;
    const reverse = reverseLinesWithin(draft.reverse, draft.cross);
    const asWorkedOut =
      reverse.length === 0 &&
      same(mill, to16ths(worked.corrugator)) &&
      same(cross, to16ths(worked.panels.filter((p) => p > 0)));
    const base = { ...withoutScoreOverride(inputs), scoreNote: draft.note };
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
        <DialogTitle>Scores</DialogTitle>
        <DialogDescription>
          Starts from the scores worked out from the sizes. Saved changes stay on the quote in place
          of them, and go on the sheet order and the item it becomes.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5">
        <BlankDrawing
          width16ths={width16ths}
          length16ths={length16ths}
          mill={partsOf(draft.mill)}
          cross={partsOf(draft.cross)}
        />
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
          onClick={() => setDraft(fromLayout(worked, draft.note))}
        >
          <RotateCcwIcon />
          Use worked-out scores
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={!!millError || !!crossError}>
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
