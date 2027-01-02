import { isSizeSearched, sizeSearch } from "@rl-one/domain";
import { defaultFilter } from "cmdk";
import { useMemo } from "react";
import { formatNumber } from "@/lib/format";
import { boardSheetOf, describePart, type NamedPart, parseBoardPartNo } from "@/lib/units";
import { PartNo } from "./part-no";
import { PickList } from "./pick-list";

/**
 * What the picker shows of a part. Board reads as its grade and sheet size in inches, not its
 * part number, whose size can be in sixteenths; it takes both from the part's record when the
 * caller passes them (a `StockPart` does), else from the part number.
 */
export interface PickablePart extends NamedPart {
  readonly id: number;
  readonly description: string;
  /** Stock on hand, shown at the right; or `note` there instead. */
  readonly physical?: number;
  readonly note?: string;
  /** A second line under the part in the list. */
  readonly detail?: string;
}

const searchValue = (part: PickablePart) => `${part.partNo} ${part.description}`.trim();

/**
 * How well a part answers a search, 0 for not at all: by part number, description or, for
 * board, its grade and its size as typed ("48 x 96").
 */
const searchScore = (part: PickablePart, search: string): number => {
  const value = searchValue(part);
  const sheet = boardSheetOf(part);
  if (sheet === null) return defaultFilter(value, search);
  const text = `${value} ${describePart(part)}`;
  const size = sizeSearch(search);
  if (size === null || value.toLowerCase().includes(search.trim().toLowerCase())) {
    return defaultFilter(text, search);
  }
  if (!isSizeSearched(size, sheet)) return 0;
  return size.rest === "" ? 1 : defaultFilter(text, size.rest);
};

/** A searchable part chooser. */
export function PartPicker({
  id,
  parts,
  value,
  onChange,
  placeholder = "Choose a part…",
  searchPlaceholder = "Search part no. or description…",
  emptyText = "No parts match.",
  startOpen = false,
}: {
  readonly id: string;
  readonly parts: ReadonlyArray<PickablePart>;
  readonly value: number;
  readonly onChange: (id: number) => void;
  readonly placeholder?: string;
  readonly searchPlaceholder?: string;
  readonly emptyText?: string;
  /** Opens with the cursor in its search: for a line just added, whose part is typed next. */
  readonly startOpen?: boolean;
}) {
  const bySearchValue = useMemo(() => new Map(parts.map((p) => [searchValue(p), p])), [parts]);
  return (
    <PickList
      id={id}
      className="h-auto min-h-9 py-1.5"
      startOpen={startOpen}
      rows={parts}
      picked={parts.find((p) => p.id === value)}
      keyOf={(p) => p.id}
      searchText={searchValue}
      onPick={(p) => onChange(p.id)}
      filter={(itemValue, search) => {
        const part = bySearchValue.get(itemValue);
        return part ? searchScore(part, search) : defaultFilter(itemValue, search);
      }}
      chosen={(p) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <PartName part={p} />
          <span
            className="text-muted-foreground truncate text-sm"
            title={descriptionOf(p) || undefined}
          >
            {descriptionOf(p)}
          </span>
        </span>
      )}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      none={emptyText}
    >
      {(p) => {
        const description = (
          <span className="text-muted-foreground truncate">{descriptionOf(p)}</span>
        );
        return p.detail === undefined ? (
          <>
            <PartName part={p} />
            {description}
            <PartAside part={p} />
          </>
        ) : (
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 whitespace-nowrap">
                <PartName part={p} />
              </span>
              {description}
            </span>
            <span className="flex items-baseline gap-2">
              <span className="text-muted-foreground text-xs tabular">{p.detail}</span>
              <PartAside part={p} />
            </span>
          </span>
        );
      }}
    </PickList>
  );
}

/** Board by its grade and size ("ECT 32 C · 48 × 96 in"), any other part by its number. */
function PartName({ part }: { readonly part: PickablePart }) {
  if (boardSheetOf(part) === null) return <PartNo partNo={part.partNo} inline />;
  return (
    <span className="font-medium whitespace-nowrap tabular" title={part.partNo}>
      {describePart(part)}
    </span>
  );
}

/** A description that only repeats a board's grade and size is left out. */
const descriptionOf = (part: PickablePart) =>
  boardSheetOf(part) !== null && parseBoardPartNo(part.description) !== null
    ? ""
    : part.description;

/** The stock or note at the right of a part in the list. */
function PartAside({ part }: { readonly part: PickablePart }) {
  return (
    <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular">
      {part.note ?? (part.physical === undefined ? "" : formatNumber(part.physical))}
    </span>
  );
}
