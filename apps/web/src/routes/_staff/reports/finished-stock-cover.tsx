import {
  FINISHED_COVER_BASIS,
  type FinishedCoverLine,
  type FinishedCoverState,
} from "@rl-one/domain";
import { finishedCoverShows } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { SelectFilter } from "@/components/filters";
import type { StockJobStart } from "@/components/production/new-stock-job-dialog";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import {
  customerColumn,
  descriptionColumn,
  partColumn,
  quantity,
} from "@/components/report/report-columns";
import {
  FinishedPartsFilter,
  partsCriteria,
  partsPayload,
} from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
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

export const Route = createFileRoute("/_staff/reports/finished-stock-cover")({
  validateSearch: searchParams({
    show: literal(finishedCoverShows),
    customer: string,
    from: string,
    to: string,
    style: string,
  }),
  component: FinishedStockCoverPage,
});

const stateLabels: Record<FinishedCoverState, string> = {
  below_min: "Below minimum",
  reorder: "Re-order",
  over_max: "Over maximum",
  ok: "",
};

const columns: ReadonlyArray<ReportColumn<FinishedCoverLine>> = [
  partColumn,
  descriptionColumn,
  customerColumn,
  { header: "Free", value: (l) => l.free, ...quantity },
  { header: "On order", value: (l) => l.onOrder, ...quantity, priority: 3 },
  { header: "To make", value: (l) => l.toMake, ...quantity, priority: 3 },
  { header: "Available", value: (l) => l.available, ...quantity },
  { header: "A week (4)", value: (l) => l.perWeek4, ...quantity, priority: 3 },
  { header: "A week (13)", value: (l) => l.perWeek13, ...quantity },
  { header: "A week (52)", value: (l) => l.perWeek52, ...quantity, priority: 3 },
  { header: "Weeks of cover", value: (l) => l.weeksOfCover, ...quantity },
  { header: "Minimum", value: (l) => l.minStock, ...quantity },
  { header: "Re-order level", value: (l) => l.reorderLevel, ...quantity, priority: 2 },
  { header: "Maximum", value: (l) => l.maxStock, ...quantity },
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
  { header: "Make", value: (l) => (l.suggestedQty > 0 ? l.suggestedQty : null), ...quantity },
];

/**
 * What to make for stock, from what each stocked item uses: the finished-goods side of the stock
 * sheets' cover review (docs/departures.md, "Finished stock has a cover review").
 */
function FinishedStockCoverPage() {
  const [search, setSearch] = useReportSearch(Route);
  const canMake = useAccess().canCall("createStockWorksOrder");
  const [job, setJob] = useState<StockJobStart | null>(null);
  const all = search.show === "all";
  const atom = RlOneClient.query(
    "finishedStockCover",
    {
      show: all ? "all" : "review",
      ...partsPayload(search),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Finished stock cover"
      description={`Finished items kept in stock: how fast they are used and how long the stock lasts, against their minimum and maximum. ${FINISHED_COVER_BASIS} Available is free stock plus what is on order and on stock jobs.`}
      filters={
        <>
          <SelectFilter
            label="Show"
            value={all ? "all" : undefined}
            options={[["all", "Every stocked item"]]}
            allLabel="Outside its levels"
            onChange={(value) => setSearch({ show: value })}
          />
          <FinishedPartsFilter search={search} setSearch={setSearch} />
        </>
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
            criteria={[all ? "Every stocked item" : "Outside its levels", ...partsCriteria(search)]}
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
