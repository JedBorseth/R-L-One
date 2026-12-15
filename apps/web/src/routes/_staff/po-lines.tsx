import { useAtomValue } from "@effect/atom-react";
import { type IsoDate, type PurchaseOrderBookLine, PurchaseOrderType } from "@rl-one/domain";
import { purchaseOrderTypes } from "@rl-one/domain/literals";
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
import { JobLink, PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { date, label, money, qty, text } from "@/lib/format";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { buyersAtom } from "@/rpc/suppliers";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const poLinesSearch = searchParams({
  supplier: string,
  buyer: string,
  type: literal(purchaseOrderTypes),
  /** Outstanding only is the default; `all: true` lifts it. */
  all: boolean,
  dueFrom: string,
  dueTo: string,
  job: string,
});

export const Route = createFileRoute("/_staff/po-lines")({
  validateSearch: poLinesSearch,
  component: PoLinesPage,
});

const columns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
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
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Received", cell: (l) => qty(l.receivedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstandingQty), numeric: true },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Value", cell: (l) => money(l.value), numeric: true },
  { header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
];

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Value");

function PoLinesPage() {
  const showCosts = useAccess().can("costs.view");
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
  const atom = RlOneClient.query("listPurchaseOrderLines", {
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(search.buyer ? { buyerCode: search.buyer } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.all ? {} : { outstandingOnly: true }),
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(Number.isInteger(job) && job > 0 ? { worksOrderNo: job } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="PO order book"
      description="Every purchase order line: the order book, what is still outstanding and what to chase."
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
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={showCosts ? columns : columnsWithoutCosts}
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
