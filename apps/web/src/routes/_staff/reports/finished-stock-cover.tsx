import {
  FINISHED_COVER_BASIS,
  type FinishedCoverLine,
  type FinishedCoverState,
} from "@rl-one/domain";
import { finishedCoverShows } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { CustomerFilter } from "@/components/account-filter";
import { FilterBar, SelectFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import type { StockJobStart } from "@/components/production/new-stock-job-dialog";
import { QueryView } from "@/components/query-view";
import {
  accountCode,
  PartRangeFilter,
  partRangeCriteria,
  partRangePayload,
  StyleFilter,
} from "@/components/report/stock-filters";
import {
  type StockReportColumn,
  StockReportPage,
  StockReportResult,
} from "@/components/report/stock-report";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const NewStockJobDialog = openedLater(() =>
  import("@/components/production/new-stock-job-dialog").then((m) => m.NewStockJobDialog),
);

const reportSearch = searchParams({
  show: literal(finishedCoverShows),
  customer: string,
  from: string,
  to: string,
  style: string,
});

export const Route = createFileRoute("/_staff/reports/finished-stock-cover")({
  validateSearch: reportSearch,
  component: FinishedStockCoverPage,
});

const stateLabels: Record<FinishedCoverState, string> = {
  below_min: "Below minimum",
  reorder: "Re-order",
  over_max: "Over maximum",
  ok: "",
};

const columns: ReadonlyArray<StockReportColumn<FinishedCoverLine>> = [
  {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink>,
  },
  { header: "Description", value: (l) => l.description, className: "max-w-xs truncate" },
  {
    header: "Customer",
    value: (l) => l.customerCode,
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "—"),
  },
  { header: "Free", value: (l) => l.free, format: "qty" },
  { header: "On order", value: (l) => l.onOrder, format: "qty", priority: 3 },
  { header: "To make", value: (l) => l.toMake, format: "qty", priority: 3 },
  { header: "Available", value: (l) => l.available, format: "qty" },
  { header: "A week (4)", value: (l) => l.perWeek4, format: "qty", priority: 3 },
  { header: "A week (13)", value: (l) => l.perWeek13, format: "qty" },
  { header: "A week (52)", value: (l) => l.perWeek52, format: "qty", priority: 3 },
  { header: "Weeks of cover", value: (l) => l.weeksOfCover, format: "qty" },
  { header: "Minimum", value: (l) => l.minStock, format: "qty" },
  { header: "Re-order level", value: (l) => l.reorderLevel, format: "qty", priority: 2 },
  { header: "Maximum", value: (l) => l.maxStock, format: "qty" },
  {
    header: "Status",
    value: (l) => stateLabels[l.state],
    cell: (l) =>
      l.state === "ok" ? null : (
        <Badge variant={l.state === "over_max" ? "secondary" : "destructive"}>
          {stateLabels[l.state]}
        </Badge>
      ),
  },
  { header: "Make", value: (l) => (l.suggestedQty > 0 ? l.suggestedQty : null), format: "qty" },
];

/**
 * What to make for stock, from what each stocked item uses: the finished-goods side of the stock
 * sheets' cover review (docs/departures.md, "Finished stock has a cover review").
 */
function FinishedStockCoverPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const canMake = useAccess().canCall("createStockWorksOrder");
  const [job, setJob] = useState<StockJobStart | null>(null);
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const all = search.show === "all";
  const customerCode = accountCode(search.customer);
  const atom = RlOneClient.query(
    "finishedStockCover",
    {
      show: all ? "all" : "review",
      ...(customerCode ? { customerCode } : {}),
      ...partRangePayload(search),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Finished stock cover"
      description={`Finished items kept in stock: how fast they are used and how long the stock lasts, against their minimum and maximum. ${FINISHED_COVER_BASIS} Available is free stock plus what is on order and on stock jobs.`}
      filters={
        <FilterBar>
          <SelectFilter
            label="Show"
            value={all ? "all" : undefined}
            options={[["all", "Every stocked item"]]}
            allLabel="Outside its levels"
            onChange={(value) => setSearch({ show: value })}
          />
          <CustomerFilter
            value={search.customer}
            onChange={(value) => setSearch({ customer: value })}
          />
          <PartRangeFilter value={search} onChange={setSearch} />
          <StyleFilter value={search.style} onChange={(style) => setSearch({ style })} />
        </FilterBar>
      }
    >
      <QueryView atom={atom}>
        {(rows) => (
          <StockReportResult
            name="finished-stock-cover"
            rows={rows}
            columns={
              canMake
                ? [
                    ...columns,
                    {
                      header: "",
                      value: () => null,
                      cell: (l) =>
                        l.suggestedQty > 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={`Raise a stock job for ${l.partNo}`}
                            onClick={() =>
                              setJob({
                                part: {
                                  id: l.partId,
                                  partNo: l.partNo,
                                  description: l.description,
                                },
                                quantity: l.suggestedQty,
                              })
                            }
                          >
                            Raise stock job
                          </Button>
                        ) : null,
                    },
                  ]
                : columns
            }
            rowKey={(l) => l.partId}
            criteria={[
              all ? "Every stocked item" : "Outside its levels",
              ...(customerCode ? [`Customer ${customerCode}`] : []),
              ...partRangeCriteria(search),
            ]}
            empty={
              all
                ? "No finished items are kept in stock."
                : "Every item with levels is inside them."
            }
          />
        )}
      </QueryView>
      <NewStockJobDialog
        open={job !== null}
        start={job ?? undefined}
        onOpenChange={(open) => !open && setJob(null)}
      />
    </StockReportPage>
  );
}
