import { useAtomValue } from "@effect/atom-react";
import { type IsoDate, type PurchaseOrderBookLine, PurchaseOrderType } from "@rl-one/domain";
import { purchaseOrderCategories, purchaseOrderTypes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import {
  CustomerLink,
  JobLink,
  PartLink,
  PurchaseOrderLink,
  SpecLink,
  SupplierLink,
} from "@/components/links";
import { Page, Section } from "@/components/page";
import { AcknowledgedToggle, ExpectedValueInput } from "@/components/purchasing/order-book";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { date, label, money, qty, text } from "@/lib/format";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { purchasingKey } from "@/rpc/purchasing";
import { buyersAtom } from "@/rpc/suppliers";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const poLinesSearch = searchParams({
  supplier: string,
  buyer: string,
  type: literal(purchaseOrderTypes),
  /** OrderlineBOX's order range: raw material, out work, bought in, sundries. */
  category: literal(purchaseOrderCategories),
  orderedFrom: string,
  orderedTo: string,
  /** Outstanding only is the default; `all: true` lifts it. */
  all: boolean,
  dueFrom: string,
  dueTo: string,
  job: string,
  /** Only lines the supplier has not acknowledged. */
  unacked: boolean,
  /** Due date is the default order. */
  sort: literal(["ordered"] as const),
});

export const Route = createFileRoute("/_staff/po-lines")({
  validateSearch: poLinesSearch,
  component: PoLinesPage,
});

const baseColumns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
  {
    header: "PO / line",
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
  },
  {
    header: "Supplier",
    cell: (l) => (
      <span>
        <SupplierLink code={l.supplierCode} />{" "}
        <span className="text-muted-foreground">{l.supplierName}</span>
      </span>
    ),
  },
  { header: "Buyer", cell: (l) => l.buyerCode ?? "—" },
  { header: "Type", cell: (l) => label(l.poType) },
  {
    header: "Part",
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  {
    header: "Customer / item",
    cell: (l) =>
      l.customerCode || l.specNo !== null ? (
        <span className="space-x-1">
          {l.customerCode ? <CustomerLink code={l.customerCode} /> : null}
          {l.specNo !== null ? <SpecLink specNo={l.specNo} versionNo={l.specVersionNo} /> : null}
        </span>
      ) : (
        "—"
      ),
  },
  { header: "Ordered", cell: (l) => date(l.orderDate) },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Received", cell: (l) => qty(l.receivedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstandingQty), numeric: true },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
];

const statusColumn: Column<PurchaseOrderBookLine> = {
  header: "Status",
  cell: (l) => <StatusBadge kind="purchaseOrderLine" status={l.status} />,
};

const costColumns = (canEdit: boolean): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  { header: "Value", cell: (l) => money(l.value), numeric: true },
  {
    header: "Expected",
    cell: (l) => <ExpectedValueInput line={l} canEdit={canEdit} />,
    numeric: true,
  },
  { header: "Received value", cell: (l) => money(l.receivedValue), numeric: true },
];

/** The order book's columns: values only for staff who see costs; entries for editors. */
const columnsFor = (
  showCosts: boolean,
  canEdit: boolean,
): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  ...baseColumns,
  ...(showCosts ? costColumns(canEdit) : []),
  { header: "Ack", cell: (l) => <AcknowledgedToggle line={l} canEdit={canEdit} /> },
  statusColumn,
];

function PoLinesPage() {
  const access = useAccess();
  const showCosts = access.can("costs.view");
  const canEdit = access.can("purchasing.edit");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const buyers = useAtomValue(buyersAtom);
  const buyerOptions = AsyncResult.isSuccess(buyers)
    ? buyers.value.map(
        (b) => [b.code, b.description ? `${b.code} · ${b.description}` : b.code] as const,
      )
    : [];

  const job = Number(search.job);
  const atom = RlOneClient.query(
    "listPurchaseOrderLines",
    {
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(search.buyer ? { buyerCode: search.buyer } : {}),
      ...(search.type ? { type: search.type } : {}),
      ...(search.all ? {} : { outstandingOnly: true }),
      ...(search.category ? { category: search.category } : {}),
      ...(search.orderedFrom ? { orderedFrom: search.orderedFrom as IsoDate } : {}),
      ...(search.orderedTo ? { orderedTo: search.orderedTo as IsoDate } : {}),
      ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
      ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
      ...(Number.isInteger(job) && job > 0 ? { worksOrderNo: job } : {}),
      ...(search.unacked ? { unacknowledgedOnly: true } : {}),
      ...(search.sort ? { sortBy: search.sort } : {}),
      limit: LIMIT,
    },
    { reactivityKeys: [purchasingKey] },
  );

  return (
    <Page
      title="PO order book"
      description="Every purchase order line: the order book, what is still outstanding and what to chase. Tick Ack when the supplier confirms a line."
    >
      <Section title="Lines">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <SelectFilter
              label="Buyer"
              value={search.buyer}
              options={buyerOptions}
              onChange={(buyer) => setSearch({ buyer })}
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
              options={purchaseOrderCategories}
              onChange={(category) => setSearch({ category })}
            />
            <DateFilter
              label="Ordered from"
              value={search.orderedFrom}
              onChange={(orderedFrom) => setSearch({ orderedFrom })}
            />
            <DateFilter
              label="Ordered to"
              value={search.orderedTo}
              onChange={(orderedTo) => setSearch({ orderedTo })}
            />
            <DateFilter
              label="Due from"
              value={search.dueFrom}
              onChange={(dueFrom) => setSearch({ dueFrom })}
            />
            <DateFilter
              label="Due to"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
            <SearchFilter
              label="Job no."
              className="grid w-32 gap-1.5"
              value={search.job ?? ""}
              onChange={(v) => setSearch({ job: v.trim() || undefined })}
            />
            <CheckboxFilter
              label="Outstanding only"
              checked={!search.all}
              onChange={(checked) => setSearch({ all: checked ? undefined : true })}
            />
            <CheckboxFilter
              label="Unacknowledged only"
              checked={search.unacked ?? false}
              onChange={(checked) => setSearch({ unacked: checked || undefined })}
            />
            <SelectFilter
              label="Sort by"
              value={search.sort}
              options={[["ordered", "Order date"]]}
              allLabel="Due date"
              onChange={(sort) => setSearch({ sort })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columnsFor(showCosts, canEdit)}
                rowKey={(l) => l.id}
                limit={LIMIT}
                empty="No purchase order lines match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
