import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ScheduleDay, ScheduleRow } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCommentCounts } from "@/components/comments/comments-button";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar } from "@/components/filters";
import { Page, Section } from "@/components/page";

import { QueryView } from "@/components/query-view";
import { type ReportColumn, ReportTable } from "@/components/report/report";
import { printTable, type ReportPrint } from "@/components/report/report-print";
import { materialFlag, orderText, scheduleColumns, whereText } from "@/components/trips/schedule";
import { TripsNav } from "@/components/trips/trips-nav";
import { Badge } from "@/components/ui/badge";
import {
  FollowFilterFields,
  followPayload,
  useRepName,
} from "@/components/watching/follow-filters";
import { formatDate, qty, todayIso } from "@/lib/format";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { openedLater } from "@/lib/preloadable";
import { day, followSearch, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { deliveryScheduleByDayAtom } from "@/rpc/trips";

const PrintPdfDialog = openedLater(() =>
  import("@/components/pdf/report/viewer").then((m) => m.PrintPdfDialog),
);

const byDaySearch = searchParams({ from: day, ...followSearch });

export const Route = createFileRoute("/_staff/trips/by-day")({
  validateSearch: byDaySearch,
  component: ByDayPage,
});

const weekday = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });

/**
 * OrderlineBOX's Delivery Schedule By Day (PCKe016): ten of the plant's working days, one after
 * another in one table, with late and material flags; a line its stock covers is shaded. Lines
 * still owed from before come first until another From is picked.
 */
function ByDayPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const from = search.from ?? todayIso();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = deliveryScheduleByDayAtom({
    from: from as IsoDate,
    ...(search.from === undefined ? { overdue: true } : {}),
    ...followPayload(search),
  });
  return (
    <Page
      title={TITLE}
      description="Ten working days of deliveries due. Shaded lines are covered by stock."
      actions={
        <>
          <TripsNav current="by-day" />
          <ClientOnly fallback={<PrintPdfDialog title={TITLE} fileName="" make={null} />}>
            <ByDayPrint atom={atom} from={from} rep={search.rep} starred={search.starred} />
          </ClientOnly>
        </>
      }
    >
      <ListHead className="print:hidden">
        <FilterBar>
          <DateFilter label="From" value={from} onChange={(v) => setSearch({ from: v })} />
          <FollowFilterFields search={search} onChange={setSearch} />
        </FilterBar>
      </ListHead>
      <QueryView atom={atom}>{(days) => <Days days={days} />}</QueryView>
    </Page>
  );
}

const TITLE = "Delivery schedule by day";

/** A group's heading: its day, or that its lines are overdue. */
const dayTitle = (day: ScheduleDay) =>
  day.overdue
    ? `Overdue: due before ${formatDate(day.date)}`
    : `${weekday(day.date)} ${formatDate(day.date)}`;

/** A day's lines as the PDF prints them: the screen's columns, flags as words. */
const printColumns: ReadonlyArray<ReportColumn<ScheduleRow>> = [
  { header: "Due", value: (r) => r.dueOn, cell: (r) => formatDate(r.dueOn) },
  { header: "Order", value: orderText, className: "font-mono" },
  { header: "Customer", value: (r) => r.customerName, className: "max-w-80" },
  { header: "Customer PO", value: (r) => r.customerPo },
  { header: "Item", value: (r) => r.partNo, className: "font-mono" },
  { header: "Description", value: (r) => r.description, className: "max-w-80" },
  { header: "Zone", value: (r) => r.zoneCode ?? "" },
  { header: "Quantity", value: (r) => r.quantity, format: qty, numeric: true, total: "sum" },
  { header: "Pallets", value: (r) => r.pallets, numeric: true, total: "sum" },
  { header: "Where", value: whereText },
  {
    header: "Flags",
    value: (r) =>
      [r.late ? "Late" : "", materialFlag(r) ?? "", r.covered ? "Covered by stock" : ""]
        .filter(Boolean)
        .join(", "),
  },
];

const rowKey = (row: ScheduleRow) => `${row.salesOrderLineId}-${row.callOffSeq ?? 0}`;

/** The schedule as a PDF: a table a day, over as many pages as it takes. */
const byDayPrint = (
  days: ReadonlyArray<ScheduleDay>,
  parameters: ReportPrint["parameters"],
): ReportPrint => ({
  title: TITLE,
  eyebrow: "Trips",
  description: "Ten working days of deliveries due.",
  parameters,
  tables: days.map((day) =>
    printTable({
      label: dayTitle(day),
      columns: printColumns,
      rows: day.rows,
      rowKey,
      empty: "Nothing due.",
    }),
  ),
});

