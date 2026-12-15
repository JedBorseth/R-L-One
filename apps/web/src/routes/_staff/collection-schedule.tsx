import { type IsoDate, type PurchaseOrderBookLine, PurchaseOrderType } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, OrderLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { downloadCsv, toCsv } from "@/lib/csv";
import { date, formatNumber, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * The collection schedule (OrderlineBOX `PCKe019`, "Purchase Delivery Schedule"): purchase
 * order lines still to come in a due-date range, with the sales order line each is bought for,
 * its customer, due date and PO, and the pallets and area still to come.
 */

const LIMIT = 500;

const scheduleSearch = searchParams({
  from: string,
  to: string,
  supplier: string,
  type: literal(PurchaseOrderType.literals),
  /** Due date is the default order. */
  sort: literal(["customer"] as const),
});

export const Route = createFileRoute("/_staff/collection-schedule")({
  validateSearch: scheduleSearch,
  component: CollectionSchedulePage,
});

const area = (ft2: number | null) => (ft2 === null ? "—" : `${formatNumber(Math.round(ft2))} ft²`);

const columns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
  { header: "Due", cell: (l) => date(l.dueOn) },
  {
    header: "PO / line",
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
  },
  { header: "Supplier", cell: (l) => <SupplierLink code={l.supplierCode} /> },
  {
    header: "Sales order",
    cell: (l) =>
      l.linkedOrderNo === null ? (
        "—"
      ) : (
        <OrderLink orderNo={l.linkedOrderNo}>
          {l.linkedOrderNo}
          {l.linkedOrderLineNo === null ? "" : `/${l.linkedOrderLineNo}`}
        </OrderLink>
      ),
  },
  {
    header: "Customer",
    cell: (l) =>
      l.customerCode ? (
        <span>
          <CustomerLink code={l.customerCode} />{" "}
          <span className="text-muted-foreground">{l.customerName}</span>
        </span>
      ) : (
        "—"
      ),
  },
  { header: "SO due", cell: (l) => date(l.linkedDueOn) },
  {
    header: "Status",
    cell: (l) => <StatusBadge kind="purchaseOrderLine" status={l.status} />,
  },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  {
    header: "Product",
    cell: (l) => (
      <span>
        {l.partNo ? <span className="font-mono text-[0.93em]">{l.partNo} </span> : null}
        <span className="text-muted-foreground">{l.description}</span>
      </span>
    ),
    className: "max-w-xs truncate",
  },
  { header: "To come", cell: (l) => `${qty(l.outstandingQty)} ${l.unitCode}`, numeric: true },
  { header: "Pallets", cell: (l) => (l.pallets === null ? "—" : l.pallets), numeric: true },
  { header: "Area", cell: (l) => area(l.areaFt2), numeric: true },
];

const csvOf = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  toCsv(
    [
      "Due",
      "PO",
      "Line",
      "Supplier",
      "Sales order",
      "SO line",
      "Customer",
      "Customer name",
      "SO due",
      "Status",
      "Customer PO",
      "Part",
      "Description",
      "To come",
      "Unit",
      "Pallets",
      "Area ft2",
    ],
    rows.map((l) => [
      l.dueOn,
      l.poNo,
      l.lineNo,
      l.supplierCode,
      l.linkedOrderNo,
      l.linkedOrderLineNo,
      l.customerCode,
      l.customerName,
      l.linkedDueOn,
      l.status,
      l.customerPo,
      l.partNo,
      l.description,
      l.outstandingQty,
      l.unitCode,
      l.pallets,
      l.areaFt2,
    ]),
  );

const byCustomer = (rows: ReadonlyArray<PurchaseOrderBookLine>) =>
  [...rows].sort(
    (a, b) =>
      (a.customerName ?? "￿").localeCompare(b.customerName ?? "￿") ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.poNo - b.poNo ||
      a.lineNo - b.lineNo,
  );

function CollectionSchedulePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query(
    "listPurchaseOrderLines",
    {
      outstandingOnly: true,
      ...(search.from ? { dueFrom: search.from as IsoDate } : {}),
      ...(search.to ? { dueTo: search.to as IsoDate } : {}),
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(search.type ? { type: search.type } : {}),
      limit: LIMIT,
    },
    { reactivityKeys: [purchasingKey] },
  );

  return (
    <Page
      title="Collection schedule"
      description="Purchase order lines still to come in, by the day they are due: the sales order each is for, and the pallets and area to make room for."
    >
      <Section title="Lines due">
        <div className="space-y-4">
          <FilterBar>
            <DateFilter
              label="Due from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Due to" value={search.to} onChange={(to) => setSearch({ to })} />
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <SelectFilter
              label="PO type"
              value={search.type}
              options={PurchaseOrderType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Sort by"
              value={search.sort}
              options={[["customer", "Customer"]]}
              allLabel="Due date"
              onChange={(sort) => setSearch({ sort })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => {
              const sorted = search.sort === "customer" ? byCustomer(rows) : rows;
              const pallets = rows.reduce((n, l) => n + (l.pallets ?? 0), 0);
              const ft2 = rows.reduce((n, l) => n + (l.areaFt2 ?? 0), 0);
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-sm" data-testid="collection-totals">
                      {rows.length} {rows.length === 1 ? "line" : "lines"} · {formatNumber(pallets)}{" "}
                      {pallets === 1 ? "pallet" : "pallets"} · {area(ft2)}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={rows.length === 0}
                      onClick={() => downloadCsv("collection-schedule.csv", csvOf(sorted))}
                    >
                      <DownloadIcon />
                      Download CSV
                    </Button>
                  </div>
                  <DataTable
                    rows={sorted}
                    columns={columns}
                    rowKey={(l) => l.id}
                    limit={LIMIT}
                    empty="Nothing is due in from suppliers in this range."
                  />
                </div>
              );
            }}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
