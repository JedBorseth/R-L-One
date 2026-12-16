import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, Machine } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GripVerticalIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { mondayOf } from "@/components/planning/model";
import {
  forgetSheet,
  loadSheet,
  type MorningRow,
  type MorningSheet,
  machineOf,
  type RunOrders,
  rowId,
  rowOrder,
  runOrders,
  saveSheet,
  sheetFromPlan,
  swapMachines,
} from "@/components/planning/morning";
import {
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
} from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addDays, date, formatInteger, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { machineScheduleQuery, machinesAtom, operatorsAtom, weekCrewQuery } from "@/rpc/production";

/**
 * The morning sheet: where everyone will be at the start of a day. It starts from the
 * week's crew and the day's run order on each machine, and every line can be changed by
 * hand (machines dragged between operators, anything typed over) without touching the plan
 * or the crew. It prints operator, machine and the machine's jobs in run order.
 */

const morningSearch = searchParams({
  /** The day; omitted, today. */
  day: string,
});

export const Route = createFileRoute("/_staff/planning_/morning")({
  validateSearch: morningSearch,
  component: MorningPage,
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

function MorningPage() {
  const search = Route.useSearch();
  const day = isIsoDate(search.day) ? search.day : todayIso();
  const title = `Morning plan ${date(day)}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToPlanning />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <MorningLoader key={day} day={day} title={title} />
    </ClientOnly>
  );
}

function DayPicker({ day }: { readonly day: string }) {
  const navigate = Route.useNavigate();
  const goTo = (next: string) =>
    navigate({ search: { day: next === todayIso() ? undefined : next }, replace: true });
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="outline"
        size="icon"
        className="size-9"
        aria-label="Previous day"
        onClick={() => goTo(addDays(day, -1))}
      >
        <ChevronLeftIcon />
      </Button>
      <Input
        type="date"
        aria-label="Day"
        className="h-9 w-40"
        value={day}
        onChange={(e) => {
          if (isIsoDate(e.target.value)) goTo(e.target.value);
        }}
      />
      <Button
        variant="outline"
        size="icon"
        className="size-9"
        aria-label="Next day"
        onClick={() => goTo(addDays(day, 1))}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  );
}

function MorningLoader({ day, title }: { readonly day: string; readonly title: string }) {
  const schedule = useAtomValue(machineScheduleQuery(day as IsoDate, day as IsoDate));
  const machines = useAtomValue(machinesAtom);
  const crew = useAtomValue(weekCrewQuery(mondayOf(day) as IsoDate));
  const operators = useAtomValue(operatorsAtom);
  if (
    AsyncResult.isFailure(schedule) ||
    AsyncResult.isFailure(machines) ||
    AsyncResult.isFailure(crew) ||
    AsyncResult.isFailure(operators)
  ) {
    return (
      <PrintShell title={title} back={<BackToPlanning />} actions={<DayPicker day={day} />}>
        <PrintNotice title="Couldn't load the plan" reasons={["Reload the page to try again."]} />
      </PrintShell>
    );
  }
  if (
    !AsyncResult.isSuccess(schedule) ||
    !AsyncResult.isSuccess(machines) ||
    !AsyncResult.isSuccess(crew) ||
    !AsyncResult.isSuccess(operators)
  ) {
    return (
      <PrintShell title={title} back={<BackToPlanning />} actions={<DayPicker day={day} />}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  return (
    <MorningEditor
      day={day}
      title={title}
      machines={machines.value}
      orders={runOrders(schedule.value.operations, machines.value)}
      fromPlan={() =>
        sheetFromPlan({
          machines: machines.value,
          orders: runOrders(schedule.value.operations, machines.value),
          crew: crew.value.assignments,
          operators: operators.value,
        })
      }
    />
  );
}

function MorningEditor({
  day,
  title,
  machines,
  orders,
  fromPlan,
}: {
  readonly day: string;
  readonly title: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
  readonly fromPlan: () => MorningSheet;
}) {
  const [sheet, setSheet] = useState<MorningSheet>(
    () => loadSheet(window.localStorage, day) ?? fromPlan(),
  );
  const [changed, setChanged] = useState(() => loadSheet(window.localStorage, day) !== undefined);
  useEffect(() => {
    if (changed) saveSheet(window.localStorage, day, sheet, todayIso());
  }, [changed, day, sheet]);

  const update = (next: (sheet: MorningSheet) => MorningSheet) => {
    setSheet(next);
    setChanged(true);
  };
  const setRow = (id: string, patch: Partial<MorningRow>) =>
    update((s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const startAgain = () => {
    forgetSheet(window.localStorage, day);
    setSheet(fromPlan());
    setChanged(false);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null) return;
    update((s) => ({ ...s, rows: swapMachines(s.rows, String(active.id), String(over.id)) }));
  };

  const printed = useMemo(
    () =>
      sheet.rows
        .map((row) => ({ row, order: rowOrder(row, machines, orders) }))
        .filter(({ row, order }) => row.operator.trim() || row.machine.trim() || order.trim()),
    [sheet.rows, machines, orders],
  );
  const machineCount = new Set(
    printed.map(({ row }) => row.machine.trim().toUpperCase()).filter(Boolean),
  ).size;

  return (
    <PrintShell
      title={title}
      back={<BackToPlanning />}
      actions={
        <>
          <DayPicker day={day} />
          <Button variant="outline" disabled={!changed} onClick={startAgain}>
            <RotateCcwIcon />
            Start again from the plan
          </Button>
          <PrintButton disabled={printed.length === 0} printOnOpen={false} />
        </>
      }
    >
      <p className="text-muted-foreground text-sm print:hidden">
        Filled in from this week's crew and the day's run order. Drag a machine onto another
        operator to swap them, or type over anything: the sheet stays on this computer and never
        changes the plan or the crew.
      </p>
      <PrintSheet label="Morning plan" className="space-y-4">
        <Letterhead title="Morning plan" subtitle={date(day)}>
          <FactList
            className="sm:justify-end print:justify-end"
            facts={[
              ["Operators", formatInteger(printed.filter(({ row }) => row.operator.trim()).length)],
              ["Machines", formatInteger(machineCount)],
            ]}
          />
        </Letterhead>
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <table
            className="w-full border-collapse text-sm print:text-[12px]"
            aria-label="Morning plan"
          >
            <thead>
              <tr className="border-foreground border-b text-left">
                <th className="w-[28%] py-1 pr-2">Operator</th>
                <th className="w-[22%] py-1 pr-2">Machine</th>
                <th className="py-1 pr-2">Order</th>
                <th className="w-8 print:hidden">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row) => (
                <SheetLine
                  key={row.id}
                  row={row}
                  machines={machines}
                  order={rowOrder(row, machines, orders)}
                  blank={!printed.some((p) => p.row.id === row.id)}
                  onChange={(patch) => setRow(row.id, patch)}
                  onRemove={() =>
                    update((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== row.id) }))
                  }
                />
              ))}
            </tbody>
          </table>
        </DndContext>
        <Button
          variant="outline"
          size="sm"
          className="print:hidden"
          onClick={() =>
            update((s) => ({
              ...s,
              rows: [...s.rows, { id: rowId(), operator: "", machine: "", order: null }],
            }))
          }
        >
          <PlusIcon />
          Add a line
        </Button>
        <div className={cn("space-y-1", sheet.notes.trim() === "" && "print:hidden")}>
          <label htmlFor="morning-notes" className="text-sm font-semibold">
            Notes
          </label>
          <Textarea
            id="morning-notes"
            value={sheet.notes}
            placeholder="Anything else for the morning"
            className="print:hidden"
            onChange={(e) => {
              const notes = e.target.value;
              update((s) => ({ ...s, notes }));
            }}
          />
          <p className="hidden whitespace-pre-line print:block">{sheet.notes}</p>
        </div>
      </PrintSheet>
      <datalist id="morning-machines">
        {machines
          .filter((m) => machineOf(m.code, machines)?.code === m.code)
          .map((m) => (
            <option key={m.code} value={m.code}>
              {m.description}
            </option>
          ))}
      </datalist>
    </PrintShell>
  );
}

const cellInput =
  "h-8 border-transparent bg-transparent px-1.5 shadow-none hover:border-input focus-visible:border-ring print:hidden";

function SheetLine({
  row,
  machines,
  order,
  blank,
  onChange,
  onRemove,
}: {
  readonly row: MorningRow;
  readonly machines: ReadonlyArray<Machine>;
  readonly order: string;
  /** Nothing in it: left off the printout. */
  readonly blank: boolean;
  readonly onChange: (patch: Partial<MorningRow>) => void;
  readonly onRemove: () => void;
}) {
  const drag = useDraggable({ id: row.id, disabled: row.machine.trim() === "" });
  const drop = useDroppable({ id: row.id });
  const machine = machineOf(row.machine, machines);
  const who = row.operator.trim() || "this line";
  return (
    <tr
      className={cn("border-b align-top break-inside-avoid", blank && "print:hidden")}
      aria-label={row.operator.trim() || undefined}
    >
      <td className="py-1 pr-2">
        <Input
          aria-label="Operator"
          className={cn(cellInput, "font-medium")}
          value={row.operator}
          placeholder="Operator"
          onChange={(e) => onChange({ operator: e.target.value })}
        />
        <span className="hidden font-medium print:inline">{row.operator}</span>
      </td>
      <td
        ref={drop.setNodeRef}
        className={cn(
          "py-1 pr-2",
          drop.isOver && !drag.isDragging && "bg-brand/10 rounded-md print:bg-transparent",
        )}
      >
        <div
          ref={drag.setNodeRef}
          className={cn("flex items-start gap-0.5", drag.isDragging && "opacity-60")}
          style={
            drag.transform
              ? {
                  transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`,
                  position: "relative",
                  zIndex: 10,
                }
              : undefined
          }
        >
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground mt-1.5 shrink-0 cursor-grab disabled:cursor-default disabled:opacity-30 print:hidden"
            aria-label={`Move ${row.machine.trim() || "machine"} from ${who}`}
            disabled={row.machine.trim() === ""}
            {...drag.listeners}
            {...drag.attributes}
          >
            <GripVerticalIcon className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Machine"
              list="morning-machines"
              className={cn(cellInput, "font-mono")}
              value={row.machine}
              placeholder="Machine"
              onChange={(e) => onChange({ machine: e.target.value, order: null })}
            />
            <span className="hidden font-mono font-semibold print:inline">{row.machine}</span>
            {machine?.description && (
              <span className="text-muted-foreground block px-1.5 text-xs print:px-0">
                {machine.description}
              </span>
            )}
          </div>
        </div>
      </td>
      <td className="py-1 pr-2">
        <Textarea
          aria-label="Order"
          className={cn(cellInput, "h-auto min-h-8 py-1")}
          value={order}
          placeholder={row.machine.trim() ? "Nothing planned" : "Order"}
          onChange={(e) => onChange({ order: e.target.value })}
        />
        <span className="hidden whitespace-pre-line print:block">{order}</span>
      </td>
      <td className="py-1 print:hidden">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`Remove ${who}`}
          onClick={onRemove}
        >
          <XIcon />
        </Button>
      </td>
    </tr>
  );
}
