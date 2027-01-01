import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CallOffSchedule, CallOffStatus, SalesOrder, SalesOrderLine } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, CalendarRangeIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Panel, StatusBadge, type Tone } from "@/components/app/page";
import {
  type CallOffRow,
  CallOffRows,
  callOffCovered,
  callOffInput,
  callOffProblem,
  callOffRows,
  callOffTotal,
  emptyCallOff,
} from "@/components/orders/call-off-rows";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { callOffsQuery, setCallOffsAtom } from "@/rpc/call-offs";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";

const statusTone: Record<CallOffStatus, Tone> = {
  open: "info",
  part_despatched: "warning",
  despatched: "success",
};
const statusLabel: Record<CallOffStatus, string> = {
  open: "To deliver",
  part_despatched: "Part shipped",
  despatched: "Shipped",
};

/**
 * The order's call-off schedules: each scheduled line's instalments with what has gone and
 * what is left, and the editor that enters or amends a line's schedule.
 */
export function CallOffsPanel({ order }: { readonly order: SalesOrder }) {
  const result = useAtomValue(callOffsQuery(order.orderNo));
  const canEdit = useAccess().canCall("setCallOffs");
  // Only offer "Schedule call-offs" once the schedules have loaded: before that, every line
  // would look unscheduled.
  const loaded = AsyncResult.isSuccess(result);
  const schedules = loaded ? result.value : [];
  const [editing, setEditing] = useState<SalesOrderLine | "pick" | null>(null);
  const openLines = order.lines.filter((l) => l.status === "open");
  const unscheduled = openLines.filter((l) => !schedules.some((s) => s.salesOrderLineId === l.id));

  return (
    <Panel
      title="Call-off schedules"
      description="Lines delivered in planned instalments. The job makes the whole quantity; each instalment ships and invoices on its own."
      action={
        canEdit &&
        loaded &&
        unscheduled.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setEditing("pick")}>
            <CalendarRangeIcon />
            Schedule call-offs
          </Button>
        )
      }
    >
      {AsyncResult.builder(result)
        .onInitial(() => (
          <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))
        .onFailure(() => (
          <p className="text-muted-foreground text-sm">Couldn't load the call-off schedules.</p>
        ))
        .onSuccess((loadedSchedules) =>
          loadedSchedules.length === 0 ? (
            <p className="text-muted-foreground text-sm">No line is called off in instalments.</p>
          ) : (
            <div className="space-y-6">
              {loadedSchedules.map((schedule) => {
                const line = order.lines.find((l) => l.id === schedule.salesOrderLineId);
                return (
                  <ScheduleView
                    key={schedule.salesOrderLineId}
                    schedule={schedule}
                    onEdit={
                      canEdit && line && line.status === "open" ? () => setEditing(line) : undefined
                    }
                  />
                );
              })}
            </div>
          ),
        )
        .render()}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="gap-0 p-0 sm:max-w-[640px]">
          {editing !== null && (
            <ScheduleEditor
              lines={editing === "pick" ? unscheduled : [editing]}
              schedules={schedules}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function ScheduleView({
  schedule: s,
  onEdit,
}: {
  readonly schedule: CallOffSchedule;
  readonly onEdit: (() => void) | undefined;
}) {
  // Nothing more ships on a line that is cancelled, or completed short.
  const open = s.lineStatus === "open";
  const ended = s.lineStatus === "cancelled" ? "Cancelled" : "Closed";
  return (
    <section aria-label={`Call-offs for line ${s.lineNo}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="text-muted-foreground tabular">Line {s.lineNo}</span>
          <Code>{s.partNo}</Code>
          <span className="text-muted-foreground truncate">{s.description}</span>
        </div>
        {onEdit && (
          <Button variant="ghost" size="sm" className="h-8" onClick={onEdit}>
            <PencilIcon />
            Edit schedule
          </Button>
        )}
      </div>
      <dl className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-xs">
        <Balance label="Ordered" value={s.quantity} />
        <Balance label="Scheduled" value={s.scheduledQty} />
        <Balance label="Unscheduled" value={s.unscheduledQty} />
        <Balance label="Shipped" value={s.despatchedQty} />
        <Balance label="Remaining" value={open ? s.remainingQty : 0} strong />
      </dl>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Due</TableHead>
            <TableHead>Reference</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Shipped</TableHead>
            <TableHead className="text-right">To deliver</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.callOffs.map((c) => (
            <TableRow key={c.id}>
              <TableCell className="text-muted-foreground tabular">{c.seq}</TableCell>
              <TableCell className="tabular">{formatDate(c.dueOn)}</TableCell>
              <TableCell>
                {c.reference || <span className="text-muted-foreground">—</span>}
              </TableCell>
              <TableCell className="text-right tabular">{formatInteger(c.quantity)}</TableCell>
              <TableCell className="text-right tabular">{formatInteger(c.despatchedQty)}</TableCell>
              <TableCell className="text-right font-medium tabular">
                {formatInteger(open ? c.outstandingQty : 0)}
              </TableCell>
              <TableCell>
                {open || c.outstandingQty === 0 ? (
                  <StatusBadge tone={statusTone[c.status]}>{statusLabel[c.status]}</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">{ended}</StatusBadge>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function Balance({
  label,
  value,
  strong = false,
}: {
  readonly label: string;
  readonly value: number;
  readonly strong?: boolean;
}) {
  return (
    <div className="flex gap-1.5">
      <dt>{label}</dt>
      <dd className={strong ? "text-foreground font-medium tabular" : "tabular"}>
        {formatInteger(value)}
      </dd>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Editor                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function ScheduleEditor({
  lines,
  schedules,
  onDone,
}: {
  readonly lines: ReadonlyArray<SalesOrderLine>;
  readonly schedules: ReadonlyArray<CallOffSchedule>;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setCallOffsAtom, { mode: "promiseExit" });
  const [lineId, setLineId] = useState<number | undefined>(
    lines.length === 1 ? lines[0]!.id : undefined,
  );
  const line = lines.find((l) => l.id === lineId);
  const existing = schedules.find((s) => s.salesOrderLineId === lineId);
  const [rows, setRows] = useState<ReadonlyArray<CallOffRow>>(() =>
    existing ? callOffRows(existing.callOffs) : [emptyCallOff(0)],
  );
  /** The schedule as the editor opened, so a colleague's save since then is noticed. */
  const [seen] = useState(() =>
    (existing?.callOffs ?? []).map(({ id, dueOn, quantity, reference }) => ({
      id,
      dueOn,
      quantity,
      reference,
    })),
  );
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const total = callOffTotal(rows);
  // What shipped against no instalment covers some of the line too.
  const shippedLoose = existing
    ? existing.despatchedQty - existing.callOffs.reduce((sum, c) => sum + c.despatchedQty, 0)
    : (line?.despatchedQty ?? 0);
  const left = line ? Math.max(line.quantity - shippedLoose - callOffCovered(rows), 0) : null;
  const problem = line ? callOffProblem(rows, line.quantity) : "Choose the line to call off";
  const submit = async () => {
    setTouched(true);
    if (problem !== null || !line) return;
    setPending(true);
    setServerError(null);
    const exit = await save({
      payload: {
        lineId: line.id,
        callOffs: rows.map((r) => ({
          ...(r.id === undefined ? {} : { id: r.id }),
          ...callOffInput(r),
        })),
        seen,
      },
      reactivityKeys: [salesOrdersKey, despatchKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Call-off schedule saved for line ${line.lineNo}`, {
        description: `${exit.value.callOffs.length} ${
          exit.value.callOffs.length === 1 ? "instalment" : "instalments"
        } · ${formatInteger(exit.value.unscheduledQty)} unscheduled`,
      });
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>
          {line && lines.length === 1 ? `Call-offs for line ${line.lineNo}` : "Schedule call-offs"}
        </DialogTitle>
        <DialogDescription>
          Each instalment shows on the Shipping screen on its date and is shipped and invoiced on
          its own. The job still makes the line's whole quantity.
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        {lines.length > 1 && (
          <div className="grid gap-1.5">
            <span className="text-sm font-medium" id="call-off-line-label">
              Line
            </span>
            <Select
              value={lineId === undefined ? "" : String(lineId)}
              onValueChange={(value) => setLineId(Number(value))}
            >
              <SelectTrigger aria-labelledby="call-off-line-label" className="w-full">
                <SelectValue placeholder="Choose a line" />
              </SelectTrigger>
              <SelectContent>
                {lines.map((l) => (
                  <SelectItem key={l.id} value={String(l.id)}>
                    Line {l.lineNo} · {l.partNo} · {formatInteger(l.quantity)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Instalments</legend>
          <CallOffRows rows={rows} left={left} onChange={setRows} />
          {line && (
            <p className="text-muted-foreground text-xs tabular">
              {formatInteger(total)} of {formatInteger(line.quantity)} scheduled ·{" "}
              {formatInteger(left ?? 0)} left to call off later
            </p>
          )}
        </fieldset>

        {lines.length === 0 && (
          <EmptyMessage icon={CalendarRangeIcon} title="Every open line has a schedule" />
        )}

        <Refusal message={serverError} />
        {touched && problem !== null && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {problem}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save schedule"}
        </Button>
      </DialogFooter>
    </form>
  );
}
