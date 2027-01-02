import { useAtomValue } from "@effect/atom-react";
import { DELIVERY_KIND_LABELS, DeliveryKind, type ExpectedDelivery } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";

import { QueryView } from "@/components/query-view";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { downloadCsv } from "@/lib/csv";
import { formatDate, todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { expectedDeliveriesAtom } from "@/rpc/expected-deliveries";
import { type CalendarView, DeliveriesCalendar } from "./deliveries-calendar";
import { DeliveriesList } from "./deliveries-list";
import { deliveriesCsv, SORT_LABELS, type Sort, totalsText } from "./model";
import { expectedDeliveriesPrint } from "./print";

const PrintPdfDialog = openedLater(() =>
  import("@/components/pdf/report/viewer").then((m) => m.PrintPdfDialog),
);

export interface ExpectedDeliveriesSearch {
  readonly view?: CalendarView | undefined;
  readonly kinds?: string | undefined;
  readonly supplier?: string | undefined;
  /** Only what is expected on this day. */
  readonly day?: string | undefined;
  readonly sort?: Exclude<Sort, "eta"> | undefined;
}

/** The kinds a `kinds` search param names; sheets alone when it names none. */
export const kindsOf = (param: string | undefined): ReadonlyArray<DeliveryKind> =>
  param === undefined
    ? ["sheets"]
    : DeliveryKind.literals.filter((k) => param.split(",").includes(k));

/**
 * Purchasing → Expected deliveries: every PO line still to come, as a list grouped by day or
 * on a week or month calendar. Filters: what kinds (sheets by default) and the supplier.
 */
export function ExpectedDeliveriesView({
  search,
  setSearch,
  headerActions,
}: {
  readonly search: ExpectedDeliveriesSearch;
  readonly setSearch: (patch: Partial<ExpectedDeliveriesSearch>) => void;
  /** The page's actions, with Export CSV and Print (the list as a PDF) to place among them. */
  readonly headerActions: (actions: {
    readonly onExport: () => void;
    readonly print: ReactNode;
  }) => ReactNode;
}) {
  const access = useAccess();
  const canEdit = access.can("purchasing.edit");
  const kinds = kindsOf(search.kinds);
  const atom = expectedDeliveriesAtom({ kinds });
  const result = useAtomValue(atom);
  const all: ReadonlyArray<ExpectedDelivery> = AsyncResult.isSuccess(result) ? result.value : [];
  const suppliers = [...new Map(all.map((d) => [d.supplierCode, d.supplierName])).entries()].sort(
    (a, b) => a[1].localeCompare(b[1]),
  );
  const filter = (rows: ReadonlyArray<ExpectedDelivery>) =>
    rows.filter(
      (d) =>
        (!search.supplier || d.supplierCode === search.supplier) &&
        (!search.day || d.etaOn === search.day),
    );
  const sort: Sort = search.sort ?? "eta";

  return (
    <Page
      title="Expected deliveries"
      description="What is still to arrive on purchase orders, by the day it is expected. The ETA is kept apart from the PO's due date, so you can see how late suppliers run."
      actions={headerActions({
        onExport: () =>
          downloadCsv(`expected-deliveries-${todayIso()}.csv`, deliveriesCsv(filter(all))),
        print: (
          <PrintPdfDialog
            title="Expected deliveries"
            fileName={`expected-deliveries-${todayIso()}`}
            make={
              AsyncResult.isSuccess(result)
                ? () =>
                    import("@/components/pdf/report/render").then((m) =>
                      m.renderReportPdf(
                        expectedDeliveriesPrint({
                          rows: filter(all),
                          sort,
                          today: todayIso(),
                          parameters: [
                            ["Show", kinds.map((k) => DELIVERY_KIND_LABELS[k]).join(", ")],
                            ["Supplier", search.supplier ?? "All"],
                            ...(search.day ? [["Expected", formatDate(search.day)] as const] : []),
                            ["Each day by", SORT_LABELS[sort]],
                          ],
                        }),
                      ),
                    )
                : null
            }
          />
        ),
      })}
    >
      <Section
        title={search.view ? "Calendar" : "Still to come"}
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="View"
            className="print:hidden"
            value={search.view ?? "list"}
            onValueChange={(next) =>
              next && setSearch({ view: next === "week" || next === "month" ? next : undefined })
            }
          >
            <ToggleGroupItem value="list">List</ToggleGroupItem>
            <ToggleGroupItem value="week">Calendar</ToggleGroupItem>
          </ToggleGroup>
        }
      >
        <div className="space-y-4">
          <div className="print:hidden">
            <FilterBar>
              <div className="grid gap-1.5">
                <Label>Show</Label>
                <ToggleGroup
                  type="multiple"
                  variant="outline"
                  aria-label="Kinds"
                  value={[...kinds]}
                  onValueChange={(next) =>
                    setSearch({
                      kinds:
                        next.length === 1 && next[0] === "sheets"
                          ? undefined
                          : DeliveryKind.literals.filter((k) => next.includes(k)).join(","),
                    })
                  }
                >
                  {DeliveryKind.literals.map((k) => (
                    <ToggleGroupItem key={k} value={k}>
                      {DELIVERY_KIND_LABELS[k]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <SelectFilter
                label="Supplier"
                value={search.supplier}
                options={suppliers.map(([code, name]) => [code, `${code} · ${name}`] as const)}
                onChange={(supplier) => setSearch({ supplier })}
              />
              <DateFilter
                label="Expected on"
                value={search.day}
                onChange={(day) => setSearch({ day })}
              />
              {!search.view && (
                <SelectFilter
                  label="Sort each day by"
                  value={search.sort}
                  options={(["supplier", "po", "jobRun"] as const).map(
                    (s) => [s, SORT_LABELS[s]] as const,
                  )}
                  allLabel={SORT_LABELS.eta}
                  onChange={(next) => setSearch({ sort: next })}
                />
              )}
            </FilterBar>
          </div>
          <QueryView atom={atom}>
            {(rows) => {
              const shown = filter(rows);
              return (
                <div className="space-y-3">
                  <p className="text-muted-foreground text-sm" data-testid="expected-totals">
                    {shown.length === 0 ? "Nothing expected." : totalsText(shown)}
                  </p>
                  {search.view ? (
                    <DeliveriesCalendar
                      rows={shown}
                      view={search.view}
                      onViewChange={(view) => setSearch({ view })}
                      canEdit={canEdit}
                    />
                  ) : (
                    <DeliveriesList rows={shown} sort={sort} canEdit={canEdit} />
                  )}
                </div>
              );
            }}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
