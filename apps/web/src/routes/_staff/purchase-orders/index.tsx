import {
  type IsoDate,
  PurchaseOrderCategory,
  PurchaseOrderStatus,
  type PurchaseOrderSummary,
  PurchaseOrderType,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, label, money } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const PurchaseOrdersSearch = Schema.Struct({
  supplier: Schema.optional(Schema.String),
  type: Schema.optional(PurchaseOrderType),
  category: Schema.optional(PurchaseOrderCategory),
  status: Schema.optional(PurchaseOrderStatus),
  outstanding: Schema.optional(Schema.Boolean),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/purchase-orders/")({
  validateSearch: Schema.toStandardSchemaV1(PurchaseOrdersSearch),
  component: PurchaseOrdersPage,
});

const columns: ReadonlyArray<Column<PurchaseOrderSummary>> = [
  { header: "PO", cell: (p) => <PurchaseOrderLink poNo={p.poNo} /> },
  { header: "Type", cell: (p) => label(p.type) },
  { header: "Category", cell: (p) => label(p.category) },
  {
    header: "Supplier",
    cell: (p) => (
      <span>
        <SupplierLink code={p.supplierCode} />{" "}
        <span className="text-muted-foreground">{p.supplierName}</span>
      </span>
    ),
  },
  { header: "Order date", cell: (p) => date(p.orderDate) },
  { header: "Lines", cell: (p) => p.lineCount, numeric: true },
  { header: "Value", cell: (p) => money(p.totalValue), numeric: true },
  { header: "Currency", cell: (p) => p.currencyCode },
  { header: "Status", cell: (p) => <StatusBadge status={p.status} /> },
];

function PurchaseOrdersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listPurchaseOrders", {
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.category ? { category: search.category } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.outstanding ? { outstandingOnly: true } : {}),
    ...(search.from ? { orderedFrom: search.from as IsoDate } : {}),
    ...(search.to ? { orderedTo: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Purchase orders"
      description="Board, sundry, stocked-product and back-to-back POs (PCKe007, PCKt005, PCKt016, POPt001)."
    >
      <Section title="Orders">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <SelectFilter
              label="Type"
              value={search.type}
              options={PurchaseOrderType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Category"
              value={search.category}
              options={PurchaseOrderCategory.literals}
              onChange={(category) => setSearch({ category })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={PurchaseOrderStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <DateFilter
              label="Ordered from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Ordered to" value={search.to} onChange={(to) => setSearch({ to })} />
            <CheckboxFilter
              label="Outstanding only"
              checked={search.outstanding ?? false}
              onChange={(outstanding) => setSearch({ outstanding: outstanding || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(p) => p.poNo}
                limit={LIMIT}
                empty="No purchase orders match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
