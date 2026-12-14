import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CallOff,
  CallOffSchedule,
  CallOffStatus,
  IsoDate,
  SalesOrder,
  SalesOrderLine,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, CalendarRangeIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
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
  part_despatched: "Part despatched",
  despatched: "Despatched",
};

/**
 * The order's call-off schedules: each scheduled line's instalments with what has gone and
 * what is left, and the editor that enters or amends a line's schedule.
 */
export function CallOffsPanel({ order }: { readonly order: SalesOrder }) {
  const result = useAtomValue(callOffsQuery(order.orderNo));
  const canEdit = useAccess().canCall("setCallOffs");
  const schedules = AsyncResult.isSuccess(result) ? result.value : [];
  const [editing, setEditing] = useState<SalesOrderLine | "pick" | null>(null);
  const openLines = order.lines.filter((l) => l.status === "open");
  const unscheduled = openLines.filter((l) => !schedules.some((s) => s.salesOrderLineId === l.id));

  return (
    <Panel
      title="Call-off schedules"
      description="Lines delivered in planned instalments. The job makes the whole quantity; each instalment ships and invoices on its own."
      action={
        canEdit &&
        unscheduled.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setEditing("pick")}>
            <CalendarRangeIcon />
            Schedule call-offs
          </Button>
        )
      }
    >
      {schedules.length === 0 ? (
        <p className="text-muted-foreground text-sm">No line is called off in instalments.</p>
      ) : (
        <div className="space-y-6">
          {schedules.map((schedule) => {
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
      )}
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
        <Balance label="Despatched" value={s.despatchedQty} />
        <Balance label="Remaining" value={s.remainingQty} strong />
      </dl>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Due</TableHead>
            <TableHead>Reference</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Despatched</TableHead>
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
                {formatInteger(c.outstandingQty)}
              </TableCell>
              <TableCell>
                <StatusBadge tone={statusTone[c.status]}>{statusLabel[c.status]}</StatusBadge>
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

interface Row {
  readonly key: number;
  readonly id: number | undefined;
  readonly dueOn: string;
  readonly quantity: string;
  readonly reference: string;
  /** Despatched against an existing instalment: its quantity cannot go below this. */
  readonly despatchedQty: number;
}

const rowsOf = (callOffs: ReadonlyArray<CallOff>): Array<Row> =>
  callOffs.map((c, i) => ({
    key: i,
    id: c.id,
    dueOn: c.dueOn,
    quantity: String(c.quantity),
    reference: c.reference,
    despatchedQty: c.despatchedQty,
  }));

const emptyRow = (key: number): Row => ({
  key,
  id: undefined,
  dueOn: "",
  quantity: "",
  reference: "",
  despatchedQty: 0,
});

/** The first problem with the rows, or null when they can be saved. */
function problemWith(rows: ReadonlyArray<Row>, lineQuantity: number): string | null {
  for (const [i, row] of rows.entries()) {
    const n = i + 1;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueOn)) return `Pick a due date for call-off ${n}`;
    const qty = Number(row.quantity);
    if (row.quantity === "" || !Number.isFinite(qty) || qty <= 0) {
      return `Enter a quantity for call-off ${n}`;
    }
    if (qty < row.despatchedQty) {
      return `Call-off ${n} has ${formatNumber(row.despatchedQty)} despatched; it can't be less`;
    }
  }
  const total = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
  if (total > lineQuantity) {
    return `The call-offs add up to ${formatNumber(total)}, more than the ${formatNumber(lineQuantity)} ordered`;
  }
  return null;
}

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
  const [rows, setRows] = useState<Array<Row>>(() =>
    existing ? rowsOf(existing.callOffs) : [emptyRow(0)],
  );
  const [nextKey, setNextKey] = useState(rows.length);
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const total = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
  const problem = line ? problemWith(rows, line.quantity) : "Choose the line to call off";
  const update = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    setRows((prev) => [...prev, emptyRow(nextKey)]);
    setNextKey((k) => k + 1);
  };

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
          dueOn: r.dueOn as IsoDate,
          quantity: Number(r.quantity),
          reference: r.reference.trim(),
        })),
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
          Each instalment shows in the despatch list on its date and is despatched and invoiced on
          its own. The job still makes the line's whole quantity.
        </DialogDescription>
      </DialogHeader>

      <div className="grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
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
          <div className="text-muted-foreground grid grid-cols-[9.5rem_1fr_1fr_2.25rem] gap-2 text-xs">
            <span>Due</span>
            <span>Quantity</span>
            <span>Customer reference</span>
            <span />
          </div>
          {rows.map((row, i) => (
            <div
              key={row.key}
              className="grid grid-cols-[9.5rem_1fr_1fr_2.25rem] items-start gap-2"
            >
              <Input
                type="date"
                aria-label={`Due date, call-off ${i + 1}`}
                value={row.dueOn}
                onChange={(e) => update(row.key, { dueOn: e.target.value })}
              />
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                aria-label={`Quantity, call-off ${i + 1}`}
                value={row.quantity}
                onChange={(e) => update(row.key, { quantity: e.target.value })}
                className="tabular text-right"
              />
              <Input
                aria-label={`Reference, call-off ${i + 1}`}
                value={row.reference}
                maxLength={40}
                onChange={(e) => update(row.key, { reference: e.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-muted-foreground size-9"
                aria-label={`Remove call-off ${i + 1}`}
                disabled={row.despatchedQty > 0}
                title={row.despatchedQty > 0 ? "Despatched against: can't be removed" : undefined}
                onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          <div>
            <Button type="button" variant="outline" size="sm" onClick={addRow}>
              <PlusIcon />
              Add instalment
            </Button>
          </div>
          {line && (
            <p className="text-muted-foreground text-xs tabular">
              {formatInteger(total)} of {formatInteger(line.quantity)} scheduled ·{" "}
              {formatInteger(Math.max(line.quantity - total, 0))} left to call off later
            </p>
          )}
        </fieldset>

        {lines.length === 0 && (
          <EmptyMessage icon={CalendarRangeIcon} title="Every open line has a schedule" />
        )}

        {((touched && problem) || serverError) && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError ?? problem}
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
