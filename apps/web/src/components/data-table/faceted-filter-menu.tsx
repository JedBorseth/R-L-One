import { CheckIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import type { FacetOption } from "./features";

/**
 * The choices inside a faceted filter's popover. It lives in its own module, loaded the
 * first time a filter opens, so cmdk is not part of every page that shows a table.
 */
export default function FacetedFilterMenu({
  title,
  choices,
  selected,
  counts,
  onToggle,
  onClear,
}: {
  readonly title: string;
  readonly choices: ReadonlyArray<FacetOption>;
  readonly selected: ReadonlySet<string>;
  /** Rows per option; left out for a list the server filters, whose rows are not all here. */
  readonly counts: Map<unknown, number> | undefined;
  readonly onToggle: (value: string) => void;
  readonly onClear: () => void;
}) {
  return (
    <Command>
      <CommandInput placeholder={title} />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup>
          {choices.map((option) => {
            const isSelected = selected.has(option.value);
            const Icon = option.icon;
            return (
              // Named by `value`, not by its text: cmdk reads the text off the row once it is
              // drawn, and draws no row that arrives while something is typed. Choices that
              // loaded after the first key (a list's customers) then never showed.
              <CommandItem
                key={option.value}
                value={option.label}
                onSelect={() => onToggle(option.value)}
              >
                <div
                  className={cn(
                    "flex size-4 items-center justify-center rounded-[4px] border",
                    isSelected
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-input [&_svg]:invisible",
                  )}
                >
                  <CheckIcon className="text-primary-foreground size-3" />
                </div>
                {Icon && <Icon className="text-muted-foreground size-4" />}
                <span>{option.label}</span>
                {counts && (
                  <span className="text-muted-foreground ml-auto font-mono text-xs tabular">
                    {counts.get(option.value) ?? 0}
                  </span>
                )}
              </CommandItem>
            );
          })}
        </CommandGroup>
        {selected.size > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem onSelect={onClear} className="justify-center text-center">
                Clear filters
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  );
}
