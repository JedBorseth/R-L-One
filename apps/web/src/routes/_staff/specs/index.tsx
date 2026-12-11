import { SpecStatus, type SpecSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { size, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const SpecsSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  status: Schema.optional(SpecStatus),
  customer: Schema.optional(Schema.String),
  archived: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/specs/")({
  validateSearch: Schema.toStandardSchemaV1(SpecsSearch),
  component: SpecsPage,
});

const specColumns: ReadonlyArray<Column<SpecSummary>> = [
  { header: "Spec", cell: (s) => <SpecLink specNo={s.specNo} /> },
  { header: "Customer", cell: (s) => <CustomerLink code={s.customerCode} /> },
  { header: "Customer ref", cell: (s) => text(s.customerRef) },
  { header: "Description", cell: (s) => text(s.description), className: "max-w-xs truncate" },
  {
    header: "Style / flute",
    cell: (s) => (s.styleNo || s.fluteCode ? `${s.styleNo ?? "—"} / ${s.fluteCode ?? "—"}` : "—"),
  },
  { header: "Size (L × W × D)", cell: (s) => size(s.length16ths, s.width16ths, s.depth16ths) },
  { header: "Grade", cell: (s) => text(s.grade) },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
];

function SpecsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listSpecs", {
    ...(search.q ? { search: search.q } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.archived ? { archived: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Specifications"
      description='Quotes and product specs (PCKt001). The price approval queue is status "unapproved".'
      actions={
        <Button variant="outline" asChild>
          <Link to="/specs/by-size">Search by size</Link>
        </Button>
      }
    >
      <Section title="Catalogue">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Spec no., ref or description"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={SpecStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <CheckboxFilter
              label="Archived"
              checked={search.archived ?? false}
              onChange={(archived) => setSearch({ archived: archived || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={specColumns}
                rowKey={(s) => s.specNo}
                limit={LIMIT}
                empty="No specifications match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
