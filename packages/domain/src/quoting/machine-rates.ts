import { inchesText } from "../Inches.ts";
import type { QuotingMachine } from "../Quote.ts";
import { isRecord, num, round } from "./common.ts";

/**
 * Setup › Machines is the one machine rate table (docs/quoting.md, "Machine rates"). A rate row
 * that names an RL One machine takes that machine's people, hourly rates, set-up and speed; what
 * only the quote type knows (glue, ink and dies an hour, the double-wall speed, the small-run
 * set-up factor, what a step is counted in) stays on the row.
 *
 * A machine counts once somebody has entered an hourly rate for it. Until then, and for a row
 * that names no machine, the row's own figures price the quote; a set-up or speed the machine
 * leaves at 0 keeps the row's too, so no step is ever costed at nothing by an empty box.
 */

type Row = Readonly<Record<string, unknown>>;

/** What a machine costs and how it runs, as the quote types ask for it. */
export interface MachineFigures {
  readonly code: string;
  readonly description: string;
  readonly crew: number;
  /** $/hr for the whole crew; the rate a person costs is loaded already, so no benefits go on. */
  readonly wages: number;
  /** Variable and fixed $/hr of the machine itself. */
  readonly machine: number;
  /** `wages` and `machine` together. */
  readonly hourly: number;
  /** `hourly` over the crew. */
  readonly perPerson: number;
  /** Null when Setup has none. */
  readonly setupMin: number | null;
  readonly runPerHr: number | null;
}

/**
 * The largest sheet a machine takes, in inches; null while Setup has neither side. One side on
 * its own still limits that side.
 */
export const largestSheet = (
  machines: ReadonlyArray<QuotingMachine> | undefined,
  machineCode: string | null | undefined,
): { readonly w: number; readonly l: number } | null => {
  const code = machineCode?.toUpperCase();
  const m = code ? machines?.find((x) => x.code.toUpperCase() === code) : undefined;
  const side = (v: number | null | undefined) => (v ? v / 16 : Number.POSITIVE_INFINITY);
  return m && (m.maxSheetWidth16ths || m.maxSheetLength16ths)
    ? { w: side(m.maxSheetWidth16ths), l: side(m.maxSheetLength16ths) }
    : null;
};

/** What to say of a sheet too big for the machine it runs on, either way round; else null. */
export const sheetTooBig = (
  sheet: { readonly w: number; readonly l: number },
  largest: { readonly w: number; readonly l: number } | null,
  label: string,
): string | null => {
  if (largest === null) return null;
  const fits = (w: number, l: number) => w <= largest.w + 1e-6 && l <= largest.l + 1e-6;
  if (fits(sheet.w, sheet.l) || fits(sheet.l, sheet.w)) return null;
  const takes = [
    Number.isFinite(largest.w) ? `${inchesText(largest.w)} wide` : "",
    Number.isFinite(largest.l) ? `${inchesText(largest.l)} long` : "",
  ]
    .filter(Boolean)
    .join(" and ");
  return `The ${inchesText(sheet.w)} × ${inchesText(sheet.l)} sheet is too big for the ${label}, which takes up to ${takes}: cut fewer out or pick another die cutter.`;
};

/** A machine's figures; null while it has no hourly rate, so quotes don't read it yet. */
export const machineFigures = (m: QuotingMachine): MachineFigures | null => {
  const crew = Math.max(1, m.operators);
  const wages = m.labourRate * crew;
  const machine = m.variableRate + m.fixedRate;
  const hourly = wages + machine;
  if (!(hourly > 0)) return null;
  return {
    code: m.code,
    description: m.description,
    crew,
    wages,
    machine,
    hourly,
    perPerson: round(hourly / crew, 4),
    setupMin: m.setupMinutes > 0 ? m.setupMinutes : null,
    runPerHr: m.runSpeed > 0 ? m.runSpeed : null,
  };
};

export type MachineLookup = (code: unknown) => MachineFigures | null;

/** Machines by code, whatever case the row was saved in. */
export const machineLookup = (machines: ReadonlyArray<QuotingMachine>): MachineLookup => {
  const byCode = new Map(machines.map((m) => [m.code.toUpperCase(), machineFigures(m)]));
  return (code) =>
    typeof code === "string" ? (byCode.get(code.trim().toUpperCase()) ?? null) : null;
};

/** `key: value` when Setup has a value, ready to spread. */
const figure = (key: string, value: number | null): Row => (value === null ? {} : { [key]: value });
const hours = (minutes: number | null) => (minutes === null ? null : round(minutes / 60, 4));

