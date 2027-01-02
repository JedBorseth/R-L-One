import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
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
import { cn } from "@/lib/utils";

/** A box that opens a list to search and pick one of. */
export function PickList<A>({
  id,
  rows,
  picked,
  keyOf,
  searchText,
  onPick,
  chosen,
  placeholder,
  searchPlaceholder,
  none,
  filter,
  startOpen = false,
  className,
  listClass = "min-w-80",
  children,
}: {
  readonly id: string;
  readonly rows: ReadonlyArray<A>;
  readonly picked: A | undefined;
  readonly keyOf: (row: A) => string | number;
  /** What typing looks through; no two rows have the same. */
  readonly searchText: (row: A) => string;
  readonly onPick: (row: A) => void;
  /** What the box shows of the one picked. */
  readonly chosen: (row: A) => ReactNode;
  readonly placeholder: string;
  readonly searchPlaceholder: string;
  /** Said when nothing matches. */
  readonly none: string;
  readonly filter?: ComponentProps<typeof Command>["filter"];
  readonly startOpen?: boolean;
  readonly className?: string;
  readonly listClass?: string;
  readonly children: (row: A) => ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const isPicked = (row: A) => picked !== undefined && keyOf(row) === keyOf(picked);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between px-3 font-normal", className)}
        >
          {picked === undefined ? (
            <span className="text-muted-foreground">{placeholder}</span>
          ) : (
            chosen(picked)
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn("w-(--radix-popover-trigger-width) p-0", listClass)}
        align="start"
      >
        <Command picked={picked && searchText(picked)} {...(filter && { filter })}>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{none}</CommandEmpty>
            <CommandGroup>
              {rows.map((row) => (
                <CommandItem
                  key={keyOf(row)}
                  value={searchText(row)}
                  onSelect={() => {
                    if (!isPicked(row)) onPick(row);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", isPicked(row) ? "opacity-100" : "opacity-0")}
                  />
                  {children(row)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
