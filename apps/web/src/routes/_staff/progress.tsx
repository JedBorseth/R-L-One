import { createFileRoute, Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { type CoverageRow, type CoverageStatus, coverage } from "@/lib/orderline-coverage";
import { cn } from "@/lib/utils";

const statuses = [
  "screen",
  "view",
  "api",
  "later",
] as const satisfies ReadonlyArray<CoverageStatus>;

/** Ordered: one hue, darker is further along; not built is neutral. */
const statusStyle: Record<CoverageStatus, { label: string; swatch: string; badge: string }> = {
  screen: {
    label: "Done in RL One",
    swatch: "bg-emerald-700 dark:bg-emerald-400",
    badge: "bg-emerald-700 text-white dark:bg-emerald-400 dark:text-emerald-950",
  },
  view: {
    label: "View only",
    swatch: "bg-emerald-500 dark:bg-emerald-600",
    badge: "bg-emerald-200 text-emerald-950 dark:bg-emerald-800 dark:text-emerald-50",
  },
  api: {
    label: "Backend only",
    swatch: "bg-emerald-300 dark:bg-emerald-800",
    badge:
      "bg-emerald-50 text-emerald-950 ring-1 ring-emerald-300 dark:bg-emerald-950 dark:text-emerald-100 dark:ring-emerald-800",
  },
  later: {
    label: "Not built yet",
    swatch: "bg-zinc-200 dark:bg-zinc-700",
    badge: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
};

const ProgressSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(statuses)),
  section: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/progress")({
  validateSearch: Schema.toStandardSchemaV1(ProgressSearch),
  component: ProgressPage,
});

const sections = [...new Set(coverage.map((row) => row.section))];

const countBy = (rows: ReadonlyArray<CoverageRow>) => {
  const counts: Record<CoverageStatus, number> = { screen: 0, view: 0, api: 0, later: 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
};

function StatusBadge({ status }: { status: CoverageStatus }) {
  return (
    <Badge variant="secondary" className={cn("font-normal", statusStyle[status].badge)}>
      {statusStyle[status].label}
    </Badge>
  );
}

/** A 100% bar of one menu's entries by status, with a hover title per segment. */
function ProgressBar({ rows, name }: { rows: ReadonlyArray<CoverageRow>; name: string }) {
  const counts = countBy(rows);
  return (
    <div
      className="bg-background flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
      role="img"
      aria-label={`${name}: ${statuses.map((s) => `${counts[s]} ${statusStyle[s].label.toLowerCase()}`).join(", ")}`}
    >
      {statuses
        .filter((s) => counts[s] > 0)
        .map((s) => (
          <div
            key={s}
            className={cn("h-full first:rounded-l-full last:rounded-r-full", statusStyle[s].swatch)}
            style={{ width: `${(counts[s] / rows.length) * 100}%` }}
            title={`${statusStyle[s].label}: ${counts[s]} of ${rows.length}`}
          />
        ))}
    </div>
  );
}

const columns: ReadonlyArray<Column<CoverageRow>> = [
  { header: "Menu", cell: (r) => r.section, className: "text-muted-foreground" },
  { header: "Program", cell: (r) => <span className="font-mono text-xs">{r.program}</span> },
  { header: "OrderlineBOX screen", cell: (r) => r.label },
  { header: "RL One", cell: (r) => <StatusBadge status={r.status} /> },
  {
    header: "Where",
    cell: (r) =>
      r.to ? (
        <Link to={r.to} className="text-primary underline-offset-4 hover:underline">
          {r.to}
        </Link>
      ) : (
        "—"
      ),
  },
  {
    header: "Note",
    cell: (r) => r.note ?? "",
    className: "text-muted-foreground max-w-md whitespace-normal",
  },
];

function ProgressPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const totals = countBy(coverage);
  const q = search.q?.toLowerCase();
  const rows = coverage.filter(
    (r) =>
      (!search.status || r.status === search.status) &&
      (!search.section || r.section === search.section) &&
      (!q || `${r.program} ${r.label} ${r.note ?? ""}`.toLowerCase().includes(q)),
  );

  return (
    <Page
      title="Progress vs OrderlineBOX"
      description={`Every OrderlineBOX menu entry (${coverage.length}) and where RL One is with it.`}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statuses.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSearch({ status: search.status === s ? undefined : s })}
            className={cn(
              "bg-card rounded-xl border p-4 text-left transition-colors hover:bg-accent",
              search.status === s && "ring-ring ring-2",
            )}
          >
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <span className={cn("size-3 rounded-sm", statusStyle[s].swatch)} />
              {statusStyle[s].label}
            </div>
            <div className="mt-2 text-3xl font-semibold tabular-nums">{totals[s]}</div>
            <div className="text-muted-foreground text-xs">
              {Math.round((totals[s] / coverage.length) * 100)}% of menu entries
            </div>
          </button>
        ))}
      </div>

      <Section
        title="By OrderlineBOX menu"
        description="Done means the RL One page does the job; view only means the page shows the data and the backend makes the changes; backend only means there is no page yet."
      >
        <div className="mb-4 flex flex-wrap gap-4 text-xs">
          {statuses.map((s) => (
            <span key={s} className="text-muted-foreground flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-sm", statusStyle[s].swatch)} />
              {statusStyle[s].label}
            </span>
          ))}
        </div>
        <div className="grid gap-3">
          {sections.map((section) => {
            const sectionRows = coverage.filter((r) => r.section === section);
            const counts = countBy(sectionRows);
            const shown = counts.screen + counts.view;
            return (
              <button
                key={section}
                type="button"
                onClick={() =>
                  setSearch({ section: search.section === section ? undefined : section })
                }
                className={cn(
                  "grid items-center gap-x-4 gap-y-1 rounded-md px-2 py-1.5 text-left hover:bg-accent sm:grid-cols-[16rem_1fr_7rem]",
                  search.section === section && "bg-accent",
                )}
              >
                <span className="text-sm">{section}</span>
                <ProgressBar rows={sectionRows} name={section} />
                <span className="text-muted-foreground text-xs tabular-nums sm:text-right">
                  {shown} of {sectionRows.length} in RL One
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Every menu entry">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Program, screen or note"
              value={search.q ?? ""}
              onChange={(value) => setSearch({ q: value || undefined })}
            />
            <SelectFilter
              label="RL One"
              value={search.status}
              options={statuses.map((s) => [s, statusStyle[s].label] as const)}
              onChange={(status) => setSearch({ status })}
            />
            <SelectFilter
              label="Menu"
              value={search.section}
              options={sections}
              onChange={(section) => setSearch({ section })}
            />
          </FilterBar>
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(r) => `${r.section}|${r.program}|${r.label}`}
            empty="No menu entries match."
          />
        </div>
      </Section>
    </Page>
  );
}
