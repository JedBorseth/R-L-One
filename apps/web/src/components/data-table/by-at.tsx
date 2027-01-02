import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Who did something and when, in a table's cell: "Dana · 12/11/26 2:05 p.m.". Where there is no
 * room the name is cut short, and it is the last thing to go before a column does (`data-aside`);
 * the date never is. `lines` puts them under one another, in a cell of more than one line
 * (`manyLines`), where the time may go under the date.
 */
export function ByAt({
  name,
  at,
  lines = false,
}: {
  readonly name: string | null;
  readonly at: Date | null;
  readonly lines?: boolean;
}) {
  return (
    <span className={cn("flex gap-x-1", lines && "flex-col")}>
      <span
        data-aside="last"
        className={cn("truncate", lines && "max-w-32")}
        // The table's own rules would let it go to nothing.
        style={{ minWidth: "3.5rem" }}
      >
        {name ?? "—"}
      </span>{" "}
      <span>
        {!lines && <span data-aside="last">· </span>}
        {dateTime(at)}
      </span>
    </span>
  );
}
