import { useAtomValue } from "@effect/atom-react";
import type { DeliveryAddress, DespatchableLine, IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { ListHead, TableFrame } from "@/components/data-table/frozen";
import { deliverToLabel } from "@/components/despatch/model";
import { DateFilter, FilterBar } from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import {
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
} from "@/components/print/print-page";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, qty, todayIso } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { despatchAddressesAtom, despatchKey } from "@/rpc/despatch";

/**
 * Balance list (OrderlineBOX PCKt031): a customer's open order lines due by a date, for one
 * delivery address, with the quantity to despatch against each; the lines ticked print as a
 * list of what goes and what is still owed after it. Print-only: nothing is saved.
 */
const balanceSearch = searchParams({
  customer: string,
  /** "account" for the account's own address, else a delivery address id. */
  address: string,
  dueBy: string,
});

export const Route = createFileRoute("/_staff/despatch/balance-list")({
  validateSearch: balanceSearch,
  component: BalanceListPage,
});

const rowKey = (l: DespatchableLine) =>
  l.callOffId === null ? String(l.salesOrderLineId) : `${l.salesOrderLineId}-${l.callOffId}`;

function BalanceListPage() {
  return (
    <ClientOnly fallback={<BalanceShell />}>
      <BalanceListScreen />
    </ClientOnly>
  );
}

function BalanceShell({ children }: { readonly children?: ReactNode }) {
  return (
    <PrintShell
      title="Balance list"
      className="max-w-[72rem]"
      back={
        <Link
          to="/despatch"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
        >
          <ArrowLeftIcon className="size-3.5" />
          Shipping
        </Link>
      }
    >
      {children ?? <Skeleton className="h-40 rounded-xl" />}
    </PrintShell>
  );
}