/** Print, once the days have loaded. */
function ByDayPrint({
  atom,
  from,
  rep,
  starred,
}: {
  readonly atom: ReturnType<typeof deliveryScheduleByDayAtom>;
  readonly from: string;
  readonly rep: string | undefined;
  readonly starred: boolean | undefined;
}) {
  const result = useAtomValue(atom);
  const repName = useRepName(rep);
  const days = AsyncResult.isSuccess(result) ? result.value : null;
  const parameters: ReportPrint["parameters"] = [
    ["From", formatDate(from)],
    ["Rep", repName],
    ...(starred ? ([["Starred", "Only"]] as const) : []),
  ];
  return (
    <PrintPdfDialog
      title={TITLE}
      fileName={`delivery-schedule-by-day-${from}`}
      make={
        days &&
        (async () => {
          const { renderReportPdf } = await import("@/components/pdf/report/render");
          return renderReportPdf(byDayPrint(days, parameters));
        })
      }
    />
  );
}

/** The schedule's columns By day keeps: whose, what, how much and where it is. */
const SHOWN = new Set([
  "Due",
  "Order",
  "Customer",
  "Zone",
  "Customer PO",
  "Item",
  "Description",
  "Quantity",
  "Pallets",
  "Where",
]);

function FlagsCell({ row }: { readonly row: ScheduleRow }) {
  const material = materialFlag(row);
  return (
    <div className="flex flex-wrap gap-1 compact:flex-nowrap">
      {row.late && <Badge variant="destructive">Late</Badge>}
      {material && <Badge variant="outline">{material}</Badge>}
      {row.covered && <span className="sr-only">Covered by stock</span>}
    </div>
  );
}

function Days({ days }: { readonly days: ReadonlyArray<ScheduleDay> }) {
  const comments = useCommentCounts(
    "salesOrder",
    days.flatMap((d) => d.rows.map((r) => String(r.orderNo))),
  );
  // Each line under its day, by the day's place in the list.
  const lines = days.flatMap((day, at) => day.rows.map((row) => ({ day, at, row })));
  type Line = (typeof lines)[number];
  const columns: ReadonlyArray<ReportColumn<Line>> = [
    ...scheduleColumns(null, comments)
      .filter((c) => SHOWN.has(c.header))
      .map(
        // All but the description and the customer's PO stay: where they don't fit, the list scrolls
        // in its box.
        ({ value, cell, lines: _, total, priority, ...column }): ReportColumn<Line> => ({
          ...column,
          ...(column.header === "Description"
            ? { priority: 2 }
            : column.header === "Customer PO"
              ? { priority: 1 }
              : priority === undefined
                ? {}
                : { priority: "phone" }),
          value: (l) => value(l.row),
          ...(cell ? { cell: (l: Line) => cell(l.row) } : {}),
          ...(total === "sum" ? { total } : {}),
        }),
      ),
    {
      header: "Flags",
      value: (l) => (l.row.late ? "Late" : ""),
      cell: (l) => <FlagsCell row={l.row} />,
    },
  ];
  const clear = days.filter((d) => d.rows.length === 0);
  return (
    <Section title="Deliveries due" className="print:shadow-none">
      <ReportTable
        label={TITLE}
        rows={lines}
        columns={columns}
        rowKey={(l) => rowKey(l.row)}
        groupBy={{ key: (l) => String(l.at), label: ([first]) => first && dayTitle(first.day) }}
        rowProps={({ row }) => {
          // A covered row keeps its own highlight; its post code colour shows as the stripe alone.
          const highlight = postCodeRowProps(row.postcodeColour, { tint: !row.covered });
          return {
            ...highlight,
            className: cn(row.covered && "bg-warning-soft", highlight.className),
            title: row.covered ? "Covered by stock" : undefined,
            "data-covered": row.covered ? "true" : undefined,
          };
        }}
        empty="Nothing is due in these ten working days."
      />
      {lines.length > 0 && clear.length > 0 && (
        <p className="text-muted-foreground mt-3 text-sm">
          Nothing due on {clear.map(dayTitle).join(", ")}.
        </p>
      )}
    </Section>
  );
}
