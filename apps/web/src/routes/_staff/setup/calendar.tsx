import type { CalendarDay, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { addDays, date, qty, text, todayIso } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const CalendarSearch = Schema.Struct({
  machine: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/setup/calendar")({
  validateSearch: Schema.toStandardSchemaV1(CalendarSearch),
  component: CalendarPage,
});

const columns: ReadonlyArray<Column<CalendarDay>> = [
  { header: "Day", cell: (d) => date(d.day) },
  {
    header: "Machine",
    cell: (d) => (d.machineCode ? <span className="font-mono">{d.machineCode}</span> : "Plant"),
  },
  { header: "Hours", cell: (d) => (d.hours === 0 ? "Closed" : qty(d.hours)), numeric: true },
  { header: "Note", cell: (d) => text(d.note) },
];

function CalendarPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const from = search.from ?? todayIso();
  const to = search.to ?? addDays(from, 90);
  const machine = search.machine?.trim().toUpperCase();
  const machineCode = machine && /^[A-Z0-9]{1,6}$/.test(machine) ? machine : undefined;

  const atom = RlOneClient.query("listCalendarDays", {
    ...(machineCode ? { machineCode, includePlant: true } : {}),
    from: from as IsoDate,
    to: to as IsoDate,
  });

  return (
    <Page
      title="Production calendar"
      description="Working-hours exceptions (WIPm016): holidays, closed days and overtime, for the plant or one machine. A day without an entry is a normal day."
    >
      <Section title="Exceptions">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Machine"
              placeholder="Blank for the plant"
              value={search.machine ?? ""}
              onChange={(value) => setSearch({ machine: value || undefined })}
              className="grid w-full gap-1.5 sm:w-44"
            />
            <DateFilter
              label="From"
              value={from}
              onChange={(value) => setSearch({ from: value })}
            />
            <DateFilter label="To" value={to} onChange={(value) => setSearch({ to: value })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(d) => d.id}
                empty="No exceptions in this range: every day is a normal working day."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
