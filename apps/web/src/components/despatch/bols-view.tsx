import {
  businessDate,
  DELIVERY_OUTCOME_LABELS,
  DespatchStatus,
  type DespatchSummary,
  type IsoDate,
} from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyMessage } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { ListRows } from "@/components/data-table/export-context";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink, TripLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { LoadingRows } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import {
  date,
  dateTime,
  dateTimeForCsv,
  daysBetween,
  formatMoneyIn,
  qty,
  todayIso,
} from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { despatchHistoryPaging } from "@/rpc/despatch";
import { type BolsViewProps, CustomerFilter, positive } from "./bols-search";
import { PrintBolsButton } from "./despatch-notes-print";
import { invoiceIn } from "./model";

const columns: ReadonlyArray<Column<DespatchSummary>> = [
  {
    header: "BOL",
    sort: (d) => d.despatchNo,
    cell: (d) => <DespatchLink despatchNo={d.despatchNo} />,
  },
  { header: "Date", sort: (d) => d.despatchDate, cell: (d) => date(d.despatchDate) },
  {
    header: "Code",
    sort: (d) => d.customerCode,
    cell: (d) => <CustomerLink code={d.customerCode} />,
  },
  {
    header: "Customer",
    className: "w-1/4",
    sort: (d) => d.customerName,
    cell: (d) => <OneLine fill>{d.customerName}</OneLine>,
  },
  {
    header: "Customer PO",
    priority: 2,
    sort: (d) => d.customerPos[0],
    csv: (d) => d.customerPos.join(", "),
    cell: (d) => (
      <OneLine className="max-w-40">
        {d.customerPos.length > 0 ? d.customerPos.join(", ") : "—"}
      </OneLine>
    ),
  },
  {
    header: "Lines",
    priority: 3,
    sort: (d) => d.lineCount,
    cell: (d) => d.lineCount,
    numeric: true,
  },
  {
    header: "Quantity",
    priority: 2,
    sort: (d) => d.totalQuantity,
    cell: (d) => qty(d.totalQuantity),
    numeric: true,
  },
  {
    header: "Delivery",
    priority: 2,
    sort: (d) => deliveryMethodText(d.deliveryMethod, d.haulier),
    cell: (d) => (
      <OneLine className="max-w-36">{deliveryMethodText(d.deliveryMethod, d.haulier)}</OneLine>
    ),
  },
  {
    header: "Trip",
    priority: 1,
    sort: (d) => d.tripNo,
    cell: (d) => (d.tripNo === null ? "—" : <TripLink tripNo={d.tripNo} tripDate={d.tripDate} />),
  },
  {
    header: "Invoice",
    sort: (d) => d.invoiceNo,
    cell: (d) => (d.invoiceNo ? <InvoiceLink invoiceNo={d.invoiceNo} /> : "—"),
  },
  {
    header: "Invoice status",
    priority: 2,
    sort: (d) => d.invoiceStatus,
    csv: (d) => d.invoiceStatus && statusText(d.invoiceStatus, "invoice"),
    cell: (d) => (d.invoiceStatus ? <StatusBadge kind="invoice" status={d.invoiceStatus} /> : "—"),
  },
  {
    header: "Invoice total",
    priority: 2,
    sort: (d) => d.invoiceTotal,
    cell: (d) => formatMoneyIn(d.invoiceTotal, invoiceIn(d)),
    numeric: true,
  },
  {
    header: "Status",
    sort: (d) => d.status,
    csv: (d) => statusText(d.status, "despatch"),
    cell: (d) => <StatusBadge kind="despatch" status={d.status} />,
  },
  {
    header: "Proof of delivery",
    priority: 1,
    sort: (d) => d.proofUploadedAt?.getTime(),
    csv: (d) =>
      d.status !== "confirmed"
        ? null
        : d.proofUploadedAt
          ? dateTimeForCsv(d.proofUploadedAt)
          : "Missing",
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

/** What went wrong, in the list of deliveries with a problem. */
const problemColumn: Column<DespatchSummary> = {
  header: "Problem",
  className: "w-1/4",
  sort: (d) => d.deliveryProblem?.outcome,
  csv: [
    {
      header: "Problem",
      value: (d) => d.deliveryProblem && DELIVERY_OUTCOME_LABELS[d.deliveryProblem.outcome],
    },
    { header: "Problem note", value: (d) => d.deliveryProblem?.note },
  ],
  cell: (d) =>
    d.deliveryProblem === null ? (
      "—"
    ) : (
      <OneLine fill>
        <span className="text-warning-ink font-medium">
          {DELIVERY_OUTCOME_LABELS[d.deliveryProblem.outcome]}
        </span>{" "}
        {d.deliveryProblem.note}
      </OneLine>
    ),
};
const withProblem = (all: ReadonlyArray<Column<DespatchSummary>>) => [
  ...all.slice(0, 4),
  problemColumn,
  ...all.slice(4),
];

/** "Today", "1 day", "3 days": how long goods have waited for the customer. */
const waitingText = (since: Date) => {
  const days = daysBetween(businessDate(since), todayIso());
  return days <= 0 ? "Today" : `${days} ${days === 1 ? "day" : "days"}`;
};

/** How long a pickup has been ready, in the list of those not collected. */
const waitingColumn: Column<DespatchSummary> = {
  header: "Waiting",
  sort: (d) => d.readyForPickupAt?.getTime(),
  csv: [
    {
      header: "Ready since",
      value: (d) => d.readyForPickupAt && dateTimeForCsv(d.readyForPickupAt),
    },
    { header: "Waiting", value: (d) => d.readyForPickupAt && waitingText(d.readyForPickupAt) },
  ],
  cell: (d) =>
    d.readyForPickupAt === null ? (
      "—"
    ) : (
      <span title={`Ready since ${dateTime(d.readyForPickupAt)}`} className="font-medium">
        {waitingText(d.readyForPickupAt)}
      </span>
    ),
};
const withWaiting = (all: ReadonlyArray<Column<DespatchSummary>>) => [
  ...all.slice(0, 4),
  waitingColumn,
  ...all.slice(4),
];

/** Every BOL, newest first, a row each. */
export function BolsView({ search, setSearch }: BolsViewProps) {
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchFilter
          label="Search"
          placeholder="BOL, PO, invoice, name"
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
        <SelectFilter
          label="Delivery problem"
          value={search.problem}
          options={[["open", "To deal with"]]}
          onChange={(problem) => setSearch({ problem })}
        />
        <SelectFilter
          label="Pickup"
          value={search.pickup}
          options={[["waiting", "Ready, not collected"]]}
          onChange={(pickup) => setSearch({ pickup })}
        />
      </FilterBar>
      <ClientOnly fallback={<LoadingRows />}>
        <Bols search={search} />
      </ClientOnly>
    </div>
  );
}

/** The BOLs that print: a cancelled one shipped nothing. */
const printable = (rows: ReadonlyArray<DespatchSummary>) =>
  rows.filter((d) => d.status !== "cancelled").map((d) => d.despatchNo);

/** A tick on each BOL, to print those together. */
const pickColumn = (
  rows: ReadonlyArray<DespatchSummary>,
  picked: ReadonlySet<number>,
  pick: ReturnType<typeof usePicked>["pick"],
): Column<DespatchSummary> => ({
  header: (
    <PickAllBox label="Tick all BOLs listed" nos={printable(rows)} picked={picked} pick={pick} />
  ),
  className: "w-8",
  keep: true,
  cell: (d) => (
    <PickBox
      label={`Tick BOL ${d.despatchNo}`}
      no={d.despatchNo}
      disabled={d.status === "cancelled"}
      picked={picked}
      pick={pick}
    />
  ),
});

function Bols({ search }: Pick<BolsViewProps, "search">) {
  const prices = useAccess().can("prices.view");
  const { picked, pick, clear } = usePicked();
  const { q, customer, status, order, from, to, proof, problem, pickup } = search;
  // The whole list is every BOL there is: only a part of it can print in one go.
  const narrowed = [q, customer, order, from, to, proof, problem, pickup].some(Boolean);
  const payload = useMemo(
    (): PagedPayload<"pageDespatches"> => ({
      ...(q ? { search: q } : {}),
      ...(customer ? { customerCode: customer.toUpperCase() } : {}),
      ...(status ? { statuses: [status] } : {}),
      ...(order ? { orderNo: order } : {}),
      ...(from ? { from: from as IsoDate } : {}),
      ...(to ? { to: to as IsoDate } : {}),
      ...(proof === "missing" ? { missingProof: true } : {}),
      ...(problem === "open" ? { openProblem: true } : {}),
      // The longest wait first: those the customer has most likely forgotten.
      ...(pickup === "waiting"
        ? { readyForPickup: true, sort: { by: "despatchDate" as const, desc: false } }
        : {}),
    }),
    [q, customer, status, order, from, to, proof, problem, pickup],
  );
  const seen = prices ? columns : columnsWithoutPrices;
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
        <div className="flex flex-wrap items-center justify-end gap-2">
          {picked.size > 0 ? (
            <>
              <Button variant="ghost" onClick={clear}>
                Clear {picked.size} ticked
              </Button>
              <PrintBolsButton despatchNos={[...picked]} />
            </>
          ) : narrowed || !list.hasMore ? (
            <PrintBolsButton
              despatchNos={printable(rows)}
              {...(list.hasMore
                ? { fetchAll: async (onProgress) => printable(await list.fetchAll(onProgress)) }
                : {})}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              To print several, tick them or narrow the list down.
            </p>
          )}
        </div>
        <ListRows value={list}>
          <MoreRowsToCome value={list.hasMore}>
            <DataTable
              rows={rows}
              exportAs="bols"
              columns={[
                pickColumn(rows, picked, pick),
                ...(problem === "open"
                  ? withProblem(seen)
                  : pickup === "waiting"
                    ? withWaiting(seen)
                    : seen),
              ]}
              rowKey={(d) => d.despatchNo}
              linkRows
              empty="No BOLs match."
            />
          </MoreRowsToCome>
        </ListRows>
        {rows.length > 0 && <DataTableLoadMore list={list} noun="BOLs" />}
      </>
    ))
    .render();
}