function BalanceListScreen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const customerId = useId();
  const addressId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const customer = search.customer?.toUpperCase();
  const dueBy = search.dueBy ?? todayIso();
  const address =
    search.address === undefined
      ? undefined
      : search.address === "account"
        ? null
        : Number(search.address);
  const canAddresses = useAccess().canCall("listDeliveryAddresses");
  const addresses = AsyncResult.getOrElse(
    useAtomValue(customer && canAddresses ? despatchAddressesAtom(customer) : noAddressesAtom),
    () => [],
  );

  return (
    <BalanceShell>
      <ListHead className="print:hidden">
        <FilterBar>
          <div className="grid w-full gap-1.5 sm:w-64">
            <Label htmlFor={customerId}>Customer</Label>
            <CustomerPicker
              id={customerId}
              value={customer ?? null}
              onChange={(code) => setSearch({ customer: code ?? undefined, address: undefined })}
              placeholder="Pick a customer"
              allowNone={false}
              customersOnly
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={addressId}>Delivery address</Label>
            <Select
              value={search.address ?? "__all"}
              onValueChange={(next) => setSearch({ address: next === "__all" ? undefined : next })}
              disabled={!customer}
            >
              <SelectTrigger id={addressId} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all">All addresses</SelectItem>
                <SelectItem value="account">Account address</SelectItem>
                {addresses.map((a) => (
                  <SelectItem key={a.id} value={String(a.id)}>
                    {a.name.trim() || `Address ${a.number}`}
                    {a.city ? ` · ${a.city}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DateFilter
            label="Due by"
            value={dueBy}
            onChange={(next) => setSearch({ dueBy: next })}
          />
        </FilterBar>
      </ListHead>
      {customer ? (
        <BalanceLines
          key={`${customer}-${search.address ?? ""}-${dueBy}`}
          customerCode={customer}
          address={address}
          dueBy={dueBy}
        />
      ) : (
        <PrintNotice
          title="Pick a customer"
          reasons={["The balance list shows one customer's open order lines due by a date."]}
        />
      )}
    </BalanceShell>
  );
}

const noAddressesAtom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>> =
  Atom.make(AsyncResult.success([]));

function BalanceLines({
  customerCode,
  address,
  dueBy,
}: {
  readonly customerCode: string;
  readonly address: number | null | undefined;
  readonly dueBy: string;
}) {
  const atom = useMemo(
    () =>
      wholeListAtom(
        "pageDespatchableLines",
        {
          customerCode: customerCode as never,
          includeWithoutStock: true,
          dueTo: dueBy as IsoDate,
          ...(address === undefined ? {} : { deliveryAddressId: address }),
        },
        { reactivityKeys: [despatchKey], rowKey },
      ),
    [customerCode, address, dueBy],
  );
  const result = useAtomValue(atom);
  const [picked, setPicked] = useState<ReadonlyMap<string, number | undefined>>(new Map());
  if (AsyncResult.isFailure(result)) {
    return <PrintNotice title="Couldn't load the lines" reasons={["Reload the page to retry."]} />;
  }
  if (!AsyncResult.isSuccess(result)) return <Skeleton className="h-40 rounded-xl" />;
  const lines = result.value;
  const loadingMore = result.waiting;
  if (lines.length === 0) {
    return (
      <PrintNotice
        title="Nothing outstanding"
        reasons={[`${customerCode} has no open order lines due by ${formatDate(dueBy)}.`]}
      />
    );
  }
  const selected = lines.filter((l) => picked.has(rowKey(l)));
  const calledOff = lines.some((l) => l.callOffSeq !== null);
  const toDespatch = (l: DespatchableLine) => picked.get(rowKey(l)) ?? l.outstanding;
  return (
    <>
      <TableFrame className="bg-card rounded-xl border print:hidden">
        <table className={cn("w-full text-sm whitespace-nowrap", condensedTable)}>
          <thead data-slot="table-header" className="text-muted-foreground text-xs">
            <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
              <th className="w-8">
                <Checkbox
                  checked={selected.length === lines.length}
                  disabled={loadingMore}
                  onCheckedChange={(v) =>
                    setPicked(
                      v === true
                        ? new Map(
                            lines.map((l) => [
                              rowKey(l),
                              picked.has(rowKey(l)) ? picked.get(rowKey(l)) : l.outstanding,
                            ]),
                          )
                        : new Map(),
                    )
                  }
                  aria-label="Select every line"
                />
              </th>
              <th className="text-left">Due</th>
              <th className="text-left">Order / line</th>
              {calledOff && <th className="text-left">Call-off</th>}
              <th className="text-left">Customer PO</th>
              <th className="w-1/6 text-left">Deliver to</th>
              <th className="text-left">Item</th>
              <th className="text-left">Customer ref</th>
              <th className="w-1/5 text-left">Description</th>
              <th className="text-right">Required</th>
              <th className="w-28 text-right">Ship qty</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const key = rowKey(l);
              const ref = `${l.orderNo}/${l.lineNo}`;
              return (
                <tr key={key} className="border-t [&>td]:px-3 [&>td]:py-2">
                  <td>
                    <Checkbox
                      checked={picked.has(key)}
                      onCheckedChange={(v) =>
                        setPicked((prev) => {
                          const next = new Map(prev);
                          if (v === true) next.set(key, l.outstanding);
                          else next.delete(key);
                          return next;
                        })
                      }
                      aria-label={`Select line ${ref}`}
                    />
                  </td>
                  <td>{formatDate(l.dueOn)}</td>
                  <td>
                    <OrderLink orderNo={l.orderNo}>{ref}</OrderLink>
                  </td>
                  {calledOff && <td>{l.callOffSeq ?? "—"}</td>}
                  <td>
                    <span className="block max-w-28 truncate" title={l.customerPo}>
                      {l.customerPo || "—"}
                    </span>
                  </td>
                  <td>
                    <OneLine fill className="min-w-24">
                      {deliverToLabel(l)}
                    </OneLine>
                  </td>
                  <td>
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-xs">{l.partNo}</span>
                      <ItemFlags ids={l.flagIds} />
                    </span>
                  </td>
                  <td>
                    <span className="block max-w-28 truncate" title={l.customerRef}>
                      {l.customerRef || "—"}
                    </span>
                  </td>
                  <td className="text-muted-foreground">
                    <OneLine fill className="min-w-24">
                      {l.description}
                    </OneLine>
                  </td>
                  <td className="text-right tabular">{qty(l.outstanding)}</td>
                  <td className="text-right">
                    <Input
                      type="number"
                      inputMode="decimal"
                      className="h-8 text-right tabular"
                      aria-label={`Ship quantity for line ${ref}`}
                      min={0}
                      step="any"
                      value={picked.has(key) ? (picked.get(key) ?? "") : l.outstanding}
                      onChange={(e) =>
                        setPicked((prev) =>
                          new Map(prev).set(
                            key,
                            e.target.value === "" ? undefined : e.target.valueAsNumber,
                          ),
                        )
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableFrame>
      <div className="flex items-center justify-between gap-3 print:hidden">
        <p className="text-muted-foreground text-sm">
          {loadingMore
            ? "Loading more lines…"
            : selected.length === 0
              ? "Tick the lines to print."
              : `${selected.length} ${selected.length === 1 ? "line" : "lines"} on the list.`}
        </p>
        <PrintButton
          label="Print balance list"
          disabled={selected.length === 0 || loadingMore}
          printOnOpen={false}
        />
      </div>
      {selected.length > 0 && (
        <BalanceListDocument
          customerCode={customerCode}
          customerName={selected[0]!.customerName}
          dueBy={dueBy}
          lines={selected.map((l) => ({ line: l, despatch: toDespatch(l) }))}
        />
      )}
    </>
  );
}

/** The printed balance list: one letter page. */
function BalanceListDocument({
  customerCode,
  customerName,
  dueBy,
  lines,
}: {
  readonly customerCode: string;
  readonly customerName: string;
  readonly dueBy: string;
  readonly lines: ReadonlyArray<{ readonly line: DespatchableLine; readonly despatch: number }>;
}) {
  const places = [...new Set(lines.map((l) => deliverToLabel(l.line)))];
  return (
    <PrintSheet label="Balance list" onePage>
      <Letterhead title="Balance list" subtitle="What goes now and what is still owed after it.">
        <FactList
          className="sm:justify-end print:justify-end"
          facts={[
            ["Customer", `${customerName} (${customerCode})`],
            ["Deliver to", places.length === 1 ? places[0]! : "Several addresses"],
            ["Due by", formatDate(dueBy)],
            ["Printed", formatDate(todayIso())],
          ]}
        />
      </Letterhead>
      <table className="mt-5 w-full border-collapse text-xs">
        <thead>
          <tr className="[&>th]:border-foreground [&>th]:border-b [&>th]:px-1 [&>th]:py-1 [&>th]:text-left [&>th]:font-semibold">
            <th>Due</th>
            <th>Order / line</th>
            <th>Customer PO</th>
            <th>Customer ref</th>
            <th>Item</th>
            <th className="text-right!">Required</th>
            <th className="text-right!">Ship</th>
            <th className="text-right!">Balance</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ line, despatch }) => (
            <tr
              key={rowKey(line)}
              className="break-inside-avoid [&>td]:border-border [&>td]:border-b [&>td]:px-1 [&>td]:py-1 [&>td]:align-top"
            >
              <td>{formatDate(line.dueOn)}</td>
              <td className="tabular">
                {line.orderNo}/{line.lineNo}
                {line.callOffSeq !== null && ` (call-off ${line.callOffSeq})`}
              </td>
              <td>{line.customerPo || "—"}</td>
              <td>{line.customerRef || "—"}</td>
              <td>
                <span className="font-mono">{line.partNo}</span>
                <div className="text-muted-foreground">{line.description}</div>
              </td>
              <td className="text-right tabular">{qty(line.outstanding)}</td>
              <td className="text-right tabular">{qty(despatch)}</td>
              <td className="text-right font-semibold tabular">
                {qty(Math.max(0, line.outstanding - despatch))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </PrintSheet>
  );
}
