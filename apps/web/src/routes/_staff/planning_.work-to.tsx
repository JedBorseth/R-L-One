import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { PdfPrintPage, useMadePdf } from "@/components/pdf/pdf-view";
import type { WorkToPrint } from "@/components/pdf/report/production-lists";
import { BackToPlanning } from "@/components/planning/back-to-planning";
import { stepsToDo } from "@/components/planning/model";
import { NoDocument } from "@/components/print/no-document";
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

function WorkToPage() {
  const search = Route.useSearch();
  const today = useToday();
  const day = (search.day ?? today) as IsoDate;
  const title = `Work-to list ${date(day)}`;
  return (
    <ClientOnly fallback={<NoDocument title={title} back={<BackToPlanning />} />}>
      <WorkToLists day={day} machine={search.machine} title={title} />
    </ClientOnly>
  );
}

/** The lists as one PDF, a sheet per machine, with Download PDF and Print. */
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
  const machinesResult = useAtomValue(machinesAtom);
  const planned = AsyncResult.isSuccess(schedule) ? schedule.value.operations : undefined;
  const late = AsyncResult.isSuccess(arrears) ? arrears.value : undefined;
  const machines = AsyncResult.isSuccess(machinesResult) ? machinesResult.value : undefined;
  // Made again only when the plan changes, not on every render.
  const print = useMemo((): WorkToPrint | null => {
    if (!planned || late === undefined || !machines) return null;
    const byCode = new Map(machines.map((m) => [m.code, m]));
    const order = (code: string) => byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER;
    const lists = [...stepsToDo([...(late ?? []), ...planned], machines)]
      .filter(([code]) => machine === undefined || code === machine)
      .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
      .map(([code, operations]) => ({
        code,
        description: byCode.get(code)?.description ?? "",
        operations,
      }));
    return { day, lists };
  }, [day, planned, late, machines, machine]);
  const empty = print?.lists.length === 0;
  const pdf = useMadePdf(empty ? null : print, makeWorkToPdf);
  const page = { title, back: <BackToPlanning /> };
  if ([schedule, arrears, machinesResult].some((load) => AsyncResult.isFailure(load))) {
    return (
      <NoDocument {...page} heading="Couldn't load the plan" why="Reload the page to try again." />
    );
  }
  if (print === null) return <NoDocument {...page} />;
  if (empty) {
    return (
      <NoDocument
        {...page}
        heading="Nothing to print"
        why={`No work is planned${machine ? ` on ${machine}` : ""} for ${date(day)}${day >= today ? ", and none is overdue" : ""}.`}
      />
    );
  }
  return (
    <PdfPrintPage {...page} pdf={pdf} fileName={`work-to-${day}`} frameTitle="Work-to list PDF" />
  );
}

const makeWorkToPdf = async (print: WorkToPrint) => {
  const { renderWorkToPdf } = await import("@/components/pdf/report/render");
  return renderWorkToPdf(print);
};
