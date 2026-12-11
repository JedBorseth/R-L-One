import { type StockPart, StockPartKind } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { inches, label, money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const StockSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  kind: Schema.optional(StockPartKind),
  customer: Schema.optional(Schema.String),
  inStock: Schema.optional(Schema.Boolean),
  inactive: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/stock/")({
  validateSearch: Schema.toStandardSchemaV1(StockSearch),
  component: StockPage,
});

const columns: ReadonlyArray<Column<StockPart>> = [
  {
    header: "Part",
    cell: (p) => (
      <span className="flex items-center gap-1">
        <PartLink partId={p.id}>{p.partNo}</PartLink>
        {!p.active && <StatusBadge status="inactive" />}
      </span>
    ),
  },
  { header: "Kind", cell: (p) => label(p.kind) },
  { header: "Description", cell: (p) => text(p.description), className: "max-w-xs truncate" },
  {
    header: "Customer",
    cell: (p) => (p.customerCode ? <CustomerLink code={p.customerCode} /> : "—"),
  },
  { header: "Grade", cell: (p) => text(p.grade) },
  {
    header: "Sheet",
    cell: (p) =>
      p.deckle16ths != null && p.chop16ths != null
        ? `${inches(p.deckle16ths)} × ${inches(p.chop16ths)}`
        : "—",
  },
  { header: "Unit", cell: (p) => p.unitCode },
  { header: "Physical", cell: (p) => qty(p.physical), numeric: true },
  { header: "Allocated", cell: (p) => qty(p.allocated), numeric: true },
  { header: "Free", cell: (p) => qty(p.free), numeric: true },
  { header: "On order", cell: (p) => qty(p.onOrder), numeric: true },
  { header: "Min", cell: (p) => qty(p.minStock), numeric: true },
  { header: "Sheet cost", cell: (p) => money(p.sheetCost), numeric: true },
];

function StockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listParts", {
    ...(search.kind ? { kind: search.kind } : {}),
    ...(search.q ? { search: search.q } : {}),
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.inStock ? { inStockOnly: true } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Parts and stock"
      description="Finished parts, board and other stocked items with their stock figures (Finished Parts and Material Stock Lists)."
      actions={
        <>
          <Button variant="outline" size="sm" asChild>
            <Link to="/stock/pallets">Pallets</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/stock/movements">Stock audit</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/stock/valuation">Valuation and minimums</Link>
          </Button>
        </>
      }
    >
      <Section title="Parts">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Part number or description"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
            <SelectFilter
              label="Kind"
              value={search.kind}
              options={StockPartKind.literals}
              onChange={(kind) => setSearch({ kind })}
            />
            <SearchFilter
              label="Customer"
              placeholder="Account code"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <CheckboxFilter
              label="In stock only"
              checked={search.inStock ?? false}
              onChange={(inStock) => setSearch({ inStock: inStock || undefined })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(parts) => (
              <DataTable
                rows={parts}
                columns={columns}
                rowKey={(p) => p.id}
                limit={LIMIT}
                empty="No parts match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
