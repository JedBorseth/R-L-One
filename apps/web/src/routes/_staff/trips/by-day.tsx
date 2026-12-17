import type { ScheduleDay, ScheduleRow } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useCommentCounts } from "@/components/comments/comments-button";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PrintButton, PrintStyles } from "@/components/print/print-page";
import { QueryView } from "@/components/query-view";
import { REPORT_PAGE, ReportParameters } from "@/components/report/report";
import {
  materialFlag,
  OrderCommentsButton,
  orderText,
  whereText,
} from "@/components/trips/schedule";
import { TripsNav } from "@/components/trips/trips-nav";
import { Badge } from "@/components/ui/badge";
import { formatDate, qty, todayIso } from "@/lib/format";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { deliveryScheduleByDayAtom } from "@/rpc/trips";

const byDaySearch = searchParams({ from: string });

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
  return (
    <Page
      title="Delivery schedule by day"
      description="Ten working days of deliveries due. Shaded lines are covered by stock."
      actions={
        <>
          <TripsNav current="by-day" />
          <PrintStyles page={REPORT_PAGE} />
          <PrintButton />
        </>
      }
    >
      <ReportParameters
        facts={[
          ["From", formatDate(from)],
          ["Printed", formatDate(todayIso())],
        ]}
      />
      <ListHead className="print:hidden">
        <FilterBar>
          <DateFilter
            label="From"
            value={from}
            onChange={(v) => navigate({ search: (prev) => ({ ...prev, from: v }), replace: true })}
          />
        </FilterBar>
      </ListHead>
      <QueryView atom={deliveryScheduleByDayAtom(from)}>{(days) => <Days days={days} />}</QueryView>
    </Page>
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
        <table className="w-full text-sm print:text-[9px]" aria-label={title}>
          <thead>
            <tr className="text-muted-foreground text-left text-xs">
              <th className="py-1 pr-2 font-medium">Order</th>
              <th className="py-1 pr-2 font-medium">Customer</th>
              <th className="py-1 pr-2 font-medium">Zone</th>
              <th className="py-1 pr-2 text-right font-medium">Quantity</th>
              <th className="py-1 font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {day.rows.map((row) => (
              <DayRow
                key={`${row.salesOrderLineId}-${row.callOffSeq ?? 0}`}
                row={row}
                comments={comments(row.orderNo)}
              />
            ))}
          </tbody>
        </table>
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
        {orderText(row)}
        <OrderCommentsButton row={row} count={comments} />
      </td>
      <td className="max-w-48 truncate py-1 pr-2">{row.customerName}</td>
      <td className="py-1 pr-2">{row.zoneCode ?? "—"}</td>
      <td className="py-1 pr-2 text-right tabular">{qty(row.quantity)}</td>
      <td className="flex flex-wrap gap-1 py-1">
        {row.late && <Badge variant="destructive">Late</Badge>}
        {material && <Badge variant="outline">{material}</Badge>}
        {row.covered && <span className="sr-only">Covered by stock</span>}
      </td>
    </tr>
  );
}
