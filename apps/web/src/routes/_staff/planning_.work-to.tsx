import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine, ScheduledOperation } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { useMemo } from "react";
import { PdfPrintPage, useMadePdf } from "@/components/pdf/pdf-view";
import type { WorkToList, WorkToPrint } from "@/components/pdf/report/production-lists";
import { resourceOf } from "@/components/planning/model";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { date } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { queryIf } from "@/rpc/allowed";
import { machineScheduleQuery, machinesAtom, planArrearsQuery } from "@/rpc/production";

/**
 * The work-to list for one day (OrderlineBOX's `WorkTo` on the Works Order Plan): each
 * planning resource's operations that day in run order, one sheet each, with the job, the
 * customer's PO and reference, what is left to make, and the job's board and where it is.
 * Steps planned before today and still to do come first, marked overdue: the paper is what the
 * machine runs from, and a job left off it is a job nobody runs. A past day's list is as it was.
 */

const workToSearch = searchParams({
  /** The day; omitted, today. */
  day: day,
  /** One planning resource; omitted, every machine with work that day. */
  machine: string,
});

export const Route = createFileRoute("/_staff/planning_/work-to")({
  validateSearch: workToSearch,
  component: WorkToPage,
});

const isIsoDate = (value: string | undefined): value is string =>
  value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);

function BackToPlanning() {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/planning">
        <ArrowLeftIcon />
        Planning
      </Link>
    </Button>
  );
}

function WorkToPage() {
  const search = Route.useSearch();
  const today = useToday();
  const day = (isIsoDate(search.day) ? search.day : today) as IsoDate;
  const title = `Work-to list ${date(day)}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToPlanning />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <WorkToLists day={day} machine={search.machine} title={title} />
    </ClientOnly>
  );
}

/** The operations by planning resource: those from earlier days first, then in run order. */
const byResource = (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<WorkToList> => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lists = new Map<string, Array<ScheduledOperation>>();
  for (const op of operations) {
    if (op.completedAt !== null) continue;
    const code = resourceOf(op.machineCode, byCode);
    const list = lists.get(code) ?? [];
    list.push(op);
    lists.set(code, list);
  }
  const order = (code: string) => byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER;
  return [...lists]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([code, ops]) => ({
      code,
      description: byCode.get(code)?.description ?? "",
      operations: ops.sort(
        (a, b) =>
          a.plannedOn.localeCompare(b.plannedOn) ||
          (a.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) -
            (b.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
          a.woNo - b.woNo ||
          a.seq - b.seq,
      ),
    }));
};

function WorkToLists({
  day,
  machine,
  title,
}: {
  readonly day: IsoDate;
  readonly machine: string | undefined;
  readonly title: string;
}) {
  const today = useToday() as IsoDate;
  const schedule = useAtomValue(machineScheduleQuery(day, day));
  const arrears = useAtomValue(queryIf(day >= today, () => planArrearsQuery(today)));
  const machines = useAtomValue(machinesAtom);
  const late = AsyncResult.isSuccess(arrears) ? arrears.value : null;
  const planned = AsyncResult.isSuccess(schedule) ? schedule.value.operations : null;
  // Made once for each plan: the PDF is made again only when they change.
  const operations = useMemo(() => [...(late ?? []), ...(planned ?? [])], [late, planned]);
  if (
    AsyncResult.isFailure(schedule) ||
    AsyncResult.isFailure(machines) ||
    AsyncResult.isFailure(arrears)
  ) {
    return (
      <PrintShell title={title} back={<BackToPlanning />}>
        <PrintNotice title="Couldn't load the plan" reasons={["Reload the page to try again."]} />
      </PrintShell>
    );
  }
  if (
    !AsyncResult.isSuccess(schedule) ||
    !AsyncResult.isSuccess(machines) ||
    !AsyncResult.isSuccess(arrears)
  ) {
    return (
      <PrintShell title={title} back={<BackToPlanning />}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const lists = byResource(operations, machines.value).filter(
    (l) => machine === undefined || l.code === machine,
  );
  if (lists.length === 0) {
    return (
      <PrintShell title={title} back={<BackToPlanning />}>
        <PrintNotice
          title="Nothing to print"
          reasons={[
            `No work is planned${machine ? ` on ${machine}` : ""} for ${date(day)}${day >= today ? ", and none is overdue" : ""}.`,
          ]}
        />
      </PrintShell>
    );
  }
  return (
    <WorkToPdfView
      day={day}
      operations={operations}
      machines={machines.value}
      machine={machine}
      title={title}
    />
  );
}

/** The lists as one PDF, a sheet per machine, with Download PDF and Print. */
function WorkToPdfView({
  day,
  operations,
  machines,
  machine,
  title,
}: {
  readonly day: IsoDate;
  readonly operations: ReadonlyArray<ScheduledOperation>;
  readonly machines: ReadonlyArray<Machine>;
  readonly machine: string | undefined;
  readonly title: string;
}) {
  // Made again only when the plan changes, not on every render.
  const print = useMemo(
    () => ({
      day,
      lists: byResource(operations, machines).filter(
        (l) => machine === undefined || l.code === machine,
      ),
    }),
    [day, operations, machines, machine],
  );
  const pdf = useMadePdf(print, makeWorkToPdf);
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={<BackToPlanning />}
      fileName={`work-to-${day}`}
      frameTitle="Work-to list PDF"
    />
  );
}

const makeWorkToPdf = async (print: WorkToPrint) => {
  const { renderWorkToPdf } = await import("@/components/pdf/report/render");
  return renderWorkToPdf(print);
};
