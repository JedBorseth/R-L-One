import { DespatchStatus, type DespatchSummary, type IsoDate } from "@rl-one/domain";
import { despatchStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink, TripLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { StatusBadge } from "@/components/status-badge";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, dateTime, money, qty } from "@/lib/format";
import { literal, number, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const despatchesSearch = searchParams({
  customer: string,
  status: literal(despatchStatuses),
  order: number,
  from: string,
  to: string,
  /** "missing": only confirmed despatches still waiting for their signed proof of delivery. */
  proof: literal(["missing"] as const),
});

export const Route = createFileRoute("/_staff/despatches/")({
  validateSearch: despatchesSearch,
  component: DespatchesPage,
});

const columns: ReadonlyArray<Column<DespatchSummary>> = [
  { header: "Note", cell: (d) => <DespatchLink despatchNo={d.despatchNo} /> },
  { header: "Date", cell: (d) => date(d.despatchDate) },
  {
    header: "Customer",
    cell: (d) => (
      <span className="flex flex-col compact:flex-row compact:items-baseline compact:gap-2">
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

function DespatchesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const prices = useAccess().can("prices.view");
  const customerId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listDespatches", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.order ? { orderNo: search.order } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    ...(search.proof === "missing" ? { missingProof: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page title="BOLs" description="Every BOL, newest first.">
      <Section title="All BOLs">
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-full gap-1.5 sm:w-64">
              <Label htmlFor={customerId}>Customer</Label>
              <CustomerPicker
                id={customerId}
                value={search.customer?.toUpperCase() ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </div>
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
              onChange={(order) => {
                const n = Number(order);
                setSearch({ order: Number.isInteger(n) && n > 0 ? n : undefined });
              }}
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
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={prices ? columns : columnsWithoutPrices}
                rowKey={(d) => d.despatchNo}
                linkRows
                limit={LIMIT}
                empty="No BOLs match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
