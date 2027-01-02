import { clamp, intText, num, numOr } from "../common.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  OneTimeCharge,
  OverLayout,
  QuoteEngine,
  QuotingContext,
} from "../types.ts";
import { dieText } from "./boxes/calc.ts";
import { DIE_CUTTER_LABELS } from "./boxes/geometry.ts";
import { type CuttingDie, type DieCutter, readDie } from "./boxes/inputs.ts";

/**
 * A die cutting process per break (docs/quoting.md, "A process for each break"): a short run on
 * the flatbed and a long one on the rotary, on one quote. The quote's own process is for its
 * smallest quantities; each of these takes over from the quantity it names. Every break is the
 * whole quote priced on its process, so its number up, stripping and set-ups are its own, and the
 * item takes the process of the break ordered.
 */
export interface DieProcess {
  /** Breaks of this many and up run on it, until a larger one takes over. */
  readonly fromQty: number;
  readonly machine: DieCutter;
  /** Hand stripping difficulty, 0 (none) to 4. */
  readonly stripDiff: number;
  /** Pieces the die cuts at a time; left out for the quote's own. */
  readonly up?: number;
  /** The sheet it runs, inches; left out for the quote's own. */
  readonly sheetW?: number;
  readonly sheetL?: number;
  /** Its die: another machine takes another one. */
  readonly die: CuttingDie;
}

export const MAX_DIE_PROCESSES = 3;

export interface DieProcessInputs extends BaseInputs {
  /** In order of quantity; left out when every break runs on the quote's own process. */
  readonly dieProcesses?: ReadonlyArray<DieProcess>;
}

