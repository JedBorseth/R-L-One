import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Machine, StyleDetail, StyleRouteOpInput } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { insertSeq } from "@/components/production/route-editor";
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
import { describeExit } from "@/lib/errors";
import { formatNumber } from "@/lib/format";
import { estimatingKey, operationCodesAtom, setStyleRouteAtom } from "@/rpc/estimating";
import { outsideProcessesAtom } from "@/rpc/outwork";
import { machinesAtom } from "@/rpc/production";
import { NONE, ServerError } from "./dialog-parts";

/** The step takes its machine's standard operation. */
const MACHINE_DEFAULT = "_machine";

interface Row {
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
}

let nextKey = 1;

const rowsOf = (style: StyleDetail): Array<Row> =>
  style.route.map((op) => ({
    key: nextKey++,
    seq: op.seq,
    machineCode: op.machineCode,
    operationCode: op.operationCode ?? NONE,
    outsideProcessCode: op.outsideProcessCode ?? NONE,
    setupMinutes: op.setupMinutes,
    runSpeed: op.runSpeed,
    operators: op.operators,
  }));

/** The route to save, or a sentence saying what is wrong with it. */
export function routeToSave(
  rows: ReadonlyArray<Row>,
): { ok: true; route: Array<StyleRouteOpInput> } | { ok: false; message: string } {
  const seen = new Set<number>();
  const route: Array<StyleRouteOpInput> = [];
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
    route.push({
      seq: row.seq,
      machineCode: row.machineCode,
      ...(row.operationCode === MACHINE_DEFAULT
        ? {}
        : { operationCode: row.operationCode === NONE ? null : row.operationCode }),
      outsideProcessCode: row.outsideProcessCode === NONE ? null : row.outsideProcessCode,
      ...(row.setupMinutes !== undefined ? { setupMinutes: Math.round(row.setupMinutes) } : {}),
      ...(row.runSpeed !== undefined ? { runSpeed: row.runSpeed } : {}),
      ...(row.operators !== undefined ? { operators: Math.round(row.operators) } : {}),
    });
  }
  return { ok: true, route: route.sort((a, b) => a.seq - b.seq) };
}

const numberValue = (value: string) => (value === "" ? undefined : Number(value));

/**
 * Edits a style's standard route in place: the machines new specs of the style go through,
 * in sequence order. Setup, speed and crew left blank take the machine's standard.
 */
export function StyleRouteEditor({
  style,
  onDone,
}: {
  readonly style: StyleDetail;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setStyleRouteAtom, { mode: "promiseExit" });
  const machinesResult = useAtomValue(machinesAtom);
  const operationCodes = AsyncResult.getOrElse(useAtomValue(operationCodesAtom), () => []);
  const processes = AsyncResult.getOrElse(useAtomValue(outsideProcessesAtom), () => []);
  const [rows, setRows] = useState<Array<Row>>(() => rowsOf(style));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const onSave = async () => {
    const checked = routeToSave(rows);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    setBusy(true);
    const exit = await save({
      payload: { id: style.id, route: checked.route },
      reactivityKeys: [estimatingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Saved the route of style ${style.styleNo} ${style.fluteCode}`, {
        description: exit.value.route.length === 1 ? "1 step" : `${exit.value.route.length} steps`,
      });
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">Seq</TableHead>
              <TableHead className="min-w-48">Machine</TableHead>
              <TableHead className="min-w-44">Operation</TableHead>
              <TableHead className="min-w-36">Done by</TableHead>
              <TableHead className="w-28">Setup (min)</TableHead>
              <TableHead className="w-32">Run speed (/h)</TableHead>
              <TableHead className="w-24">Operators</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-muted-foreground py-6 text-center">
                  No steps. New specs of this style start with an empty route.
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
                  <TableCell>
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
      <p className="text-muted-foreground text-xs">
        Steps run in sequence order. Leave setup, speed or operators blank to use the machine's
        standard. A step a supplier does keeps the machine it would run on in-house; jobs of the
        style ask for its purchase order.
      </p>
      <ServerError message={error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" size="sm" onClick={addStep}>
          <PlusIcon />
          Add step
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={onSave} disabled={busy}>
            Save route
          </Button>
        </div>
      </div>
    </div>
  );
}
