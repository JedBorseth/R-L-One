import { useAtomValue } from "@effect/atom-react";
import type { DespatchSummary, SalesOrderSummary } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronsUpDownIcon } from "lucide-react";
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
import { useSettled } from "@/hooks/use-settled";
import { formatDate } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { bolSearchQuery, orderBolsQuery } from "@/rpc/despatch";
import { orderSearchQuery } from "@/rpc/orders";

/**
 * An order or a BOL picked by whatever the customer quotes: their PO number, or ours. The lists
 * come from the server, newest first.
 */

interface Row {
  readonly no: number;
  /** After the number: the customer's PO, the customer, the day. */
  readonly detail: string;
}

function NumberPicker({
  id,
  value,
  placeholder,
  searchLabel,
  empty,
  rows,
  loading,
  search,
  onSearch,
  onPick,
  onClear,
}: {
  readonly id: string;
  /** What the box says; null shows the placeholder. */
  readonly value: string | null;
  readonly placeholder: string;
  readonly searchLabel: string;
  readonly empty: string;
  readonly rows: ReadonlyArray<Row>;
  /** The rows aren't yet those of what is typed: none show, so Enter can't pick a wrong one. */
  readonly loading: boolean;
  readonly search: string;
  readonly onSearch: (text: string) => void;
  readonly onPick: (no: number) => void;
  /** Takes the number off again; left out where one is needed. */
  readonly onClear?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  // "None" comes first, so pressing Enter through the form picks nothing. Once something is typed it
  // is gone: Enter would pick it over what was searched for.
  const canClear = onClear !== undefined && search.trim() === "";
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) onSearch("");
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between px-3 font-normal"
        >
          <span className={value === null ? "text-muted-foreground truncate" : "truncate"}>
            {value ?? placeholder}
          </span>
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchLabel} value={search} onValueChange={onSearch} />
          <CommandList>
            <CommandEmpty>{loading ? "Looking…" : empty}</CommandEmpty>
            <CommandGroup>
              {canClear && (
                <CommandItem
                  value="__none"
                  onSelect={() => {
                    if (value !== null) onClear();
                    setOpen(false);
                  }}
                >
                  <span className="text-muted-foreground">None</span>
                </CommandItem>
              )}
              {(loading ? [] : rows).map((row) => (
                <CommandItem
                  key={row.no}
                  value={String(row.no)}
                  onSelect={() => {
                    onPick(row.no);
                    setOpen(false);
                  }}
                >
                  <span className="font-mono">{row.no}</span>
                  <span className="text-muted-foreground truncate">{row.detail}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Joined with a dot, without the empty ones. */
const words = (parts: ReadonlyArray<string>) => parts.filter(Boolean).join(" · ");

/** One of the customer's orders, or of anybody's while no customer is picked. */
export function OrderPicker({
  id,
  customerCode,
  value,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string | null;
  readonly value: number | null;
  /** The order picked, with whose it is; null takes it off. */
  readonly onChange: (order: SalesOrderSummary | null) => void;
}) {
  const [search, setSearch] = useState("");
  const settled = useSettled(search.trim());
  const result = useAtomValue(orderSearchQuery(customerCode, settled));
  const found = AsyncResult.isSuccess(result) ? result.value.rows : [];
  return (
    <NumberPicker
      id={id}
      value={value === null ? null : `Order ${value}`}
      placeholder="Optional"
      searchLabel="Their PO, or our order number…"
      empty="No order matches."
      loading={settled !== search.trim() || !AsyncResult.isSuccess(result)}
      rows={found.map((o) => ({
        no: o.orderNo,
        detail: words([
          o.customerPo && `PO ${o.customerPo}`,
          customerCode === null ? o.customerName : "",
          formatDate(o.orderDate),
        ]),
      }))}
      search={search}
      onSearch={setSearch}
      onPick={(no) => onChange(found.find((o) => o.orderNo === no) ?? null)}
      onClear={() => onChange(null)}
    />
  );
}

const rowsOf = <E,>(
  result: AsyncResult.AsyncResult<{ readonly rows: ReadonlyArray<DespatchSummary> } | null, E>,
): ReadonlyArray<DespatchSummary> =>
  AsyncResult.isSuccess(result) ? (result.value?.rows ?? []) : [];

/** A BOL that has shipped, by its number, its order's or the customer's PO. */
export function BolPicker({
  id,
  customerCode,
  orderNo,
  value,
  onChange,
}: {
  readonly id: string;
  readonly customerCode?: string | undefined;
  /** Lists the BOLs of this order until something is typed. */
  readonly orderNo?: number | undefined;
  readonly value: number | null;
  readonly onChange: (despatchNo: number) => void;
}) {
  const [search, setSearch] = useState("");
  const settled = useSettled(search.trim());
  const typedOrder = settled === "" ? orderNo : /^\d+$/.test(settled) ? Number(settled) : undefined;
  const byText = useAtomValue(
    queryIf(settled !== "" || orderNo === undefined, () => bolSearchQuery(customerCode, settled)),
  );
  const byOrder = useAtomValue(
    queryIf(typedOrder !== undefined, () => orderBolsQuery(typedOrder!, customerCode)),
  );
  const seen = new Set<number>();
  const found = [...rowsOf(byText), ...rowsOf(byOrder)].filter(
    (d) => !seen.has(d.despatchNo) && seen.add(d.despatchNo),
  );
  return (
    <NumberPicker
      id={id}
      value={value === null ? null : `BOL ${value}`}
      placeholder="Pick the BOL"
      searchLabel="BOL, order number or their PO…"
      empty="No shipped BOL matches."
      loading={
        settled !== search.trim() ||
        !AsyncResult.isSuccess(byText) ||
        !AsyncResult.isSuccess(byOrder)
      }
      rows={found.map((d) => ({
        no: d.despatchNo,
        detail: words([
          d.customerPos.length > 0 ? `PO ${d.customerPos.join(", ")}` : "",
          customerCode === undefined ? d.customerName : "",
          formatDate(d.despatchDate),
        ]),
      }))}
      search={search}
      onSearch={setSearch}
      onPick={onChange}
    />
  );
}
