import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine, ScheduledOperation } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { resourceOf } from "@/components/planning/model";
import {
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
} from "@/components/print/print-page";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import { shownStep, stepLine } from "@/components/production/job-step-text";
import { Button } from "@/components/ui/button";
import { date, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { searchParams, string } from "@/lib/search-params";
import { machineScheduleQuery, machinesAtom } from "@/rpc/production";

/**
 * The work-to list for one day (OrderlineBOX's `WorkTo` on the Works Order Plan): each
 * planning resource's operations that day in run order, one sheet each, with the job, the
 * customer's PO and reference, what is left to make, and the job's board and where it is.
 */

const workToSearch = searchParams({
  /** The day; omitted, today. */
  day: string,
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
  const day = (isIsoDate(search.day) ? search.day : todayIso()) as IsoDate;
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

interface ResourceList {
  readonly code: string;
  readonly description: string;
  readonly operations: ReadonlyArray<ScheduledOperation>;
}

/** The day's operations by planning resource, in the board's run order. */
const byResource = (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<ResourceList> => {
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
  const schedule = useAtomValue(machineScheduleQuery(day, day));
  const machines = useAtomValue(machinesAtom);
  if (AsyncResult.isFailure(schedule) || AsyncResult.isFailure(machines)) {
    return (
      <PrintShell title={title} back={<BackToPlanning />}>
        <PrintNotice title="Couldn't load the plan" reasons={["Reload the page to try again."]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(schedule) || !AsyncResult.isSuccess(machines)) {
    return (
      <PrintShell title={title} back={<BackToPlanning />}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const lists = byResource(schedule.value.operations, machines.value).filter(
    (l) => machine === undefined || l.code === machine,
  );
  return (
    <PrintShell
      title={title}
      back={<BackToPlanning />}
      actions={<PrintButton disabled={lists.length === 0} />}
    >
      {lists.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[`No work is planned${machine ? ` on ${machine}` : ""} for ${date(day)}.`]}
        />
      ) : (
        lists.map((list, i) => (
          <div key={list.code} className={i < lists.length - 1 ? "print-page-break" : undefined}>
            <WorkToSheet day={day} list={list} />
          </div>
        ))
      )}
    </PrintShell>
  );
}

function WorkToSheet({ day, list }: { readonly day: string; readonly list: ResourceList }) {
  const hours = list.operations.reduce((sum, op) => sum + op.estimatedHours, 0);
  return (
    <PrintSheet label={`Work-to list ${list.code}`} className="space-y-4">
      <Letterhead title="Work-to list" subtitle={date(day)}>
        <FactList
          className="sm:justify-end print:justify-end"
          facts={[
            ["Machine", `${list.code}${list.description ? ` ${list.description}` : ""}`],
            ["Jobs", formatInteger(list.operations.length)],
            ["Hours", formatNumber(Math.round(hours * 10) / 10)],
          ]}
        />
      </Letterhead>
      <table className="w-full border-collapse text-[11px]" aria-label={`${list.code} run order`}>
        <thead>
          <tr className="border-foreground border-b text-left">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Job</th>
            <th className="py-1 pr-2">Customer · PO</th>
            <th className="py-1 pr-2">Item · ref</th>
            <th className="py-1 pr-2 text-right">To make</th>
            <th className="py-1 pr-2 text-right">Hours</th>
            <th className="py-1 pr-2">Due</th>
            <th className="py-1">Board · where</th>
          </tr>
        </thead>
        <tbody>
          {list.operations.map((op, i) => (
            <tr key={op.operationId} className="border-b align-top break-inside-avoid">
              <td className="py-1 pr-2 tabular-nums">{i + 1}</td>
              <td className="py-1 pr-2">
                <span className="font-mono font-semibold">{op.woNo}</span>
                <span className="text-muted-foreground block">
                  op {op.seq}
                  {op.machineCode !== list.code ? ` ${op.machineCode}` : ""}
                </span>
                {/* In words and weight, not colour: the list prints in black and white. */}
                {stepLine(op.step) && (
                  <span
                    className={
                      shownStep(op.step)?.state === "later" ? "block italic" : "block font-semibold"
                    }
                  >
                    {stepLine(op.step)}
                  </span>
                )}
              </td>
              <td className="py-1 pr-2">
                {op.customerName ?? "Stock job"}
                {op.sample && <span className="block font-semibold">{sampleText(op.sample)}</span>}
                {op.orderNo !== null && (
                  <span className="text-muted-foreground block">
                    {op.customerPo ? `PO ${op.customerPo} · ` : ""}
                    {orderNumber({ orderNo: op.orderNo, lineNo: op.lineNo })}
                  </span>
                )}
              </td>
              <td className="py-1 pr-2">
                <span className="font-mono">{op.partNo}</span>
                <span className="text-muted-foreground block">
                  {[op.customerRef, op.description].filter(Boolean).join(" · ")}
                </span>
              </td>
              <td className="py-1 pr-2 text-right tabular-nums">
                {formatInteger(op.remainingQty)}
              </td>
              <td className="py-1 pr-2 text-right tabular-nums">
                {formatNumber(Math.round(op.estimatedHours * 10) / 10)}
              </td>
              <td className="py-1 pr-2 whitespace-nowrap">{date(op.jobDueOn)}</td>
              <td className="py-1">
                {op.board ? (
                  <>
                    <span className="font-medium">
                      {op.board.inStock ? "✓" : "✗"} {boardGradeText(op.board)}
                    </span>
                    <span className="text-muted-foreground block">{boardWhereText(op.board)}</span>
                  </>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </PrintSheet>
  );
}
