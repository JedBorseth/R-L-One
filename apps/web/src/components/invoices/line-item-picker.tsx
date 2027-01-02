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
import { bestFirst } from "@/lib/best-match";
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
        <LineItemList
          customerCode={customerCode}
          parts={parts}
          charges={charges}
          value={value}
          pick={pick}
        />
      </PopoverContent>
    </Popover>
  );
}

/** One thing to pick, and what it is looked for by. */
type Choice =
  | { readonly kind: "charge"; readonly charge: ReferenceCode }
  | { readonly kind: "part"; readonly part: StockPart };

const searchTexts = (choice: Choice) =>
  choice.kind === "charge"
    ? [choice.charge.code, choice.charge.description]
    : [choice.part.partNo, choice.part.description];

/** The open list: in its groups until something is typed. What is typed goes when it closes. */
function LineItemList({
  customerCode,
  parts,
  charges,
  value,
  pick,
}: {
  readonly customerCode: string;
  readonly parts: ReadonlyArray<StockPart>;
  readonly charges: ReadonlyArray<ReferenceCode>;
  readonly value: LineItem;
  readonly pick: (item: LineItem) => void;
}) {
  const [search, setSearch] = useState("");
  const asParts = (list: ReadonlyArray<StockPart>) =>
    list.map((part): Choice => ({ kind: "part", part }));
  const groups = [
    {
      heading: "Charge items",
      choices: charges.map((charge): Choice => ({ kind: "charge", charge })),
    },
    {
      heading: "This customer's parts",
      choices: asParts(parts.filter((p) => p.customerCode === customerCode)),
    },
    {
      heading: "Stock items",
      choices: asParts(parts.filter((p) => p.customerCode !== customerCode)),
    },
  ];
  const row = (choice: Choice) =>
    choice.kind === "charge" ? (
      <ChargeRow
        key={`charge ${choice.charge.code}`}
        charge={choice.charge}
        value={value}
        pick={pick}
      />
    ) : (
      <PartRow key={`part ${choice.part.id}`} part={choice.part} value={value} pick={pick} />
    );
  return (
    <Command shouldFilter={false}>
      <CommandInput
        placeholder="Search part no., charge or description…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList className="max-h-80">
        <CommandEmpty>Nothing matches.</CommandEmpty>
        {search.trim() !== "" ? (
          <CommandGroup>
            {bestFirst(
              groups.flatMap((g) => g.choices),
              search,
              searchTexts,
            ).map(row)}
          </CommandGroup>
        ) : (
          <>
            {/* First, so pressing Enter through the line picks neither. */}
            <CommandGroup>
              <CommandItem value="neither" onSelect={() => pick(null)}>
                <XIcon className="size-4" />
                <span className="text-muted-foreground">Neither: type the line</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            {groups.map(
              (g) =>
                g.choices.length > 0 && (
                  <CommandGroup key={g.heading} heading={g.heading}>
                    {g.choices.map(row)}
                  </CommandGroup>
                ),
            )}
          </>
        )}
      </CommandList>
    </Command>
  );
}

function ChargeRow({
  charge: c,
  value,
  pick,
}: {
  readonly charge: ReferenceCode;
  readonly value: LineItem;
  readonly pick: (item: LineItem) => void;
}) {
  return (
    <CommandItem value={`charge ${c.code}`} onSelect={() => pick({ kind: "charge", code: c.code })}>
      <CheckIcon
        className={cn(
          "size-4",
          value?.kind === "charge" && value.code === c.code ? "opacity-100" : "opacity-0",
        )}
      />
      <span className="font-mono text-xs">{c.code}</span>
      <span className="truncate">{c.description}</span>
      <span className="text-muted-foreground ml-auto text-xs whitespace-nowrap tabular">
        {typeof c.attributes.price === "number" ? formatMoney(c.attributes.price) : ""}
      </span>
    </CommandItem>
  );
}

function PartRow({
  part: p,
  value,
  pick,
}: {
  readonly part: StockPart;
  readonly value: LineItem;
  readonly pick: (item: LineItem) => void;
}) {
  return (
    <CommandItem value={`part ${p.id}`} onSelect={() => pick({ kind: "part", id: p.id })}>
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
  );
}
