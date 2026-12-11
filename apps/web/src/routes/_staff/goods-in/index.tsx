import type { GoodsReceiptSummary, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { date, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const GoodsInSearch = Schema.Struct({
  supplier: Schema.optional(Schema.String),
  po: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/goods-in/")({
  validateSearch: Schema.toStandardSchemaV1(GoodsInSearch),
  component: GoodsInPage,
});

const columns: ReadonlyArray<Column<GoodsReceiptSummary>> = [
  { header: "GRN", cell: (r) => <GoodsReceiptLink grnNo={r.grnNo} /> },
  { header: "PO", cell: (r) => <PurchaseOrderLink poNo={r.poNo} /> },
  { header: "Supplier", cell: (r) => <SupplierLink code={r.supplierCode} /> },
  { header: "Received on", cell: (r) => date(r.receivedOn) },
  { header: "Advice no.", cell: (r) => text(r.supplierAdviceNo) },
  { header: "Lines", cell: (r) => r.lineCount, numeric: true },
  { header: "Quantity", cell: (r) => qty(r.totalQuantity), numeric: true },
];

function GoodsInPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const po = Number(search.po);
  const atom = RlOneClient.query("listGoodsReceipts", {
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(Number.isInteger(po) && po > 0 ? { poNo: po } : {}),
    ...(search.from ? { receivedFrom: search.from as IsoDate } : {}),
    ...(search.to ? { receivedTo: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Goods received"
      description="Goods received notes against purchase orders (PCKt006, PCKt025, PCKt029)."
    >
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
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(r) => r.grnNo}
                limit={LIMIT}
                empty="No goods received match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote>
        View only for now: receiving goods against a PO is done through the backend until this
        screen has a goods-in form.
      </ReadOnlyNote>
    </Page>
  );
}
