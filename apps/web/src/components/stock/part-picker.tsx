import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useState } from "react";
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
import { cn } from "@/lib/utils";
import { PartNo } from "./part-no";

/** What the picker shows of a part. */
export interface PickablePart {
  readonly id: number;
  readonly partNo: string;
  readonly description: string;
  /** Stock on hand, shown at the right; or `note` there instead. */
  readonly physical?: number;
  readonly note?: string;
  /** A second line under the part in the list. */
  readonly detail?: string;
}

/** A searchable part chooser. */
export function PartPicker({
  id,
  parts,
  value,
  onChange,
  placeholder = "Choose a part…",
  searchPlaceholder = "Search part no. or description…",
  emptyText = "No parts match.",
}: {
  readonly id: string;
  readonly parts: ReadonlyArray<PickablePart>;
  readonly value: number;
  readonly onChange: (id: number) => void;
  readonly placeholder?: string;
  readonly searchPlaceholder?: string;
  readonly emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = parts.find((r) => r.id === value);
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
              <PartNo partNo={selected.partNo} inline />
              <span className="text-muted-foreground truncate text-sm">{selected.description}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {parts.map((r) => (
                <CommandItem
                  key={r.id}
                  value={`${r.partNo} ${r.description}`}
                  onSelect={() => {
                    onChange(r.id);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", r.id === value ? "opacity-100" : "opacity-0")}
                  />
                  {r.detail === undefined ? (
                    <>
                      <PartNo partNo={r.partNo} inline />
                      <span className="text-muted-foreground truncate">{r.description}</span>
                      <PartAside part={r} />
                    </>
                  ) : (
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="shrink-0 whitespace-nowrap">
                          <PartNo partNo={r.partNo} inline />
                        </span>
                        <span className="text-muted-foreground truncate">{r.description}</span>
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

/** The stock or note at the right of a part in the list. */
function PartAside({ part }: { readonly part: PickablePart }) {
  return (
    <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular">
      {part.note ?? (part.physical === undefined ? "" : formatNumber(part.physical))}
    </span>
  );
}
