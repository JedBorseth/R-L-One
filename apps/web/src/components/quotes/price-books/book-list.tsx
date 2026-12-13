import type { PriceBook } from "@rl-one/domain";
import { BOARD_STALE_DAYS, boardAgeDays } from "@rl-one/domain/quoting";
import { Code, StatusBadge } from "@/components/app/page";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ageText } from "./draft";

/** The books, one row each: pick one to edit it. */
export function BookList({
  books,
  selected,
  onSelect,
  today,
}: {
  readonly books: ReadonlyArray<PriceBook>;
  readonly selected: string | null;
  readonly onSelect: (code: string) => void;
  readonly today: string;
}) {
  return (
    <ul className="divide-y" aria-label="Price books">
      {books.map((b) => {
        const age = boardAgeDays(b.effectiveDate, today);
        const stale = age != null && age > BOARD_STALE_DAYS;
        const on = b.code === selected;
        return (
          <li key={b.code}>
            <button
              type="button"
              aria-current={on || undefined}
              onClick={() => onSelect(b.code)}
              className={cn(
                "hover:bg-muted/60 flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-left",
                on && "bg-muted",
              )}
            >
              <span className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <span className="block truncate text-sm font-semibold">{b.name}</span>
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                  <Code>{b.code}</Code>
                  <span>
                    {b.supplierCode ? `supplier ${b.supplierCode}` : "no supplier linked"}
                  </span>
                  <span>
                    {b.body.grades.length} grades · {b.body.tiers.length} tiers
                  </span>
                </span>
              </span>
              <span className="text-muted-foreground w-12 text-xs font-medium">{b.currency}</span>
              <span className="w-36 text-sm tabular-nums">
                {formatDate(b.effectiveDate)}
                <span className="text-muted-foreground block text-xs">
                  {ageText(b.effectiveDate, today)}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5 sm:w-40 sm:justify-end">
                {stale && <StatusBadge tone="critical">Stale</StatusBadge>}
                <StatusBadge tone={b.active ? "success" : "neutral"}>
                  {b.active ? "Active" : "Inactive"}
                </StatusBadge>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
