import type { Style } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { StyleLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { money, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const StylesSearch = Schema.Struct({
  flute: Schema.optional(Schema.String),
  retired: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/setup/styles/")({
  validateSearch: Schema.toStandardSchemaV1(StylesSearch),
  component: StylesPage,
});

function Flags({ style: s }: { style: Style }) {
  const flags = [
    s.flapRequired && "Flap",
    s.twoDimensional && "2D",
    s.manualDimensions && "Manual dims",
    s.nonCorrugated && "Non-corrugated",
  ].filter((f): f is string => Boolean(f));
  if (flags.length === 0) return <>—</>;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <Badge key={f} variant="outline" className="font-normal">
          {f}
        </Badge>
      ))}
    </span>
  );
}

const columns: ReadonlyArray<Column<Style>> = [
  {
    header: "Style",
    cell: (s) => <StyleLink styleId={s.id}>{s.styleNo}</StyleLink>,
  },
  { header: "Flute", cell: (s) => <span className="font-mono">{s.fluteCode}</span> },
  { header: "Description", cell: (s) => text(s.description) },
  { header: "Flags", cell: (s) => <Flags style={s} /> },
  { header: "Min job value", cell: (s) => money(s.minJobValue), numeric: true },
  { header: "Status", cell: (s) => <StatusBadge status={s.live ? "live" : "inactive"} /> },
];

function StylesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const flutesAtom = RlOneClient.query("listFlutes", {});
  const atom = RlOneClient.query("listStyles", {
    ...(search.flute ? { fluteCode: search.flute } : {}),
    ...(search.retired ? { includeRetired: true } : {}),
  });

  return (
    <Page
      title="Styles"
      description="Box styles per flute (PCKm003) with the standard route new specs copy."
    >
      <Section title="Styles">
        <div className="space-y-4">
          <FilterBar>
            <QueryView atom={flutesAtom} loading={null}>
              {(flutes) => (
                <SelectFilter
                  label="Flute"
                  value={search.flute}
                  options={flutes.map(
                    (f) => [f.code, `${f.code} ${f.description}`.trim()] as const,
                  )}
                  onChange={(flute) => setSearch({ flute })}
                />
              )}
            </QueryView>
            <CheckboxFilter
              label="Include retired"
              checked={search.retired ?? false}
              onChange={(retired) => setSearch({ retired: retired || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(s) => s.id}
                empty="No styles yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
