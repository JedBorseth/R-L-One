import { useAtomValue } from "@effect/atom-react";
import type { OrderItem } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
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
import { useSettled } from "@/hooks/use-settled";
import { formatDate, formatInteger } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { orderItemsQuery } from "@/rpc/order-entry";

const PAGE = 50;

export const itemSize = (item: OrderItem) =>
  sizeInches([item.length16ths, item.width16ths, item.depth16ths]);

/** Marks a stock item: RL's own generic box (a house account item), not the customer's. */
export function StockItemBadge() {
  return <StatusBadge tone="info">Stock item</StatusBadge>;
}

/**
 * "Add line": searches the customer's approved and live specs and the stock items (the house
 * account's, which any customer orders), last ordered first, the customer's own before stock
 * items. A part already on the order says so but can be picked again: the same item on
 * another date is another line, with a job of its own.
 */
export function ItemPicker({
  customerCode,
  taken,
  onPick,
}: {
  readonly customerCode: string;
  /** Part numbers already on the order. */
  readonly taken: ReadonlySet<string>;
  readonly onPick: (item: OrderItem) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <PlusIcon />
          Add line
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(36rem,calc(100vw-2rem))] p-0" align="end">
        {open && (
          <ItemSearch
            customerCode={customerCode}
            taken={taken}
            onPick={(item) => {
              onPick(item);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ItemSearch({
  customerCode,
  taken,
  onPick,
}: {
  readonly customerCode: string;
  readonly taken: ReadonlySet<string>;
  readonly onPick: (item: OrderItem) => void;
}) {
  const [search, setSearch] = useState("");
  const settled = useSettled(search.trim());
  const result = useAtomValue(
    orderItemsQuery({ customerCode, limit: PAGE, ...(settled ? { search: settled } : {}) }),
  );
  const items = AsyncResult.isSuccess(result) ? result.value : [];
  return (
    <Command shouldFilter={false}>
      <CommandInput
        placeholder="Item, part number, their reference or description…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        <CommandEmpty className="px-4">
          {AsyncResult.isFailure(result)
            ? "Couldn't load the items. Check your connection and try again."
            : !AsyncResult.isSuccess(result)
              ? "Loading items…"
              : settled
                ? "No approved or live item matches."
                : "This customer has no approved or live item. Approve one first."}
        </CommandEmpty>
        <CommandGroup>
          {items.map((item) => {
            const used = taken.has(item.partNo);
            return (
              <CommandItem
                key={item.partNo}
                value={item.partNo}
                onSelect={() => onPick(item)}
                className="items-start gap-3 py-2"
              >
                <span className="grid min-w-0 flex-1 gap-0.5 leading-tight">
                  <span className="flex items-center gap-2">
                    <Code>{item.partNo}</Code>
                    {item.stockItem && <StockItemBadge />}
                    {item.kit && <StatusBadge tone="info">Kit</StatusBadge>}
                    {item.boughtIn && <StatusBadge tone="neutral">Bought in</StatusBadge>}
                    {item.customerRef && !item.stockItem && (
                      <span className="text-muted-foreground truncate text-xs">
                        {item.customerRef}
                      </span>
                    )}
                  </span>
                  <span className="truncate">{item.description || "No description"}</span>
                  <span className="text-muted-foreground text-xs">{itemSize(item)}</span>
                </span>
                <span className="text-muted-foreground grid shrink-0 gap-0.5 text-right text-xs tabular">
                  <span>
                    {used
                      ? "On this order"
                      : item.lastOrderedOn
                        ? `Ordered ${formatDate(item.lastOrderedOn)}`
                        : "Not ordered yet"}
                  </span>
                  {item.freeStockQty > 0 && (
                    <span>{formatInteger(item.freeStockQty)} in stock</span>
                  )}
                </span>
              </CommandItem>
            );
          })}
        </CommandGroup>
        {items.length === PAGE && (
          <p className="text-muted-foreground border-t px-3 py-2 text-xs">
            The first {PAGE}, last ordered first. Type to find the others.
          </p>
        )}
      </CommandList>
    </Command>
  );
}
