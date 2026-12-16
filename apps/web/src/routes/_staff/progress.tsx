import { createFileRoute, Link, type LinkProps, redirect } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { label } from "@/lib/format";
import { type Program, programs } from "@/lib/parity";
import { type Area, areas, type Level, levels, plans } from "@/lib/parity-levels";
import { literal, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";

/** Ordered: one hue, darker is further along; nothing built is neutral. */
const levelStyle: Record<Level, { label: string; hint: string; swatch: string; badge: string }> = {
  done: {
    label: "Done",
    hint: "browser-tested, no gaps left",
    swatch: "bg-emerald-800 dark:bg-emerald-300",
    badge: "bg-emerald-800 text-white dark:bg-emerald-300 dark:text-emerald-950",
  },
  e2e: {
    label: "Tested",
    hint: "browser-tested, gaps left",
    swatch: "bg-emerald-600 dark:bg-emerald-500",
    badge: "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950",
  },
  ui: {
    label: "Screen",
    hint: "a staff screen, not browser-tested",
    swatch: "bg-emerald-400 dark:bg-emerald-700",
    badge: "bg-emerald-200 text-emerald-950 dark:bg-emerald-800 dark:text-emerald-50",
  },
  api: {
    label: "Backend only",
    hint: "the API does it; no screen yet",
    swatch: "bg-emerald-200 dark:bg-emerald-900",
    badge:
      "bg-emerald-50 text-emerald-950 ring-1 ring-emerald-300 dark:bg-emerald-950 dark:text-emerald-100 dark:ring-emerald-800",
  },
  none: {
    label: "Not built",
    hint: "nothing yet",
    swatch: "bg-zinc-200 dark:bg-zinc-700",
    badge: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
};

const progressSearch = searchParams({
  q: string,
  level: literal(levels),
  area: literal(areas),
  plan: literal(plans),
});

export const Route = createFileRoute("/_staff/progress")({
  validateSearch: progressSearch,
  // Not for staff using RL One: production has no link to it, and an old one goes home.
  beforeLoad: ({ context }) => {
    if (context.user.production) throw redirect({ to: "/" });
  },
  component: ProgressPage,
});

const countBy = (rows: ReadonlyArray<Program>) => {
  const counts: Record<Level, number> = { done: 0, e2e: 0, ui: 0, api: 0, none: 0 };
  for (const row of rows) counts[row.level]++;
  return counts;
};

function LevelBadge({ level }: { level: Level }) {
  return (
    <Badge variant="secondary" className={cn("font-normal", levelStyle[level].badge)}>
      {levelStyle[level].label}
    </Badge>
  );
}

/** A 100% bar of one area's programs by level, with a hover title per segment. */
function ProgressBar({ rows, name }: { rows: ReadonlyArray<Program>; name: string }) {
  const counts = countBy(rows);
  return (
    <div
      className="bg-background flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
      role="img"
      aria-label={`${name}: ${levels.map((l) => `${counts[l]} ${levelStyle[l].label.toLowerCase()}`).join(", ")}`}
    >
      {levels
        .filter((l) => counts[l] > 0)
        .map((l) => (
          <div
            key={l}
            className={cn("h-full first:rounded-l-full last:rounded-r-full", levelStyle[l].swatch)}
            style={{ width: `${(counts[l] / rows.length) * 100}%` }}
            title={`${levelStyle[l].label}: ${counts[l]} of ${rows.length}`}
          />
        ))}
    </div>
  );
}

const columns: ReadonlyArray<Column<Program>> = [
  { header: "Program", cell: (p) => <span className="font-mono text-xs">{p.code}</span> },
  { header: "OrderlineBOX menu", cell: (p) => p.labels.join(" / ") },
  { header: "Area", cell: (p) => label(p.area), className: "text-muted-foreground" },
  { header: "Plan", cell: (p) => p.plan, className: "text-muted-foreground whitespace-nowrap" },
  { header: "RL One", cell: (p) => <LevelBadge level={p.level} /> },
  {
    header: "Where",
    cell: (p) =>
      p.pages.length === 0 ? (
        "—"
      ) : (
        <div className="flex flex-col">
          {p.pages.map((page) => (
            <Link
              key={page}
              // Paths come from the tracker's route files, which `pnpm parity check` verifies.
              to={page as NonNullable<LinkProps["to"]>}
              className="text-primary underline-offset-4 hover:underline"
            >
              {page}
            </Link>
          ))}
        </div>
      ),
  },
  {
    header: "Gaps, or why not yet",
    cell: (p) =>
      p.notes.length === 0 ? (
        ""
      ) : (
        <ul className="list-disc space-y-1 pl-4">
          {p.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ),
    className: "text-muted-foreground min-w-72 max-w-xl whitespace-normal text-xs",
  },
];

const phase1 = programs.filter((p) => p.plan === "phase-1");

function ProgressPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const totals = countBy(programs);
  const q = search.q?.toLowerCase();
  const rows = programs.filter(
    (p) =>
      (!search.level || p.level === search.level) &&
      (!search.area || p.area === search.area) &&
      (!search.plan || p.plan === search.plan) &&
      (!q || `${p.code} ${p.labels.join(" ")} ${p.notes.join(" ")}`.toLowerCase().includes(q)),
  );
  const shownAreas = areas.filter((a) => programs.some((p) => p.area === a));

  return (
    <Page
      title="Progress vs OrderlineBOX"
      description={`Every OrderlineBOX program (${programs.length}) and how far RL One is with it, from the parity tracker. ${phase1.length} are planned for phase 1.`}
    >
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {levels.map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setSearch({ level: search.level === l ? undefined : l })}
            className={cn(
              "bg-card rounded-xl border p-4 text-left transition-colors hover:bg-accent",
              search.level === l && "ring-ring ring-2",
            )}
          >
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <span className={cn("size-3 rounded-sm", levelStyle[l].swatch)} />
              {levelStyle[l].label}
            </div>
            <div className="mt-2 text-3xl font-semibold tabular-nums">{totals[l]}</div>
            <div className="text-muted-foreground text-xs">{levelStyle[l].hint}</div>
          </button>
        ))}
      </div>

      <Section
        title="By area"
        description="Phase 1 programs only. The gaps column lists what each one still lacks."
      >
        <div className="mb-4 flex flex-wrap gap-4 text-xs">
          {levels.map((l) => (
            <span key={l} className="text-muted-foreground flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-sm", levelStyle[l].swatch)} />
              {levelStyle[l].label}
            </span>
          ))}
        </div>
        <div className="grid gap-3">
          {shownAreas.map((area: Area) => {
            const areaRows = phase1.filter((p) => p.area === area);
            if (areaRows.length === 0) return null;
            const counts = countBy(areaRows);
            const onScreen = counts.done + counts.e2e + counts.ui;
            return (
              <button
                key={area}
                type="button"
                onClick={() =>
                  setSearch({
                    area: search.area === area ? undefined : area,
                    plan: search.area === area ? undefined : "phase-1",
                  })
                }
                className={cn(
                  "grid items-center gap-x-4 gap-y-1 rounded-md px-2 py-1.5 text-left hover:bg-accent sm:grid-cols-[10rem_1fr_9rem]",
                  search.area === area && "bg-accent",
                )}
              >
                <span className="text-sm">{label(area)}</span>
                <ProgressBar rows={areaRows} name={label(area)} />
                <span className="text-muted-foreground text-xs tabular-nums sm:text-right">
                  {onScreen} of {areaRows.length} on screen
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Every program">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Program, menu or gap"
              value={search.q ?? ""}
              onChange={(value) => setSearch({ q: value || undefined })}
            />
            <SelectFilter
              label="RL One"
              value={search.level}
              options={levels.map((l) => [l, levelStyle[l].label] as const)}
              onChange={(level) => setSearch({ level })}
            />
            <SelectFilter
              label="Area"
              value={search.area}
              options={shownAreas.map((a) => [a, label(a)] as const)}
              onChange={(area) => setSearch({ area })}
            />
            <SelectFilter
              label="Plan"
              value={search.plan}
              options={plans}
              onChange={(plan) => setSearch({ plan })}
            />
          </FilterBar>
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(p) => p.code}
            empty="No programs match."
          />
        </div>
      </Section>
    </Page>
  );
}
