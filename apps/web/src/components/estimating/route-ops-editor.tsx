import { useAtomValue } from "@effect/atom-react";
import type { Machine, SpecRouteOpInput, StyleRouteOp, StyleRouteOpInput } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { insertSeq } from "@/components/production/route-editor";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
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
import { formatNumber } from "@/lib/format";
import { operationCodesAtom } from "@/rpc/estimating";
import { outsideProcessesAtom } from "@/rpc/outwork";
import { machinesAtom } from "@/rpc/production";
import { NONE } from "./dialog-parts";

/** The step takes its machine's standard operation. */
const MACHINE_DEFAULT = "_machine";

export interface Row {
  /** Stable React key: rows have no id until saved. */
  readonly key: number;
  readonly seq: number | undefined;
  readonly machineCode: string;
  /** A code, `NONE` or `MACHINE_DEFAULT`. */
  readonly operationCode: string;
  /** An `outside_process` code when a supplier does the step, else `NONE`. */
  readonly outsideProcessCode: string;
  /** Blank: the machine's standard. */
  readonly setupMinutes: number | undefined;
  readonly runSpeed: number | undefined;
  readonly operators: number | undefined;
  /** Fields this editor does not show, kept with the step wherever it moves. */
  readonly extra?: RouteOpExtras;
}

/** What a step holds that the editor does not show: a style step's conditions, an item's piece. */
export type RouteOpExtras = Partial<StyleRouteOpInput> & Pick<SpecRouteOpInput, "piece">;
/** A step to save. */
export type RouteOpToSave = StyleRouteOpInput & Pick<SpecRouteOpInput, "piece">;

let nextKey = 1;

/** A saved step, as a style's or a spec's route returns it. */
export type RouteOp = Pick<
  StyleRouteOp,
  | "seq"
  | "machineCode"
  | "operationCode"
  | "setupMinutes"
  | "runSpeed"
  | "operators"
  | "outsideProcessCode"
>;

/** Editor rows for saved steps, in sequence order. */
export const rowsOf = <O extends RouteOp>(
  route: ReadonlyArray<O>,
  carry?: (op: O) => RouteOpExtras,
): Array<Row> =>
  [...route]
    .sort((a, b) => a.seq - b.seq)
    .map((op) => ({
      ...(carry ? { extra: carry(op) } : {}),
      key: nextKey++,
      seq: op.seq,
      machineCode: op.machineCode,
      operationCode: op.operationCode ?? NONE,
      outsideProcessCode: op.outsideProcessCode ?? NONE,
      setupMinutes: op.setupMinutes,
      runSpeed: op.runSpeed,
      operators: op.operators,
    }));

const wholeOrBlank = (value: number | undefined) =>
  value === undefined || (Number.isInteger(value) && value >= 0);

/** The route to save, or a sentence saying what is wrong with it. */
export function routeToSave(
  rows: ReadonlyArray<Row>,
  /** The machine's own run speed; 0 or undefined when it has none. */
  speedOf: (machineCode: string) => number | undefined,
): { ok: true; route: Array<RouteOpToSave> } | { ok: false; message: string } {
  const seen = new Set<number>();
  const route: Array<RouteOpToSave> = [];
  for (const [i, row] of rows.entries()) {
    const label = `Step ${i + 1}`;
    if (row.seq === undefined || !Number.isInteger(row.seq) || row.seq <= 0) {
      return { ok: false, message: `${label}: the sequence is a whole number above 0.` };
    }
    if (seen.has(row.seq)) {
      return { ok: false, message: `Two steps have sequence ${row.seq}.` };
    }
    seen.add(row.seq);
    if (!row.machineCode) return { ok: false, message: `${label}: choose a machine.` };
    if (!wholeOrBlank(row.setupMinutes)) {
      return { ok: false, message: `${label}: the set-up is whole minutes, 0 or more.` };
    }
    if (!wholeOrBlank(row.operators)) {
      return { ok: false, message: `${label}: operators is a whole number, 0 or more.` };
    }
    // A machine with no speed in Setup gives its steps 0, which saves as it is.
    const noSpeed = row.runSpeed === 0 && (speedOf(row.machineCode) ?? 0) > 0;
    if (row.runSpeed !== undefined && (!(row.runSpeed >= 0) || noSpeed)) {
      return {
        ok: false,
        message: `${label}: the run speed is above 0, or blank for the machine's standard.`,
      };
    }
    route.push({
      ...row.extra,
      seq: row.seq,
      machineCode: row.machineCode,
      ...(row.operationCode === MACHINE_DEFAULT
        ? {}
        : { operationCode: row.operationCode === NONE ? null : row.operationCode }),
      outsideProcessCode: row.outsideProcessCode === NONE ? null : row.outsideProcessCode,
      ...(row.setupMinutes !== undefined ? { setupMinutes: row.setupMinutes } : {}),
      ...(row.runSpeed !== undefined ? { runSpeed: row.runSpeed } : {}),
      ...(row.operators !== undefined ? { operators: row.operators } : {}),
    });
  }
  return { ok: true, route: route.sort((a, b) => a.seq - b.seq) };
}

