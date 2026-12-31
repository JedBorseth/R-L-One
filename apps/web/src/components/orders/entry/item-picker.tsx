import { useAtomValue } from "@effect/atom-react";
import type { OrderItem } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Command as CommandPrimitive, useCommandState } from "cmdk";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ExternalLinkIcon } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { SpecStatusBadge } from "@/components/specs/spec-format";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { useCountEmptySearch } from "@/lib/analytics";
import { formatDate, formatInteger } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { orderItemsQuery, unapprovedItemsQuery } from "@/rpc/order-entry";

import type { PendingItem } from "./use-entry-lines";

const PAGE = 50;

export const itemSize = (item: OrderItem) =>
  sizeInches([item.length16ths, item.width16ths, item.depth16ths]);

/** Marks a stock item: RL's own generic box (a house account item), not the customer's. */
export function StockItemBadge() {
  return <StatusBadge tone="info">Stock item</StatusBadge>;
}

/**
 * The item box of a line being typed: searches the customer's approved and live specs and the
 * stock items (the house account's, which any customer orders), last ordered first, the
 * customer's own before stock items. A part already on the order says so but can be picked again:
 * the same item on another date is another line, with a job of its own. Matches with no approved
 * version are listed below: to open and approve, or, for someone who can't approve them, to keep on
 * a line of their own while they ask for it (`WaitingLineRow`).
 */
export function ItemBox({
  customerCode,
  orderNo,
  taken,
  focus,
  invalid,
  onPick,
  onWait,
}: {
  readonly customerCode: string;
  /** The saved order the line is for; none on a new one. */
  readonly orderNo?: number | undefined;
  /** Part numbers already on the order. */
  readonly taken: ReadonlySet<string>;
  /** Counts the presses of "Add line": each puts the cursor here with the items listed. */
  readonly focus: number;
  readonly invalid: boolean;
  readonly onPick: (item: OrderItem) => void;
  /** Where a line can wait for approval; without it, an item opens on its page, to ask there. */
  readonly onWait?: ((item: PendingItem) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus === 0) return;
    input.current?.focus();
    // After the click on "Add line" is over: to a list already open, it is a click outside.
    const timer = setTimeout(() => setOpen(true));
    return () => clearTimeout(timer);
  }, [focus]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Command label="Item" shouldFilter={false} className="h-auto overflow-visible bg-transparent">
        <PopoverAnchor asChild>
          <div>
            <ItemBoxInput
              ref={input}
              open={open}
              invalid={invalid}
              value={search}
              onValueChange={(text) => {
                setSearch(text);
                setOpen(true);
              }}
              onOpen={() => setOpen(true)}
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          className="w-[min(36rem,calc(100vw-2rem))] p-0"
          align="start"
          // The box keeps the focus: the list is worked from it.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (input.current?.contains(e.target as Node)) e.preventDefault();
          }}
        >
          <ItemList
            customerCode={customerCode}
            orderNo={orderNo}
            taken={taken}
            search={search}
            onPick={(item) => {
              setOpen(false);
              onPick(item);
            }}
            onWait={
              onWait &&
              ((item) => {
                setOpen(false);
                setSearch("");
                onWait(item);
              })
            }
          />
        </PopoverContent>
      </Command>
    </Popover>
  );
}

function ItemBoxInput({
  ref,
  open,
  invalid,
  value,
  onValueChange,
  onOpen,
}: {
  readonly ref: RefObject<HTMLInputElement | null>;
  readonly open: boolean;
  readonly invalid: boolean;
  readonly value: string;
  readonly onValueChange: (text: string) => void;
  readonly onOpen: () => void;
}) {
  const highlighted = useCommandState((state) => state.value);
  // cmdk calls its box expanded whatever its list does, and says which row is highlighted only
  // once the arrow keys move it.
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.setAttribute("aria-expanded", String(open));
    const row =
      open && highlighted
        ? document
            .getElementById(input.getAttribute("aria-controls") ?? "")
            ?.querySelector('[cmdk-item][aria-selected="true"]')
        : null;
    if (row) input.setAttribute("aria-activedescendant", row.id);
    else input.removeAttribute("aria-activedescendant");
  }, [ref, open, highlighted]);
  return (
    <CommandPrimitive.Input
      ref={ref}
      asChild
      value={value}
      onValueChange={onValueChange}
      placeholder="Item, part number, their reference or description…"
      aria-invalid={invalid || undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" || open) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <Input />
    </CommandPrimitive.Input>
  );
}

