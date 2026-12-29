import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, MachineJob } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
} from "@/components/print/print-page";
import { sampleText } from "@/components/production/job-sample";
import { shownStep, stepLine } from "@/components/production/job-step-text";
import { bookableText, isOverdue } from "@/components/production/machine-jobs-export";
import { REPORT_PAGE } from "@/components/report/report";
import { Button } from "@/components/ui/button";
import { date, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { searchParams, string } from "@/lib/search-params";
import { machineJobsQuery, machinesAtom } from "@/rpc/production";

/**
 * One machine's outstanding jobs on paper (OrderlineBOX PCKt036, Jobs By Machine, `Print`):
 * every step planned on or before a day and not yet done, however far back, in plan order.
 * The work-to list (`/planning/work-to`) is one day only and leaves the overdue steps out.
 */

const printSearch = searchParams({
  /** The machine's code. */
  machine: string,
  /** Steps planned on or before this day; omitted, today. */
  through: string,
});

export const Route = createFileRoute("/_staff/bookings_/print")({
  validateSearch: printSearch,
  component: MachineJobsPrintPage,
});

const isIsoDate = (value: string | undefined): value is string =>
  value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);

const isMachineCode = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Z0-9]{1,6}$/.test(value);

function BackToBookings({
  machine,
  through,
}: {
  readonly machine: string | undefined;
  readonly through: string;
}) {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/bookings" search={machine ? { machine, through } : {}}>
        <ArrowLeftIcon />
        Bookings
      </Link>
    </Button>
  );
}

function MachineJobsPrintPage() {
  const search = Route.useSearch();
  const through = (isIsoDate(search.through) ? search.through : todayIso()) as IsoDate;
  const machine = search.machine?.trim().toUpperCase();
  const back = <BackToBookings machine={machine} through={through} />;
  if (!isMachineCode(machine)) {
    return (
      <PrintShell title="Outstanding jobs" back={back}>
        <PrintNotice
          title="No machine chosen"
          reasons={["Pick a machine on Bookings, then press Print."]}
        />
      </PrintShell>
    );
  }
  const title = `Outstanding on ${machine}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={back}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <MachineJobsDocument machine={machine} through={through} title={title} back={back} />
    </ClientOnly>
  );
}

function MachineJobsDocument({
  machine,
  through,
  title,
  back,
}: {
  readonly machine: string;
  readonly through: IsoDate;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const jobs = useAtomValue(machineJobsQuery(machine, through));
  const machines = useAtomValue(machinesAtom);
  if (AsyncResult.isFailure(jobs)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Couldn't load the list"
          reasons={[`Check that ${machine} is a machine's code, or reload the page to try again.`]}
        />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(jobs)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const rows = jobs.value;
  const description = AsyncResult.isSuccess(machines)
    ? (machines.value.find((m) => m.code === machine)?.description ?? "")
    : "";
  return (
    <PrintShell
      title={title}
      back={back}
      page={REPORT_PAGE}
      fileName={`outstanding-${machine}-${through}`}
      className="max-w-[72rem]"
      actions={<PrintButton disabled={rows.length === 0} />}
    >
      {rows.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[`Nothing is outstanding on ${machine} through ${date(through)}.`]}
        />
      ) : (
        <MachineJobsSheet
          machine={machine}
          description={description}
          through={through}
          rows={rows}
        />
      )}
    </PrintShell>
  );
}

function MachineJobsSheet({
  machine,
  description,
  through,
  rows,
}: {
  readonly machine: string;
  readonly description: string;
  readonly through: string;
  readonly rows: ReadonlyArray<MachineJob>;
}) {
  const today = todayIso();
  const overdue = rows.filter((j) => isOverdue(j, today)).length;
  const hours = rows.reduce((sum, j) => sum + j.estimatedHours, 0);
  return (
    <PrintSheet label={`Outstanding jobs ${machine}`} className="max-w-[11in] space-y-4">
      <Letterhead title="Outstanding jobs" subtitle={`Planned through ${date(through)}`}>
        <FactList
          className="sm:justify-end print:justify-end"
          facts={[
            ["Machine", `${machine}${description ? ` ${description}` : ""}`],
            ["Jobs", formatInteger(rows.length)],
            ["Overdue", formatInteger(overdue)],
            ["Hours", formatNumber(Math.round(hours * 10) / 10)],
          ]}
        />
      </Letterhead>
      <table
        className="w-full border-collapse text-[11px]"
        aria-label={`${machine} outstanding jobs`}
      >
        <thead>
          <tr className="border-foreground border-b text-left">
            <th className="py-1 pr-2">Planned</th>
            <th className="py-1 pr-2">Job</th>
            <th className="py-1 pr-2">Customer · PO</th>
            <th className="py-1 pr-2">Item · ref</th>
            <th className="py-1 pr-2 text-right">Order qty</th>
            <th className="py-1 pr-2 text-right">Planned qty</th>
            <th className="py-1 pr-2 text-right">Loaded</th>
            <th className="py-1 pr-2 text-right">Booked</th>
            <th className="py-1 pr-2 text-right">To make</th>
            <th className="py-1 pr-2">Due</th>
            <th className="py-1">Bookable</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((j) => (
            <tr key={j.operationId} className="border-b align-top break-inside-avoid">
              <td className="py-1 pr-2 whitespace-nowrap">
                {date(j.plannedOn)}
                {/* In words, not colour: the list prints in black and white. */}
                {isOverdue(j, today) && <span className="block font-semibold">Overdue</span>}
              </td>
              <td className="py-1 pr-2">
                <span className="font-mono font-semibold">{j.woNo}</span>
                <span className="text-muted-foreground block">op {j.seq}</span>
                {stepLine(j.step) && (
                  <span
                    className={
                      shownStep(j.step)?.state === "later" ? "block italic" : "block font-semibold"
                    }
                  >
                    {stepLine(j.step)}
                  </span>
                )}
              </td>
              <td className="py-1 pr-2">
                {j.customerName ?? "Stock job"}
                {j.sample && <span className="block font-semibold">{sampleText(j.sample)}</span>}
                {j.orderNo !== null && (
                  <span className="text-muted-foreground block">
                    {j.customerPo ? `PO ${j.customerPo} · ` : ""}
                    {orderNumber({ orderNo: j.orderNo, lineNo: j.lineNo })}
                  </span>
                )}
              </td>
              <td className="py-1 pr-2">
                <span className="font-mono">{j.partNo}</span>
                <span className="text-muted-foreground block">
                  {[j.customerRef, j.description].filter(Boolean).join(" · ")}
                </span>
              </td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatInteger(j.orderQty)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatInteger(j.plannedQty)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatInteger(j.loadedQty)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatInteger(j.bookedQty)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatInteger(j.remainingQty)}</td>
              <td className="py-1 pr-2 whitespace-nowrap">{date(j.jobDueOn)}</td>
              <td className="py-1">{bookableText(j)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </PrintSheet>
  );
}
