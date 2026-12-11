import type { IsoDate, ProductionBooking } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { JobLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { dateTime, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const BookingsSearch = Schema.Struct({
  machine: Schema.optional(Schema.String),
  job: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/bookings")({
  validateSearch: Schema.toStandardSchemaV1(BookingsSearch),
  component: BookingsPage,
});

const columns: ReadonlyArray<Column<ProductionBooking>> = [
  { header: "Booked at", cell: (b) => dateTime(b.bookedAt) },
  { header: "Job", cell: (b) => <JobLink woNo={b.woNo} /> },
  { header: "Seq", cell: (b) => b.seq, numeric: true },
  { header: "Machine", cell: (b) => b.machineCode },
  { header: "Op", cell: (b) => text(b.operationCode) },
  { header: "Good", cell: (b) => qty(b.goodQty), numeric: true },
  { header: "Scrap", cell: (b) => qty(b.scrapQty), numeric: true },
  { header: "Setup h", cell: (b) => qty(b.setupHours), numeric: true },
  { header: "Run h", cell: (b) => qty(b.runHours), numeric: true },
  { header: "Down h", cell: (b) => qty(b.downHours), numeric: true },
  { header: "Operator", cell: (b) => text(b.operatorCode) },
  { header: "Reason", cell: (b) => text(b.reasonCode) },
  {
    header: "Notes",
    cell: (b) => (b.correctsId ? `Corrects #${b.correctsId}. ${b.notes}` : text(b.notes)),
    className: "max-w-xs whitespace-normal",
  },
];

function BookingsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const job = Number(search.job);
  const atom = RlOneClient.query("listBookings", {
    ...(search.machine ? { machineCode: search.machine } : {}),
    ...(Number.isInteger(job) && job > 0 ? { woNo: job } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Production bookings"
      description="Good, scrap and time booked against operations (PCKt003, PCKt036)."
    >
      <Section title="Bookings">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Machine"
              className="grid w-28 gap-1.5"
              value={search.machine ?? ""}
              onChange={(v) => setSearch({ machine: v.trim().toUpperCase() || undefined })}
            />
            <SearchFilter
              label="Job no."
              className="grid w-32 gap-1.5"
              value={search.job ?? ""}
              onChange={(v) => setSearch({ job: v.trim() || undefined })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(b) => b.id}
                limit={LIMIT}
                empty="No bookings match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