/** How a quote type says how it is die cut. */
export interface DieProcessType<I> {
  readonly isDieCut: (inputs: I) => boolean;
  /** The die cutters it runs on; a process on another runs on the first. */
  readonly cutters: ReadonlyArray<DieCutter>;
  /** The inputs run on a process instead of the quote's own. */
  readonly on: (inputs: I, process: DieProcess, ctx: QuotingContext) => I;
  /** A process's number out above what its own sheet holds, when `on` can't show it. */
  readonly over?: (
    inputs: I,
    process: DieProcess,
    ctx: QuotingContext,
  ) => ReadonlyArray<OverLayout>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const readProcesses = (
  raw: unknown,
  cutters: ReadonlyArray<DieCutter>,
): ReadonlyArray<DieProcess> => {
  if (!Array.isArray(raw)) return [];
  const taken = new Set<number>();
  return raw
    .filter(isRecord)
    .map((p): DieProcess => {
      const up = Math.round(numOr(p.up, 0));
      const w = num(p.sheetW);
      const l = num(p.sheetL);
      return {
        fromQty: Math.max(1, Math.round(numOr(p.fromQty, 1))),
        machine: cutters.find((m) => m === p.machine) ?? cutters[0] ?? "rotary",
        stripDiff: clamp(Math.round(numOr(p.stripDiff, 0)), 0, 4),
        ...(up > 0 ? { up } : {}),
        ...(w > 0 && l > 0 ? { sheetW: w, sheetL: l } : {}),
        die: readDie(p.die),
      };
    })
    .sort((a, b) => a.fromQty - b.fromQty)
    .filter((p) => !taken.has(p.fromQty) && taken.add(p.fromQty))
    .slice(0, MAX_DIE_PROCESSES);
};

/** The process a quantity runs on; null for the quote's own. */
export const dieProcessAt = (
  processes: ReadonlyArray<DieProcess>,
  qty: number,
): DieProcess | null => processes.filter((p) => qty >= p.fromQty).at(-1) ?? null;

const processText = (p: DieProcess): string =>
  [
    DIE_CUTTER_LABELS[p.machine],
    ...(p.up ? [`${p.up} out`] : []),
    ...(p.stripDiff > 0 ? [`stripping ${p.stripDiff}`] : []),
    dieText(p.die),
  ].join(" · ");

/** The quote priced on one process, and the breaks that take it. */
interface Run {
  /** null for the quote's own process. */
  readonly process: DieProcess | null;
  readonly result: CalcResult;
}

/**
 * The runs' rows as one table. A row two runs word differently ("÷ 2 up", "÷ 4 up") is a row
 * each; `split` lists those, whose values a break shows only on its own run's row.
 */
const mergeRows = (runs: ReadonlyArray<Run>) => {
  const split = new Set<string>();
  const rows: Array<CalcRow & { readonly was: string }> = [];
  runs.forEach((run, i) => {
    let at = -1;
    for (const row of run.result.rows) {
      const same = rows.findIndex((r) => r.was === row.key && r.label === row.label);
      if (same >= 0) {
        at = same;
        continue;
      }
      const twin = rows.findLastIndex((r) => r.was === row.key);
      const heads = row.section !== undefined && !rows.some((r) => r.section === row.section);
      const { section, ...rest } = row;
      const added = { ...rest, ...(heads ? { section } : {}), was: row.key };
      if (twin >= 0) {
        split.add(row.key);
        at = twin + 1;
        rows.splice(at, 0, { ...added, key: `${row.key}__${i}` });
      } else {
        at += 1;
        rows.splice(at, 0, added);
      }
    }
  });
  return {
    split,
    rows: rows.map(
      ({ was, ...row }): CalcRow =>
        split.has(was) && row.key === was ? { ...row, key: `${was}__0` } : row,
    ),
  };
};

const priceOnProcesses = <I extends DieProcessInputs>(
  engine: QuoteEngine<I>,
  type: DieProcessType<I>,
  inputs: I,
  processes: ReadonlyArray<DieProcess>,
  ctx: QuotingContext,
): CalcResult => {
  const { dieProcesses: _, ...rest } = inputs;
  const own = rest as unknown as I;
  const main: Run = { process: null, result: engine.calc(own, ctx) };
  const others = processes.map(
    (process): Run => ({ process, result: engine.calc(type.on(own, process, ctx), ctx) }),
  );
  // A band's quantity follows the sheet, so each run says what quantity its own band takes.
  const runOf = (key: string): Run =>
    others.findLast(
      (r) => (r.result.columns.find((c) => c.key === key)?.qty ?? 0) >= (r.process?.fromQty ?? 0),
    ) ?? main;
  const picked = main.result.columns.map((c) => runOf(c.key));
  const used = [main, ...others].filter((r) => picked.includes(r));
  const [first] = used;
  if (!first || (used.length === 1 && first === main)) {
    return {
      ...main.result,
      summary: [...main.result.summary, ...processes.map(processSummary)],
    };
  }
  const quantitiesOf = (r: Run) =>
    r.result.columns.filter((c, i) => picked[i] === r && c.qty > 0).map((c) => c.qty);
  const overLayout = used.flatMap((r): ReadonlyArray<OverLayout> => {
    const found = [
      ...(r.result.overLayout ?? []),
      ...(r.process ? (type.over?.(own, r.process, ctx) ?? []) : []),
    ];
    const quantities = quantitiesOf(r);
    // A process with no number of its own runs the quote's, which is said where that was typed.
    return found.map((o) =>
      r.process === null || r.process.up === undefined
        ? { ...o, quantities }
        : { ...o, quantities, process: processes.indexOf(r.process) },
    );
  });
  const { rows, split } = mergeRows(used);
  const label = (r: Run) => (r.process ? DIE_CUTTER_LABELS[r.process.machine] : "Quote's own");
  const { overLayout: _own, ...firstResult } = first.result;
  return {
    ...firstResult,
    ...(overLayout.length > 0 ? { overLayout } : {}),
    columns: main.result.columns.map((mine, i): CalcColumn => {
      const run = picked[i] ?? main;
      const col = run.result.columns.find((c) => c.key === mine.key) ?? mine;
      const shown = Object.fromEntries(
        [...split].flatMap((key) =>
          used.map((r, n) => [`${key}__${n}`, r === run ? (col.values[key] ?? null) : null]),
        ),
      );
      return { ...col, values: { ...col.values, ...shown, dieProcess: label(run) } };
    }),
    rows: [
      ...rows.slice(0, 1),
      { key: "dieProcess", label: "Die cutting process", fmt: "text" },
      ...rows.slice(1),
    ],
    summary: [...first.result.summary, ...processes.map(processSummary)],
    warnings: [...new Set(used.flatMap((r) => r.result.warnings))],
    // A tip is a price on its run's process, so it holds only while the quantity stays on it.
    nearBreaks: used.flatMap((r) =>
      r.result.nearBreaks.filter(
        (nb) => runOf(nb.columnKey) === r && dieProcessAt(processes, nb.qty) === r.process,
      ),
    ),
    oneTime: [
      ...first.result.oneTime.filter((c) => c.kind !== "die"),
      ...used.flatMap((r, n) =>
        r.result.oneTime
          .filter((c) => c.kind === "die")
          .map(
            (c): OneTimeCharge => ({
              ...c,
              key: n === 0 ? c.key : `${c.key}_${n}`,
              label: `${c.label}, for ${quantitiesOf(r).map(intText).join(", ")}`,
              quantities: quantitiesOf(r),
            }),
          ),
      ),
    ],
    alternatives: [],
  };
};

const processSummary = (p: DieProcess) => ({
  label: `Die cut from ${intText(p.fromQty)}`,
  value: processText(p),
});

/** A type's `engine` with a die cutting process of their own for its larger breaks. */
export const withDieProcesses = <I extends DieProcessInputs>(
  engine: QuoteEngine<I>,
  type: DieProcessType<I>,
): QuoteEngine<I> => {
  const processesOf = (inputs: I) => (type.isDieCut(inputs) ? (inputs.dieProcesses ?? []) : []);
  return {
    ...engine,
    normalize: (raw, ctx) => {
      const inputs = engine.normalize(raw, ctx);
      const dieProcesses = readProcesses(
        isRecord(raw) ? raw.dieProcesses : undefined,
        type.cutters,
      );
      return dieProcesses.length === 0 ? inputs : { ...inputs, dieProcesses };
    },
    calc: (inputs, ctx) => {
      const processes = processesOf(inputs);
      return processes.length === 0
        ? engine.calc(inputs, ctx)
        : priceOnProcesses(engine, type, inputs, processes, ctx);
    },
    describe: (inputs, ctx) => {
      const d = engine.describe(inputs, ctx);
      const processes = processesOf(inputs);
      return processes.length === 0
        ? d
        : {
            ...d,
            lines: [
              ...d.lines,
              ...processes.map(
                (p) =>
                  `${intText(p.fromQty)} and up: ${DIE_CUTTER_LABELS[p.machine].toLowerCase()} die cut`,
              ),
            ],
          };
    },
    toSpec: (inputs, column, ctx) => {
      const process = dieProcessAt(processesOf(inputs), column.qty);
      return engine.toSpec(process ? type.on(inputs, process, ctx) : inputs, column, ctx);
    },
  };
};
