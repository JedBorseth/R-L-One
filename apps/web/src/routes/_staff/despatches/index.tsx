import { despatchStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import type { BolsSearch } from "@/components/despatch/bols-search";
import { BolsView } from "@/components/despatch/bols-view";
import { ShippedLinesView } from "@/components/despatch/shipped-lines-view";
import { Page, Section } from "@/components/page";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { boolean, code, literal, number, searchParams, string } from "@/lib/search-params";

export const Route = createFileRoute("/_staff/despatches/")({
  validateSearch: searchParams({
    /** "lines": a row per shipped line, with whether it went on time; else a row per BOL. */
    view: literal(["lines"] as const),
    customer: string,
    order: number,
    from: string,
    to: string,
    /** The BOL view's own filters. A BOL number searched for may arrive as a number. */
    q: code,
    status: literal(despatchStatuses),
    /** "missing": only confirmed despatches still waiting for their signed proof of delivery. */
    proof: literal(["missing"] as const),
    /** "open": only BOLs whose delivery went wrong and nobody has dealt with yet. */
    problem: literal(["open"] as const),
    /** "waiting": only customer pickups marked ready and not collected, oldest first. */
    pickup: literal(["waiting"] as const),
    /** The shipped lines view's own filters. */
    bol: number,
    style: code,
    late: boolean,
    boughtIn: boolean,
    /** Show each line's weight instead of its value. */
    show: literal(["value", "weight"] as const),
    sort: literal(["date", "note", "order"] as const),
  }),
  component: DespatchesPage,
});

const viewLabels = { bols: "By BOL", lines: "By shipped line" } as const;

/**
 * Every shipment, by BOL or line by line. One screen for what were three lists of the same
 * shipments (docs/departures.md, "One BOLs screen").
 */
function DespatchesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<BolsSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const view = search.view ?? "bols";

  return (
    <Page
      title="BOLs"
      description="Every BOL, newest first, or line by line with what went early, on time or late."
    >
      <Section
        title={view === "lines" ? "Shipped lines" : "All BOLs"}
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="View"
            className="print:hidden"
            value={view}
            onValueChange={(next) =>
              next && setSearch({ view: next === "lines" ? "lines" : undefined })
            }
          >
            {(["bols", "lines"] as const).map((v) => (
              <ToggleGroupItem key={v} value={v}>
                {viewLabels[v]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      >
        {view === "lines" ? (
          <ShippedLinesView search={search} setSearch={setSearch} />
        ) : (
          <BolsView search={search} setSearch={setSearch} />
        )}
      </Section>
    </Page>
  );
}
