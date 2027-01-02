import { isSizeSearched, sizeSearch } from "@rl-one/domain";
import { defaultFilter } from "cmdk";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatNumber } from "@/lib/format";
import { boardSheetOf, describePart, type NamedPart, parseBoardPartNo } from "@/lib/units";
import { cn } from "@/lib/utils";
import { PartNo } from "./part-no";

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
  const [open, setOpen] = useState(startOpen);
  const selected = parts.find((r) => r.id === value);
  const bySearchValue = useMemo(() => new Map(parts.map((p) => [searchValue(p), p])), [parts]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <PartName part={selected} />
              <span
                className="text-muted-foreground truncate text-sm"
                title={descriptionOf(selected) || undefined}
              >
                {descriptionOf(selected)}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
        <Command
          picked={selected && searchValue(selected)}
          filter={(itemValue, search) => {
            const part = bySearchValue.get(itemValue);
            return part ? searchScore(part, search) : defaultFilter(itemValue, search);
          }}
        >
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {parts.map((r) => (
                <CommandItem
                  key={r.id}
                  value={searchValue(r)}
                  onSelect={() => {
                    if (r.id !== value) onChange(r.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", r.id === value ? "opacity-100" : "opacity-0")}
                  />
                  {r.detail === undefined ? (
                    <>
                      <PartName part={r} />
                      <span className="text-muted-foreground truncate">{descriptionOf(r)}</span>
                      <PartAside part={r} />
                    </>
                  ) : (
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="shrink-0 whitespace-nowrap">
                          <PartName part={r} />
                        </span>
                        <span className="text-muted-foreground truncate">{descriptionOf(r)}</span>
                      </span>
                      <span className="flex items-baseline gap-2">
                        <span className="text-muted-foreground text-xs tabular">{r.detail}</span>
                        <PartAside part={r} />
                      </span>
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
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