/** A box or partition machine; the two tables name the machine's own $/hr and its speed apart. */
const stationFigures =
  (machineKey: string, speedKey: string) =>
  (m: MachineFigures, row: Row): Row => ({
    wages: m.wages,
    noBen: true,
    [machineKey]: m.machine,
    ...figure("setupHrs", hours(m.setupMin)),
    ...figure(speedKey, m.runPerHr),
    // A speed for double wall is a slower one, never faster than the machine now runs.
    ...(m.runPerHr !== null && num(row[`${speedKey}DW`]) > m.runPerHr
      ? { [`${speedKey}DW`]: m.runPerHr }
      : {}),
  });
const boxFigures = stationFigures("hydro", "pcsPerHr");
const partitionFigures = stationFigures("machine", "pcsHr");

/** A row of a table with the figures of the machine it names; as it is while it names none. */
const onMachine =
  (machineOf: MachineLookup, fields: (m: MachineFigures, row: Row) => Row) =>
  (row: unknown): unknown => {
    const m = isRecord(row) ? machineOf(row.machineCode) : null;
    return m === null ? row : { ...(row as Row), ...fields(m, row as Row) };
  };

/** The named fields of a table from the machine in its `code`; none while it names none. */
const fromCode = (
  code: unknown,
  machineOf: MachineLookup,
  fields: (m: MachineFigures) => Row,
): Row => {
  const m = machineOf(code);
  return m === null ? {} : fields(m);
};

/** What each rate table (by rates key) takes from the machines its rows name. */
const TABLES: Readonly<Record<string, (table: Row, machineOf: MachineLookup) => Row>> = {
  boxes: ({ machines }, machineOf) =>
    Array.isArray(machines) ? { machines: machines.map(onMachine(machineOf, boxFigures)) } : {},
  partition: ({ machines, manualMachineCode }, machineOf) => {
    // Set up at the machine's own wages.
    const onIts = onMachine(machineOf, (m, row) => ({
      ...partitionFigures(m, row),
      setupRate: null,
    }));
    return {
      ...(isRecord(machines)
        ? {
            machines: Object.fromEntries(
              Object.entries(machines).map(([key, row]) => [key, onIts(row)]),
            ),
          }
        : {}),
      // Assembly is priced by the partition; its rate only turns those dollars into hours.
      ...fromCode(manualMachineCode, machineOf, (m) => ({ manualHourly: m.perPerson })),
    };
  },
  lamination: ({ machineCode }, machineOf) =>
    fromCode(machineCode, machineOf, (m) => ({
      crew: m.crew,
      ratePerPerson: m.perPerson,
      ...figure("setupMin", m.setupMin),
      ...figure("speed", m.runPerHr),
    })),
  sheeter: ({ sheeterMachineCode, laminatorMachineCode }, machineOf) => ({
    // The sheeter's own work is priced by the sheet; its set-up and speed say how long it takes.
    ...fromCode(sheeterMachineCode, machineOf, (m) => ({
      ...figure("sheeterSetupHrs", hours(m.setupMin)),
      ...figure("sheeterRunPerHr", m.runPerHr),
    })),
    ...fromCode(laminatorMachineCode, machineOf, (m) => ({
      lamHourly: m.hourly,
      ...figure("lamPcsHr", m.runPerHr),
    })),
  }),
  kitting: ({ machineCode }, machineOf) =>
    fromCode(machineCode, machineOf, (m) => ({ ratePerPerson: m.perPerson })),
  custom: ({ workcenters }, machineOf) => {
    const onIts = onMachine(machineOf, (m, row) =>
      // Work a supplier does is charged at the supplier's rate, whatever step it lands on.
      row.kind === "outside"
        ? {}
        : {
            ratePerHr: m.hourly,
            crew: m.crew,
            ...figure("defaultSetupMin", m.setupMin),
            ...figure("defaultRunPerHr", m.runPerHr),
          },
    );
    return Array.isArray(workcenters) ? { workcenters: workcenters.map(onIts) } : {};
  },
};

/** A saved rate table with the figures of the machines its rows name. */
export const withMachineRates = (
  ratesKey: string,
  table: unknown,
  machineOf: MachineLookup,
): unknown => {
  const read = Object.hasOwn(TABLES, ratesKey) ? TABLES[ratesKey] : undefined;
  return read !== undefined && isRecord(table) ? { ...table, ...read(table, machineOf) } : table;
};
