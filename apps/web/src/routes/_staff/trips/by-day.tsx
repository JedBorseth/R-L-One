import type { IsoDate, ScheduleDay, ScheduleRow } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useCommentCounts } from "@/components/comments/comments-button";
import { condensedTable } from "@/components/data-table/condensed";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar } from "@/components/filters";
import { OrderLink } from "@/components/links";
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
import { FollowFilterFields, followPayload, RepName } from "@/components/watching/follow-filters";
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
          ["Rep", <RepName key="rep" rep={search.rep} />],
          ...(search.starred ? ([["Starred", "Only"]] as const) : []),
          ["Printed", formatDate(todayIso())],
        ]}
      />
      <ListHead className="print:hidden">
        <FilterBar>
          <DateFilter label="From" value={from} onChange={(v) => setSearch({ from: v })} />
          <FollowFilterFields search={search} onChange={setSearch} />
        </FilterBar>
      </ListHead>
      <QueryView
        atom={deliveryScheduleByDayAtom({ from: from as IsoDate, ...followPayload(search) })}
      >
        {(days) => <Days days={days} />}
      </QueryView>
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
                <DayRow
                  key={`${row.salesOrderLineId}-${row.callOffSeq ?? 0}`}
                  row={row}
                  comments={comments(row.orderNo)}
                />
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
