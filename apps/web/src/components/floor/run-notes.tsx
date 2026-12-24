import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ItemRunNote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { NotebookPenIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  addItemRunNoteAtom,
  deleteItemRunNoteAtom,
  itemRunNotesKey,
  itemRunNotesQuery,
  updateItemRunNoteAtom,
} from "@/rpc/floor";
import { lastKnown } from "./live";
import { Alert, bigButton, card, FloorDialog } from "./touch";

/**
 * Notes for next time (Trello card 102): what came up on this item that the next run should
 * know, saved on the item for this machine or for every machine. This machine's and the whole
 * item's show first; other machines' are a press away. Who wrote a note, or the office, puts it
 * right or removes it. A change to the box itself (a size, a score) is the office's to make on
 * the item: say so in a note and tell them.
 */
export function RunNotes({
  specNo,
  machineCode,
  woNo,
  operatorCode,
}: {
  readonly specNo: string;
  /** The machine the step runs on. */
  readonly machineCode: string;
  readonly woNo: number;
  /** The operator picked on the tablet, for a note from an account linked to none. */
  readonly operatorCode: string | null;
}) {
  const atom = useMemo(() => itemRunNotesQuery(specNo), [specNo]);
  const notes = lastKnown(useAtomValue(atom))?.value ?? [];
  const { canCall } = useAccess();
  const [writing, setWriting] = useState<ItemRunNote | "new" | null>(null);
  const [others, setOthers] = useState(false);
  const here = notes.filter((n) => n.machineCode === null || n.machineCode === machineCode);
  const elsewhere = notes.filter((n) => n.machineCode !== null && n.machineCode !== machineCode);
  return (
    <section aria-label="Notes for next time" className={cn(card, "space-y-3 p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-xl font-semibold">
          <NotebookPenIcon className="size-6" />
          Notes for next time
        </h3>
        {canCall("addItemRunNote") && (
          <Button
            variant="outline"
            className={cn(bigButton, "h-14 px-5")}
            onClick={() => setWriting("new")}
          >
            <PlusIcon />
            Add a note
          </Button>
        )}
      </div>
      {here.length === 0 && (
        <p className="text-muted-foreground text-lg">
          No notes on this item for {machineCode} yet. Add one for whoever runs it next.
        </p>
      )}
      <NoteList notes={here} onEdit={setWriting} />
      {elsewhere.length > 0 &&
        (others ? (
          <>
            <h4 className="text-muted-foreground pt-1 text-lg font-semibold">On other machines</h4>
            <NoteList notes={elsewhere} onEdit={setWriting} />
          </>
        ) : (
          <Button variant="ghost" className="h-12 text-lg" onClick={() => setOthers(true)}>
            {elsewhere.length} {elsewhere.length === 1 ? "note" : "notes"} for other machines
          </Button>
        ))}
      {writing !== null && (
        <NoteDialog
          note={writing === "new" ? null : writing}
          specNo={specNo}
          machineCode={machineCode}
          woNo={woNo}
          operatorCode={operatorCode}
          onClose={() => setWriting(null)}
        />
      )}
    </section>
  );
}

function NoteList({
  notes,
  onEdit,
}: {
  readonly notes: ReadonlyArray<ItemRunNote>;
  readonly onEdit: (note: ItemRunNote) => void;
}) {
  if (notes.length === 0) return null;
  return (
    <ul className="space-y-2">
      {notes.map((n) => (
        <li
          key={n.id}
          data-testid="run-note"
          className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-xl p-4"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xl font-medium whitespace-pre-wrap">{n.note}</p>
            <p className="text-base opacity-80">
              {n.machineCode ? `On ${n.machineCode}` : "Every machine"} ·{" "}
              {n.operatorName ?? n.writtenBy}
              {n.operatorName && n.operatorName !== n.writtenBy && ` (${n.writtenBy})`} ·{" "}
              {dateTime(n.writtenAt)}
              {n.woNo !== null && ` · job ${n.woNo}`}
              {n.updatedAt && ` · changed by ${n.updatedBy ?? "someone"} ${dateTime(n.updatedAt)}`}
            </p>
          </div>
          {n.canChange && (
            <Button
              variant="outline"
              className="bg-card size-14 shrink-0 rounded-xl"
              aria-label="Change or remove the note"
              onClick={() => onEdit(n)}
            >
              <PencilIcon className="size-6" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function NoteDialog({
  note,
  specNo,
  machineCode,
  woNo,
  operatorCode,
  onClose,
}: {
  readonly note: ItemRunNote | null;
  readonly specNo: string;
  readonly machineCode: string;
  readonly woNo: number;
  readonly operatorCode: string | null;
  readonly onClose: () => void;
}) {
  const add = useAtomSet(addItemRunNoteAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateItemRunNoteAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteItemRunNoteAtom, { mode: "promiseExit" });
  const [text, setText] = useState(note?.note ?? "");
  const [everyMachine, setEveryMachine] = useState(note ? note.machineCode === null : false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = [itemRunNotesKey];
  const run = async (call: () => Promise<Exit.Exit<unknown, unknown>>) => {
    setBusy(true);
    setError(null);
    const exit = await call();
    setBusy(false);
    if (Exit.isFailure(exit)) setError(describeFailure(exit));
    else onClose();
  };
  const trimmed = text.trim();
  return (
    <FloorDialog
      title={note ? "Change the note" : "A note for next time"}
      description={`On item ${specNo}. Changes to the box itself (a size, a score) go to the office to fix on the item.`}
      onClose={onClose}
      dirty={text !== (note?.note ?? "")}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed === "" || busy) return;
          void run(() =>
            note
              ? update({ payload: { id: note.id, note: trimmed }, reactivityKeys: keys })
              : add({
                  payload: {
                    specNo,
                    note: trimmed,
                    woNo,
                    ...(everyMachine ? {} : { machineCode }),
                    ...(operatorCode ? { operatorCode } : {}),
                  },
                  reactivityKeys: keys,
                }),
          );
        }}
      >
        <Textarea
          aria-label="Note"
          value={text}
          maxLength={1000}
          rows={4}
          autoFocus
          className="text-xl select-text"
          placeholder="What should the next run know? (set-up, speed, what went wrong)"
          onChange={(event) => setText(event.target.value)}
        />
        {!note && (
          <fieldset aria-label="Which machine" className="grid grid-cols-2 gap-3">
            {[
              { value: false, label: `${machineCode} only` },
              { value: true, label: "Every machine" },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={everyMachine === option.value}
                onClick={() => setEveryMachine(option.value)}
                className={cn(
                  "min-h-16 rounded-xl border-2 px-4 text-lg font-semibold",
                  everyMachine === option.value ? "border-primary bg-muted" : "border-border",
                )}
              >
                {option.label}
              </button>
            ))}
          </fieldset>
        )}
        {error && <Alert>{error}</Alert>}
        <div className="grid grid-cols-2 gap-3">
          {note ? (
            <Button
              type="button"
              variant="destructive"
              className={bigButton}
              disabled={busy}
              onClick={() =>
                void run(() => remove({ payload: { id: note.id }, reactivityKeys: keys }))
              }
            >
              <Trash2Icon />
              Remove
            </Button>
          ) : (
            <Button type="button" variant="outline" className={bigButton} onClick={onClose}>
              Cancel
            </Button>
          )}
          <Button type="submit" className={bigButton} disabled={trimmed === "" || busy}>
            Save note
          </Button>
        </div>
      </form>
    </FloorDialog>
  );
}
