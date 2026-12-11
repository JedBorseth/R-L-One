import { type SpecSample, SpecSampleStatus } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const SamplesSearch = Schema.Struct({
  status: Schema.optional(SpecSampleStatus),
  customer: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/samples")({
  validateSearch: Schema.toStandardSchemaV1(SamplesSearch),
  component: SamplesPage,
});

const columns: ReadonlyArray<Column<SpecSample>> = [
  { header: "Spec", cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} /> },
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true },
  { header: "Customer", cell: (s) => <CustomerLink code={s.customerCode} /> },
  { header: "Requested", cell: (s) => `${date(s.requestedOn)} · ${text(s.requestedBy)}` },
  { header: "Due", cell: (s) => date(s.dueOn) },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  {
    header: "Reply",
    cell: (s) =>
      s.repliedOn ? `${date(s.repliedOn)} · ${text(s.repliedBy)}: ${text(s.replyNotes)}` : "—",
    className: "max-w-sm whitespace-normal",
  },
];

function SamplesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listSpecSamples", {
    ...(search.status ? { status: search.status } : {}),
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Samples"
      description="Sample requests and customer replies (Samples List, PCKe023)."
    >
      <Section title="Sample requests">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status}
              options={SpecSampleStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(s) => s.id}
                limit={LIMIT}
                empty="No samples match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
