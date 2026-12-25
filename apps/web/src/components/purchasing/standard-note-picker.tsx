import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { standardPoNotesAtom } from "@/rpc/purchasing";

/** `text` after what is already in the notes, on a line of its own. */
export const appendNote = (notes: string, text: string) =>
  notes.trim() === "" ? text : `${notes.trimEnd()}\n${text}`;

/**
 * A standard note worth offering: one with text of its own. An empty block from the old system
 * comes across with its code as its text (`importReferenceCodes`), which is no note.
 */
const hasText = (note: ReferenceCode) =>
  note.description.trim() !== "" && note.description.trim() !== note.code;

/**
 * Copies a standard PO note (Setup, Code tables, Standard PO notes) into a PO's notes, as
 * OrderlineBOX's Std Narr button does. The PO keeps the text, not the note's code. Nothing
 * when there are no notes to offer.
 */
export function StandardNotePicker({ onPick }: { readonly onPick: (text: string) => void }) {
  const notes = AsyncResult.getOrElse(
    useAtomValue(standardPoNotesAtom),
    () => [] as ReadonlyArray<ReferenceCode>,
  ).filter(hasText);
  if (notes.length === 0) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7">
          Add standard note
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-sm">
        {notes.map((note) => (
          <DropdownMenuItem key={note.code} onSelect={() => onPick(note.description.trim())}>
            <span className="font-mono text-xs">{note.code}</span>
            <span className="text-muted-foreground min-w-0 truncate">
              {note.description.trim().split("\n")[0]}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
