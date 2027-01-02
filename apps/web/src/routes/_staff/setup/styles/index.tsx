import type { Style } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";

import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { StyleLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { money } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boolean, searchParams, string } from "@/lib/search-params";
import { flutesAtom, stylesAtom } from "@/rpc/estimating";

const StyleDialog = openedLater(() =>
  import("@/components/estimating/style-dialog").then((m) => m.StyleDialog),
);

const stylesSearch = searchParams({
  flute: string,
  retired: boolean,
});

export const Route = createFileRoute("/_staff/setup/styles/")({
  validateSearch: stylesSearch,
  component: StylesPage,
});

const flagsOf = (s: Style) =>
  [
    s.flapRequired && "Flap",
    s.twoDimensional && "2D",
    s.blankLayout?.toUpperCase().replace("_", " "),
    s.dimsMode === "manual" && "Manual dims",
    s.dimsMode === "manual_scores" && "Manual scores",
    s.nonCorrugated && "Non-corrugated",
  ].filter((f): f is string => Boolean(f));

function Flags({ style }: { style: Style }) {
  const flags = flagsOf(style);
  if (flags.length === 0) return <>—</>;
  return (
    <OneLine className="max-w-72" text={flags.join(", ")}>
      {flags.map((f) => (
        <Badge key={f} variant="outline" className="mr-1 font-normal">
          {f}
        </Badge>
      ))}
    </OneLine>
  );
}

const columns: ReadonlyArray<Column<Style>> = [
  {
    header: "Style",
    cell: (s) => <StyleLink styleId={s.id}>{s.styleNo}</StyleLink>,
    sort: (s) => s.styleNo,
  },
  {
    header: "Flute",
    cell: (s) => <span className="font-mono">{s.fluteCode}</span>,
    sort: (s) => s.fluteCode,
  },
  {
    header: "Description",
    cell: (s) => <OneLine fill>{s.description}</OneLine>,
    sort: (s) => s.description,
    className: fillColumn,
  },
  {
    header: "Flags",
    cell: (s) => <Flags style={s} />,
    sort: (s) => flagsOf(s).join(", "),
    priority: 2,
  },
  {
    header: "Min job value",
    cell: (s) => money(s.minJobValue),
    sort: (s) => s.minJobValue,
    numeric: true,
  },
  {
    header: "Status",
    cell: (s) => <StatusBadge status={s.live ? "live" : "inactive"} />,
    sort: (s) => (s.live ? 0 : 1),
  },
];

function StylesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const [creating, setCreating] = useState(false);
  const access = useAccess();
  // The minimum job value is a selling price.
  const shown = access.can("prices.view")
    ? columns
    : columns.filter((c) => c.header !== "Min job value");
  const atom = stylesAtom({
    ...(search.flute ? { fluteCode: search.flute } : {}),
    ...(search.retired ? { includeRetired: true } : {}),
  });

  return (
    <Page
      title="Styles"
      history="styles"
      description="Box styles per flute, with the standard route new items copy."
      actions={
        access.canCall("createStyle") && (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New style
          </Button>
        )
      }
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
                columns={shown}
                rowKey={(s) => s.id}
                linkRows
                empty="No styles yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <StyleDialog open={creating} style={null} onOpenChange={setCreating} />
    </Page>
  );
}
