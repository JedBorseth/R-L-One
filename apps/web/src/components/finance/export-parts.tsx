import * as Exit from "effect/Exit";
import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";

/** What the sales and the suppliers' invoice exports share. */

type Answer<A> = Promise<Exit.Exit<A, unknown>>;

/**
 * The lines for a file. With `given` they are noted as given to accounting first and then read
 * again, so a change made in between is in the file or is shown as changed since, never neither;
 * `toCorrect` is how many of the documents changed since an earlier file.
 */
export async function linesForFile<Row, Key>(
  find: () => Answer<ReadonlyArray<Row>>,
  given: {
    readonly keyOf: (row: Row) => Key;
    readonly note: (
      documents: Array<Key>,
    ) => Answer<ReadonlyArray<{ readonly changedSinceExport: boolean }>>;
    readonly readAgain: (documents: Array<Key>) => Answer<ReadonlyArray<Row>>;
  } | null,
) {
  const found = await find();
  if (Exit.isFailure(found)) return { error: describeExit(found) };
  if (!given || found.value.length === 0) return { rows: found.value, toCorrect: 0 };
  const documents = [...new Set(found.value.map(given.keyOf))];
  const noted = await given.note(documents);
  if (Exit.isFailure(noted)) return { error: describeExit(noted) };
  const again = await given.readAgain(documents);
  if (Exit.isFailure(again)) return { error: describeExit(again) };
  return { rows: again.value, toCorrect: noted.value.filter((d) => d.changedSinceExport).length };
}

/** What the message of a finished export says under it: `see` is where the changed ones are listed. */
export const changedSince = (toCorrect: number, document: string, see: string) =>
  toCorrect === 0
    ? {}
    : {
        description: `${toCorrect === 1 ? `One ${document}` : `${formatInteger(toCorrect)} ${document}s`} changed since an earlier file: ${see}`,
      };

/** "Note these as given to accounting", with what that does (`children`). */
export function GivenBox({
  id,
  given,
  onGiven,
  children,
}: {
  readonly id: string;
  readonly given: boolean;
  readonly onGiven: (given: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Checkbox
        id={id}
        checked={given}
        onCheckedChange={(next) => onGiven(next === true)}
        className="mt-0.5"
      />
      <Label htmlFor={id} className="grid gap-0.5 font-normal">
        <span>Note these as given to accounting</span>
        <span className="text-muted-foreground text-xs">{children}</span>
      </Label>
    </div>
  );
}
