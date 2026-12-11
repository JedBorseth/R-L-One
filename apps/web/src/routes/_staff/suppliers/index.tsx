import type { Supplier } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { SupplierLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const SuppliersSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  outworker: Schema.optional(Schema.Boolean),
  inactive: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/suppliers/")({
  validateSearch: Schema.toStandardSchemaV1(SuppliersSearch),
  component: SuppliersPage,
});

const columns: ReadonlyArray<Column<Supplier>> = [
  { header: "Code", cell: (s) => <SupplierLink code={s.code} /> },
  { header: "Name", cell: (s) => s.name },
  { header: "Postcode", cell: (s) => text(s.postcode) },
  { header: "Phone", cell: (s) => text(s.phone) },
  { header: "Email", cell: (s) => text(s.email) },
  { header: "Currency", cell: (s) => s.currencyCode },
  { header: "Outworker", cell: (s) => (s.isOutworker ? "Yes" : "") },
  { header: "", cell: (s) => (s.inactive ? <StatusBadge status="inactive" /> : null) },
];

function SuppliersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listSuppliers", {
    ...(search.q ? { search: search.q } : {}),
    ...(search.outworker ? { isOutworker: true } : {}),
    ...(search.inactive ? {} : { inactive: false }),
    limit: LIMIT,
  });

  return (
    <Page
      title="Suppliers"
      description="Supplier accounts (OrderlineBOX Supplier Details, POPm004)."
    >
      <Section title="Accounts">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Code, name or postcode"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
            <CheckboxFilter
              label="Outworkers only"
              checked={search.outworker ?? false}
              onChange={(outworker) => setSearch({ outworker: outworker || undefined })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(s) => s.code}
                limit={LIMIT}
                empty="No suppliers yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
