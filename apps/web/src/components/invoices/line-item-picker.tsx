import type { ReferenceCode, StockPart } from "@rl-one/domain";
import { CheckIcon, ChevronsUpDownIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { PartNo } from "@/components/stock/part-no";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** What a manual invoice line bills: one of the customer's parts, a charge item, or neither. */
export type LineItem =
  | { readonly kind: "part"; readonly id: number }
  | { readonly kind: "charge"; readonly code: string }
  | null;

/**
 * Picks what a manual invoice line bills: a charge item (Setup > Codes), one of the customer's
 * own parts, or a stock item any customer buys, in that order and grouped. The list opens wider
 * than the cell so part numbers and descriptions can be read.
 */
export function LineItemPicker({
  id,
  customerCode,
  parts,
  charges,
  value,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string;
  readonly parts: ReadonlyArray<StockPart>;
  readonly charges: ReadonlyArray<ReferenceCode>;
  readonly value: LineItem;
  readonly onChange: (item: LineItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const own = parts.filter((p) => p.customerCode === customerCode);
  const stock = parts.filter((p) => p.customerCode !== customerCode);
  const part = value?.kind === "part" ? parts.find((p) => p.id === value.id) : undefined;
  const charge = value?.kind === "charge" ? charges.find((c) => c.code === value.code) : undefined;
  const pick = (item: LineItem) => {
    // Neither, as it was: what is typed on the line stays as it is.
    if (item !== null || value !== null) onChange(item);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-8 w-full justify-between px-2.5 py-1 font-normal"
        >
          {part ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <PartNo partNo={part.partNo} inline />
              <span className="text-muted-foreground truncate text-sm">{part.description}</span>
            </span>
          ) : charge ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="font-mono text-xs">{charge.code}</span>
              <span className="text-muted-foreground truncate text-sm">{charge.description}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">Part or charge</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(34rem,calc(100vw-2rem))] min-w-(--radix-popover-trigger-width) p-0"
        align="start"
      >
        <Command>
          <CommandInput placeholder="Search part no., charge or description…" />
          <CommandList className="max-h-80">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            {/* First, so pressing Enter through the line picks neither. */}
            <CommandGroup>
              <CommandItem value="__clear" onSelect={() => pick(null)}>
                <XIcon className="size-4" />
                <span className="text-muted-foreground">Neither: type the line</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            {charges.length > 0 && (
              <CommandGroup heading="Charge items">
                {charges.map((c) => (
                  <CommandItem
                    key={c.code}
                    value={`charge ${c.code} ${c.description}`}
                    onSelect={() => pick({ kind: "charge", code: c.code })}
                  >
                    <CheckIcon
                      className={cn(
                        "size-4",
                        value?.kind === "charge" && value.code === c.code
                          ? "opacity-100"
                          : "opacity-0",
                      )}
                    />
                    <span className="font-mono text-xs">{c.code}</span>
                    <span className="truncate">{c.description}</span>
                    <span className="text-muted-foreground ml-auto text-xs whitespace-nowrap tabular">
                      {typeof c.attributes.price === "number"
                        ? formatMoney(c.attributes.price)
                        : ""}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <PartGroup heading="This customer's parts" parts={own} value={value} pick={pick} />
            <PartGroup heading="Stock items" parts={stock} value={value} pick={pick} />
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function PartGroup({
  heading,
  parts,
  value,
  pick,
}: {
  readonly heading: string;
  readonly parts: ReadonlyArray<StockPart>;
  readonly value: LineItem;
  readonly pick: (item: LineItem) => void;
}) {
  if (parts.length === 0) return null;
  return (
    <CommandGroup heading={heading}>
      {parts.map((p) => (
        <CommandItem
          key={p.id}
          value={`${p.partNo} ${p.description}`}
          onSelect={() => pick({ kind: "part", id: p.id })}
        >
          <CheckIcon
            className={cn(
              "size-4",
              value?.kind === "part" && value.id === p.id ? "opacity-100" : "opacity-0",
            )}
          />
          <PartNo partNo={p.partNo} inline />
          <span className="text-muted-foreground truncate">{p.description}</span>
          <span className="text-muted-foreground ml-auto text-xs whitespace-nowrap tabular">
            {formatNumber(p.physical)}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