function ItemList({
  customerCode,
  orderNo,
  taken,
  search,
  onPick,
  onWait,
}: {
  readonly customerCode: string;
  readonly orderNo: number | undefined;
  readonly taken: ReadonlySet<string>;
  readonly search: string;
  readonly onPick: (item: OrderItem) => void;
  readonly onWait: ((item: PendingItem) => void) | undefined;
}) {
  const settled = useSettled(search.trim());
  const result = useAtomValue(
    orderItemsQuery({
      customerCode,
      limit: PAGE,
      ...(settled ? { search: settled } : {}),
      ...(orderNo === undefined ? {} : { orderNo }),
    }),
  );
  const items = AsyncResult.isSuccess(result) ? result.value : [];
  const { can, canCall } = useAccess();
  const canSeeItems = canCall("pageSpecs");
  const canApprove = can("quotes.approve");
  const waitingResult = useAtomValue(
    queryIf(canSeeItems && settled !== "", () => unapprovedItemsQuery(customerCode, settled)),
  );
  // One listed above has an older version that can be ordered. A full page may be hiding one
  // of those, so say nothing until the search is narrower.
  const waiting =
    AsyncResult.isSuccess(result) && AsyncResult.isSuccess(waitingResult) && items.length < PAGE
      ? (waitingResult.value?.rows ?? []).filter(
          (spec) => !items.some((item) => item.specNo === spec.specNo),
        )
      : [];
  useCountEmptySearch(
    "order items",
    settled !== "" &&
      AsyncResult.isSuccess(result) &&
      AsyncResult.isSuccess(waitingResult) &&
      items.length + waiting.length === 0,
  );
  return (
    <CommandList>
      <CommandEmpty className="px-4">
        {AsyncResult.isFailure(result)
          ? "Couldn't load the items. Check your connection and try again."
          : !AsyncResult.isSuccess(result)
            ? "Loading items…"
            : settled
              ? "No approved or live item matches."
              : canApprove
                ? "This customer has no approved or live item. Approve one first."
                : "This customer has no approved or live item. Type part of one to ask for its approval."}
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
                {item.freeStockQty > 0 && <span>{formatInteger(item.freeStockQty)} in stock</span>}
              </span>
            </CommandItem>
          );
        })}
      </CommandGroup>
      {waiting.length > 0 && (
        <CommandGroup heading="Not approved yet, so can't be ordered">
          {waiting.map((spec) => (
            <CommandItem
              key={spec.specNo}
              value={`unapproved ${spec.specNo}`}
              // In a tab of its own: the order being typed here isn't saved yet.
              onSelect={() =>
                canApprove || onWait === undefined
                  ? window.open(`/specs/${encodeURIComponent(spec.specNo)}`, "_blank")
                  : onWait({
                      specNo: spec.specNo,
                      number: itemNumber(spec.specNo, spec.versionNo),
                      description: spec.description,
                    })
              }
              className="items-start gap-3 py-2"
            >
              <span className="grid min-w-0 flex-1 gap-0.5 leading-tight">
                <span className="flex items-center gap-2">
                  <Code>{itemNumber(spec.specNo, spec.versionNo)}</Code>
                  <SpecStatusBadge status={spec.status} />
                  {spec.customerRef && (
                    <span className="text-muted-foreground truncate text-xs">
                      {spec.customerRef}
                    </span>
                  )}
                </span>
                <span className="truncate">{spec.description || "No description"}</span>
              </span>
              <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
                {canApprove || onWait === undefined ? (
                  <>
                    {canApprove ? "Open to approve" : "Open to ask for approval"}
                    <ExternalLinkIcon className="size-3.5" aria-hidden />
                  </>
                ) : (
                  "Add, and ask for approval"
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      {items.length === PAGE && (
        <p className="text-muted-foreground border-t px-3 py-2 text-xs">
          The first {PAGE}, last ordered first. Type to find the others.
        </p>
      )}
    </CommandList>
  );
}
