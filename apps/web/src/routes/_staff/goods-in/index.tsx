import type { GoodsReceiptSummary, IsoDate } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PackageOpenIcon } from "lucide-react";
import { Anchor } from "@/components/app/anchor";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { FollowUpList } from "@/components/purchasing/follow-ups";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { date, qty } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { searchParams, string } from "@/lib/search-params";
import { purchaseFollowUpsAtom } from "@/rpc/purchasing";

const goodsInSearch = searchParams({
  supplier: string,
  po: string,
  from: string,
  to: string,
});

export const Route = createFileRoute("/_staff/goods-in/")({
  validateSearch: goodsInSearch,
  component: GoodsInPage,
});

const columns: ReadonlyArray<Column<GoodsReceiptSummary>> = [
  {
    header: "GRN",
    cell: (r) => (
      <span className="inline-flex items-center gap-2">
        <GoodsReceiptLink grnNo={r.grnNo} />
        {r.cancelledAt !== null && (
          <span
            className="bg-muted text-muted-foreground rounded px-1.5 text-xs"
            title={r.cancelReason || undefined}
          >
            Cancelled
          </span>
        )}
      </span>
    ),
    sort: (r) => r.grnNo,
    csv: [
      { header: "GRN", value: (r) => r.grnNo },
      { header: "Cancelled", value: (r) => (r.cancelledAt === null ? null : "Yes") },
    ],
  },
  { header: "PO", cell: (r) => <PurchaseOrderLink poNo={r.poNo} />, sort: (r) => r.poNo },
  {
    header: "Supplier",
    cell: (r) => <SupplierLink code={r.supplierCode} />,
    sort: (r) => r.supplierCode,
  },
  { header: "Received on", cell: (r) => date(r.receivedOn), sort: (r) => r.receivedOn },
  {
    header: "Advice no.",
    cell: (r) => <OneLine text={r.supplierAdviceNo} />,
    csv: (r) => r.supplierAdviceNo,
  },
  { header: "Lines", cell: (r) => r.lineCount, numeric: true, sort: (r) => r.lineCount },
  {
    header: "Quantity",
    // A cancelled receipt took its goods back out: what it had booked, struck through.
    cell: (r) =>
      r.cancelledAt === null ? (
        qty(r.totalQuantity)
      ) : (
        <span className="text-muted-foreground line-through">{qty(r.totalQuantity)}</span>
      ),
    numeric: true,
    sort: (r) => r.totalQuantity,
  },
];

function GoodsInPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const po = Number(search.po);
  const list = pagedQuery(
    "pageGoodsReceipts",
    {
      ...(search.supplier ? { supplierCode: search.supplier } : {}),
      ...(Number.isInteger(po) && po > 0 ? { poNo: po } : {}),
      ...(search.from ? { receivedFrom: search.from as IsoDate } : {}),
      ...(search.to ? { receivedTo: search.to as IsoDate } : {}),
    },
    { rowKey: (r) => r.grnNo },
  );

  return (
    <Page
      title="Goods received"
      description="Goods received against purchase orders."
      actions={
        <Button variant="outline" asChild>
          <Link to="/goods-in/by-supplier">
            <PackageOpenIcon />
            Receive by supplier
          </Link>
        </Button>
      }
    >
      <Anchor id="follow-ups">
        <Section
          title="Supplier follow-ups"
          description="Damaged or over-received goods to ask credit for, and lines closed short to ask the supplier to send the rest."
        >
          <div>
            <QueryView atom={purchaseFollowUpsAtom({ openOnly: true })}>
              {(followUps) => (
                <FollowUpList
                  followUps={followUps}
                  showOrder
                  empty="Nothing open: every follow-up has been cleared."
                />
              )}
            </QueryView>
          </div>
        </Section>
      </Anchor>
      <Section title="Receipts">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Supplier code"
              className="grid w-36 gap-1.5"
              value={search.supplier ?? ""}
              onChange={(v) => setSearch({ supplier: v.trim().toUpperCase() || undefined })}
            />
            <SearchFilter
              label="PO no."
              className="grid w-32 gap-1.5"
              value={search.po ?? ""}
              onChange={(v) => setSearch({ po: v.trim() || undefined })}
            />
            <DateFilter
              label="Received from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter
              label="Received to"
              value={search.to}
              onChange={(to) => setSearch({ to })}
            />
          </FilterBar>
          <PagedView query={list} noun="receipts">
            {(rows) => (
              <DataTable
                rows={rows}
                exportAs="goods-in"
                columns={columns}
                rowKey={(r) => r.grnNo}
                linkRows
                empty="No goods received match."
              />
            )}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
