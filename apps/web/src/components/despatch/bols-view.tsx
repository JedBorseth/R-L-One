import { DespatchStatus, type DespatchSummary, type IsoDate } from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyMessage } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink, TripLink } from "@/components/links";
import { LoadingRows } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { date, dateTime, money, qty } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { despatchHistoryPaging } from "@/rpc/despatch";
import { type BolsViewProps, CustomerFilter, positive } from "./bols-search";

const columns: ReadonlyArray<Column<DespatchSummary>> = [
  { header: "BOL", cell: (d) => <DespatchLink despatchNo={d.despatchNo} /> },
  { header: "Date", cell: (d) => date(d.despatchDate) },
  {
    header: "Customer",
    cell: (d) => (
      <span className={cellWithNote}>
        <CustomerLink code={d.customerCode} />
        <span className="text-muted-foreground text-xs">{d.customerName}</span>
      </span>
    ),
  },
  { header: "Lines", priority: 3, cell: (d) => d.lineCount, numeric: true },
  { header: "Quantity", priority: 2, cell: (d) => qty(d.totalQuantity), numeric: true },
  { header: "Delivery", priority: 2, cell: (d) => deliveryMethodText(d.deliveryMethod, d.haulier) },
  {
    header: "Trip",
    priority: 1,
    cell: (d) => (d.tripNo === null ? "—" : <TripLink tripNo={d.tripNo} tripDate={d.tripDate} />),
  },
  {
    header: "Invoice",
    cell: (d) =>
      d.invoiceNo ? (
        <span className="flex items-center gap-1">
          <InvoiceLink invoiceNo={d.invoiceNo} />
          {d.invoiceStatus && <StatusBadge kind="invoice" status={d.invoiceStatus} />}
        </span>
      ) : (
        "—"
      ),
  },
  { header: "Invoice total", priority: 2, cell: (d) => money(d.invoiceTotal), numeric: true },
  { header: "Status", cell: (d) => <StatusBadge kind="despatch" status={d.status} /> },
  {
    header: "Proof of delivery",
    priority: 1,
    cell: (d) =>
      d.status !== "confirmed" ? (
        "—"
      ) : d.proofUploadedAt ? (
        dateTime(d.proofUploadedAt)
      ) : (
        <span className="text-warning-ink font-medium">Missing</span>
      ),
  },
];

/** Without `prices.view` the server sends no invoice totals. */
const columnsWithoutPrices = columns.filter((c) => c.header !== "Invoice total");

/** Every BOL, newest first, a row each. */
export function BolsView({ search, setSearch }: BolsViewProps) {
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchFilter
          label="Search"
          placeholder="BOL, invoice, name"
          value={search.q ?? ""}
          onChange={(q) => setSearch({ q: q.trim() || undefined })}
        />
        <CustomerFilter search={search} setSearch={setSearch} />
        <SelectFilter
          label="Status"
          value={search.status}
          options={DespatchStatus.literals}
          onChange={(status) => setSearch({ status })}
        />
        <SearchFilter
          label="Sales order"
          placeholder="Order number"
          className="grid w-full gap-1.5 sm:w-36"
          value={search.order ? String(search.order) : ""}
          onChange={(order) => setSearch({ order: positive(order) })}
        />
        <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
        <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
        <SelectFilter
          label="Proof of delivery"
          value={search.proof}
          options={[["missing", "Missing"]]}
          onChange={(proof) => setSearch({ proof })}
        />
      </FilterBar>
      <ClientOnly fallback={<LoadingRows />}>
        <Bols search={search} />
      </ClientOnly>
    </div>
  );
}

function Bols({ search }: Pick<BolsViewProps, "search">) {
  const prices = useAccess().can("prices.view");
  const { q, customer, status, order, from, to, proof } = search;
  const payload = useMemo(
    (): PagedPayload<"pageDespatches"> => ({
      ...(q ? { search: q } : {}),
      ...(customer ? { customerCode: customer.toUpperCase() } : {}),
      ...(status ? { statuses: [status] } : {}),
      ...(order ? { orderNo: order } : {}),
      ...(from ? { from: from as IsoDate } : {}),
      ...(to ? { to: to as IsoDate } : {}),
      ...(proof === "missing" ? { missingProof: true } : {}),
    }),
    [q, customer, status, order, from, to, proof],
  );
  const list = useInfiniteList("pageDespatches", payload, despatchHistoryPaging);
  return AsyncResult.builder(list.result)
    .onInitial(() => <LoadingRows />)
    .onFailure(() => (
      <EmptyMessage
        icon={CircleAlertIcon}
        title="Couldn't load the BOLs"
        description="The server did not answer. Check your connection and reload the page."
      />
    ))
    .onSuccess(({ rows }) => (
      <>
        <DataTable
          rows={rows}
          columns={prices ? columns : columnsWithoutPrices}
          rowKey={(d) => d.despatchNo}
          linkRows
          empty="No BOLs match."
        />
        {rows.length > 0 && <DataTableLoadMore list={list} noun="BOLs" />}
      </>
    ))
    .render();
}
