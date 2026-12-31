import type { Quote } from "@rl-one/domain";
import { InfoIcon } from "lucide-react";

/**
 * The board and print the quote request asked for, above what the quote is on: the request only
 * says them in words, so nobody but the estimator can tell whether the quote answers it.
 */
export function AskedFor({
  asked,
  board,
}: {
  readonly asked: Quote["asked"];
  /** What the quote is priced on; null for a type with no board, or when it is not known. */
  readonly board: string | null;
}) {
  if (asked === null) return null;
  return (
    <p
      role="note"
      aria-label="Asked for"
      className="bg-info-soft text-info-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
    >
      <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        Asked for{" "}
        {asked.board !== "" && (
          <>
            board: <b>{asked.board}</b>
            {board !== null && <> (the quote is on {board})</>}
          </>
        )}
        {asked.board !== "" && asked.print !== "" && "; "}
        {asked.print !== "" && (
          <>
            print: <b>{asked.print}</b>
          </>
        )}
      </span>
    </p>
  );
}
