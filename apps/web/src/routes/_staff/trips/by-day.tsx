import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, ScheduleDay, ScheduleRow } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCommentCounts } from "@/components/comments/comments-button";
import { condensedTable } from "@/components/data-table/condensed";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar } from "@/components/filters";
import { OrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { printTable, type ReportPrint } from "@/components/report/report-print";
import {
  materialFlag,
  OrderCommentsButton,
  orderText,
  whereText,
} from "@/components/trips/schedule";
import { TripsNav } from "@/components/trips/trips-nav";
import { Badge } from "@/components/ui/badge";
import {
  FollowFilterFields,
  followPayload,
  useRepName,
} from "@/components/watching/follow-filters";
import { StarButton } from "@/components/watching/stars";
import { formatDate, qty, todayIso } from "@/lib/format";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { followSearch, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { deliveryScheduleByDayAtom } from "@/rpc/trips";

const byDaySearch = searchParams({ from: string, ...followSearch });

export const Route = createFileRoute("/_staff/trips/by-day")({
  validateSearch: byDaySearch,
  component: ByDayPage,
});

const weekday = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "long", timeZone: "UTC" });

/**
 * OrderlineBOX's Delivery Schedule By Day (PCKe016): ten of the plant's working days, a table
 * a day, with late and material flags; a line its stock covers is shaded.
 */
function ByDayPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const from = search.from ?? todayIso();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const atom = deliveryScheduleByDayAtom({ from: from as IsoDate, ...followPayload(search) });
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

/** A day's lines as the PDF prints them: the screen's columns, flags as words. */
const printColumns: ReadonlyArray<ReportColumn<ScheduleRow>> = [
  { header: "Order", value: orderText, className: "font-mono" },
  { header: "Customer", value: (r) => r.customerName, className: "max-w-80" },
  { header: "Zone", value: (r) => r.zoneCode ?? "" },
  { header: "Quantity", value: (r) => r.quantity, format: qty, numeric: true },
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
      label: `${weekday(day.date)} ${formatDate(day.date)}`,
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

function Days({ days }: { readonly days: ReadonlyArray<ScheduleDay> }) {
  const comments = useCommentCounts(
    "salesOrder",
    days.flatMap((d) => d.rows.map((r) => String(r.orderNo))),
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2 print:grid-cols-2 print:gap-2">
      {days.map((day) => (
        <DayTable key={day.date} day={day} comments={comments} />
      ))}
    </div>
  );
}

function DayTable({
  day,
  comments,
}: {
  readonly day: ScheduleDay;
  readonly comments: (orderNo: number) => number;
}) {
  const title = `${weekday(day.date)} ${formatDate(day.date)}`;
  return (
    <Section title={title} className="break-inside-avoid print:shadow-none">
      {day.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing due.</p>
      ) : (
        <div className="overflow-x-auto print:overflow-visible">
          <table
            className={cn(
              "w-full text-sm print:text-[9px]",
              condensedTable,
              // Paper keeps its own spacing.
              "print:[&_:is(th,td)]:pl-0",
            )}
            aria-label={title}
          >
            <thead>
              <tr className="text-muted-foreground text-left text-xs">
                <th className="py-1 pr-2 font-medium">Order</th>
                <th className="py-1 pr-2 font-medium">Customer</th>
                <th className="py-1 pr-2 font-medium max-sm:hidden print:table-cell">Zone</th>
                <th className="py-1 pr-2 text-right font-medium">Quantity</th>
                <th className="py-1 font-medium">Flags</th>
              </tr>
            </thead>
            <tbody>
              {day.rows.map((row) => (
                <DayRow key={rowKey(row)} row={row} comments={comments(row.orderNo)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function DayRow({ row, comments }: { readonly row: ScheduleRow; readonly comments: number }) {
  const material = materialFlag(row);
  // A covered row keeps its own highlight; its post code colour shows as the stripe alone.
  const highlight = postCodeRowProps(row.postcodeColour, { tint: !row.covered });
  return (
    <tr
      {...highlight}
      className={cn("border-t", row.covered && "bg-warning-soft", highlight.className)}
      title={row.covered ? "Covered by stock" : `Where: ${whereText(row)}`}
      data-covered={row.covered ? "true" : undefined}
    >
      <td className="py-1 pr-2 tabular whitespace-nowrap">
        <StarButton
          row={{ orderNo: row.orderNo }}
          name={`order ${row.orderNo}`}
          className="mr-1 align-middle"
        />
        <OrderLink orderNo={row.orderNo}>{orderText(row)}</OrderLink>
        <OrderCommentsButton row={row} count={comments} />
      </td>
      <td
        className="w-full max-w-0 min-w-20 truncate py-1 pr-2 max-sm:max-w-20"
        title={row.customerName}
      >
        {row.customerName}
      </td>
      <td className="py-1 pr-2 max-sm:hidden print:table-cell">{row.zoneCode ?? "—"}</td>
      <td className="py-1 pr-2 text-right tabular">{qty(row.quantity)}</td>
      <td className="py-1">
        <div className="flex flex-wrap gap-1 compact:flex-nowrap">
          {row.late && <Badge variant="destructive">Late</Badge>}
          {material && <Badge variant="outline">{material}</Badge>}
          {row.covered && <span className="sr-only">Covered by stock</span>}
        </div>
      </td>
    </tr>
  );
}