const numberValue = (value: string) => (value === "" ? undefined : Number(value));

/**
 * Edits a route: the machines a job goes through, in sequence order. Setup, speed and crew
 * left blank take the machine's standard. Used for a style's standard route and a spec's
 * route; `onSave` sends it and answers with the server's refusal, or null when saved.
 */
export function RouteOpsEditor<O extends RouteOp = RouteOp>({
  route,
  onSave,
  onDone,
  emptyText,
  hint,
  tools,
  carry,
}: {
  readonly route: ReadonlyArray<O>;
  /** Fields of a saved step the editor keeps with it without showing them. */
  readonly carry?: (op: O) => RouteOpExtras;
  readonly onSave: (route: Array<RouteOpToSave>) => Promise<string | null>;
  readonly onDone: () => void;
  readonly emptyText: string;
  readonly hint: ReactNode;
  /** More buttons beside "Add step"; `replace` swaps every row for these steps. */
  readonly tools?: (replace: (route: ReadonlyArray<RouteOp>) => void) => ReactNode;
}) {
  const machinesResult = useAtomValue(machinesAtom);
  const operationCodes = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
  const processes = AsyncResult.getOrElse(useAtomValue(outsideProcessesAtom), () => []);
  const [rows, setRows] = useState<Array<Row>>(() => rowsOf(route, carry));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened] = useState(rows);
  useDirtyDialog(rows !== opened);
  useSavingDialog(busy);

  const machines = useMemo(() => {
    const list: Array<Machine> = AsyncResult.isSuccess(machinesResult)
      ? [...machinesResult.value]
      : [];
    return list.sort((a, b) => a.code.localeCompare(b.code));
  }, [machinesResult]);
  const byCode = useMemo(() => new Map(machines.map((m) => [m.code, m])), [machines]);

  const machineOptions = (current: string) => [
    ...(current && !byCode.has(current) ? [{ value: current, label: current }] : []),
    ...machines.map((m) => ({
      value: m.code,
      label: m.description ? `${m.code} · ${m.description}` : m.code,
    })),
  ];
  const operationOptions = (current: string) => [
    { value: MACHINE_DEFAULT, label: "Machine's standard" },
    { value: NONE, label: "None" },
    ...(current !== MACHINE_DEFAULT &&
    current !== NONE &&
    !operationCodes.some((c) => c.code === current)
      ? [{ value: current, label: current }]
      : []),
    ...operationCodes.map((c) => ({
      value: c.code,
      label: c.description ? `${c.code} · ${c.description}` : c.code,
    })),
  ];

  const processOptions = (current: string) => [
    { value: NONE, label: "Us" },
    ...(current !== NONE && !processes.some((c) => c.code === current)
      ? [{ value: current, label: current }]
      : []),
    ...processes.map((c) => ({ value: c.code, label: `Supplier: ${c.description || c.code}` })),
  ];

  const change = (key: number, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addStep = () =>
    setRows((current) => {
      const last = current.reduce<number | null>(
        (max, r) => (r.seq !== undefined && (max === null || r.seq > max) ? r.seq : max),
        null,
      );
      return [
        ...current,
        {
          key: nextKey++,
          seq: insertSeq(last, null) ?? undefined,
          machineCode: "",
          operationCode: MACHINE_DEFAULT,
          outsideProcessCode: NONE,
          setupMinutes: undefined,
          runSpeed: undefined,
          operators: undefined,
        },
      ];
    });

  /** Moves a step up or down a place: the two steps swap places and sequence numbers. */
  const move = (index: number, by: -1 | 1) =>
    setRows((current) => {
      const other = index + by;
      const a = current[index];
      const b = current[other];
      if (!a || !b) return current;
      const next = [...current];
      next[index] = { ...b, seq: a.seq };
      next[other] = { ...a, seq: b.seq };
      return next;
    });

  const save = async () => {
    const checked = routeToSave(rows, (code) => byCode.get(code)?.runSpeed);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    setBusy(true);
    const refusal = await onSave(checked.route);
    setBusy(false);
    if (refusal === null) onDone();
    else setError(refusal);
  };

  return (
    <div className="grid gap-4">
      <LeaveGuard
        shouldBlock={() => rows !== opened}
        description="The route has changes that are not saved. Leaving now throws them away."
      />
      <div className="overflow-x-auto rounded-md border">
        <Table className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">Seq</TableHead>
              <TableHead className="min-w-48">Machine</TableHead>
              <TableHead className="min-w-44">Operation</TableHead>
              <TableHead className="min-w-36">Done by</TableHead>
              <TableHead className="w-28">Setup (min)</TableHead>
              <TableHead className="w-32">Run speed (/h)</TableHead>
              <TableHead className="w-24">Operators</TableHead>
              <TableHead className="w-28">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-muted-foreground py-6 text-center">
                  {emptyText}
                </TableCell>
              </TableRow>
            )}
            {rows.map((row, i) => {
              const machine = byCode.get(row.machineCode);
              const step = `Step ${i + 1}`;
              return (
                <TableRow key={row.key}>
                  <TableCell>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      className="tabular"
                      aria-label={`${step} sequence`}
                      value={row.seq ?? ""}
                      onChange={(e) => change(row.key, { seq: numberValue(e.target.value) })}
                    />
                  </TableCell>
                  <TableCell>
                    <Select
                      value={row.machineCode}
                      onValueChange={(machineCode) =>
                        // A different machine brings its own standard operation, setup, speed
                        // and crew.
                        change(row.key, {
                          machineCode,
                          operationCode: MACHINE_DEFAULT,
                          setupMinutes: undefined,
                          runSpeed: undefined,
                          operators: undefined,
                        })
                      }
                    >
                      <SelectTrigger className="w-full" aria-label={`${step} machine`}>
                        <SelectValue placeholder="Choose a machine" />
                      </SelectTrigger>
                      <SelectContent>
                        {machineOptions(row.machineCode).map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={row.operationCode}
                      onValueChange={(operationCode) => change(row.key, { operationCode })}
                    >
                      <SelectTrigger className="w-full" aria-label={`${step} operation`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {operationOptions(row.operationCode).map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={row.outsideProcessCode}
                      onValueChange={(outsideProcessCode) =>
                        change(row.key, { outsideProcessCode })
                      }
                    >
                      <SelectTrigger className="w-full" aria-label={`${step} done by`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {processOptions(row.outsideProcessCode).map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      className="tabular"
                      aria-label={`${step} setup minutes`}
                      placeholder={machine ? formatNumber(machine.setupMinutes) : undefined}
                      value={row.setupMinutes ?? ""}
                      onChange={(e) =>
                        change(row.key, { setupMinutes: numberValue(e.target.value) })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="tabular"
                      aria-label={`${step} run speed`}
                      placeholder={machine ? formatNumber(machine.runSpeed) : undefined}
                      value={row.runSpeed ?? ""}
                      onChange={(e) => change(row.key, { runSpeed: numberValue(e.target.value) })}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      className="tabular"
                      aria-label={`${step} operators`}
                      placeholder={machine ? formatNumber(machine.operators) : undefined}
                      value={row.operators ?? ""}
                      onChange={(e) => change(row.key, { operators: numberValue(e.target.value) })}
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move step ${i + 1} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move step ${i + 1} down`}
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove step ${i + 1}`}
                      onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                    >
                      <Trash2Icon />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-muted-foreground text-xs">{hint}</p>
      <Refusal message={error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={addStep}>
            <PlusIcon />
            Add step
          </Button>
          {tools?.((next) =>
            // A step on a machine the route already had stays with the same piece.
            setRows((current) =>
              rowsOf(next, (op) => {
                const piece = current.find((r) => r.machineCode === op.machineCode)?.extra?.piece;
                return piece === undefined ? {} : { piece };
              }),
            ),
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={busy}>
            Save route
          </Button>
        </div>
      </div>
    </div>
  );
}
