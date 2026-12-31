import { inchesText } from "../Inches.ts";
import type { QuotingMachine } from "../Quote.ts";
import { num, round } from "./common.ts";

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

const isRecord = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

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

/** A speed for double wall is a slower one, never faster than the machine now runs. */
const slowerSpeed = (key: string, row: Row, runPerHr: number | null): Row =>
  runPerHr !== null && num(row[key]) > runPerHr ? { [key]: runPerHr } : {};

const boxRow = (row: Row, m: MachineFigures): Row => ({
  ...row,
  wages: m.wages,
  noBen: true,
  hydro: m.machine,
  ...figure("setupHrs", hours(m.setupMin)),
  ...figure("pcsPerHr", m.runPerHr),
  ...slowerSpeed("pcsPerHrDW", row, m.runPerHr),
});

const partitionRow = (row: Row, m: MachineFigures): Row => ({
  ...row,
  wages: m.wages,
  noBen: true,
  machine: m.machine,
  // Set up at the machine's own wages.
  setupRate: null,
  ...figure("setupHrs", hours(m.setupMin)),
  ...figure("pcsHr", m.runPerHr),
  ...slowerSpeed("pcsHrDW", row, m.runPerHr),
});

const customRow = (row: Row, m: MachineFigures): Row => ({
  ...row,
  ratePerHr: m.hourly,
  crew: m.crew,
  ...figure("defaultSetupMin", m.setupMin),
  ...figure("defaultRunPerHr", m.runPerHr),
});

/** The named fields of `table` from the machine in its `codeKey`; none while it names none. */
const fromCode = (
  table: Row,
  codeKey: string,
  machineOf: MachineLookup,
  fields: (m: MachineFigures) => Row,
): Row => {
  const m = machineOf(table[codeKey]);
  return m === null ? {} : fields(m);
};

/** How each rate table (by rates key) reads the machines its rows name. */
const TABLES: Readonly<Record<string, (table: Row, machineOf: MachineLookup) => Row>> = {
  boxes: (table, machineOf) => ({
    ...table,
    ...(Array.isArray(table.machines)
      ? {
          machines: table.machines.map((row: unknown) => {
            const m = isRecord(row) ? machineOf(row.machineCode) : null;
            return m === null ? row : boxRow(row as Row, m);
          }),
        }
      : {}),
  }),
  partition: (table, machineOf) => ({
    ...table,
    ...(isRecord(table.machines)
      ? {
          machines: Object.fromEntries(
            Object.entries(table.machines).map(([key, row]) => {
              const m = isRecord(row) ? machineOf(row.machineCode) : null;
              return [key, m === null ? row : partitionRow(row as Row, m)];
            }),
          ),
        }
      : {}),
    // Assembly is priced by the partition; its rate only turns those dollars into hours.
    ...fromCode(table, "manualMachineCode", machineOf, (m) => ({ manualHourly: m.perPerson })),
  }),
  lamination: (table, machineOf) => ({
    ...table,
    ...fromCode(table, "machineCode", machineOf, (m) => ({
      crew: m.crew,
      ratePerPerson: m.perPerson,
      ...figure("setupMin", m.setupMin),
      ...figure("speed", m.runPerHr),
    })),
  }),
  sheeter: (table, machineOf) => ({
    ...table,
    // The sheeter's own work is priced by the sheet; its set-up and speed say how long it takes.
    ...fromCode(table, "sheeterMachineCode", machineOf, (m) => ({
      ...figure("sheeterSetupHrs", hours(m.setupMin)),
      ...figure("sheeterRunPerHr", m.runPerHr),
    })),
    ...fromCode(table, "laminatorMachineCode", machineOf, (m) => ({
      lamHourly: m.hourly,
      ...figure("lamPcsHr", m.runPerHr),
    })),
  }),
  kitting: (table, machineOf) => ({
    ...table,
    ...fromCode(table, "machineCode", machineOf, (m) => ({ ratePerPerson: m.perPerson })),
  }),
  custom: (table, machineOf) => ({
    ...table,
    ...(Array.isArray(table.workcenters)
      ? {
          workcenters: table.workcenters.map((row: unknown) => {
            // Work a supplier does is charged at the supplier's rate, whatever step it lands on.
            const m = isRecord(row) && row.kind !== "outside" ? machineOf(row.machineCode) : null;
            return m === null ? row : customRow(row as Row, m);
          }),
        }
      : {}),
  }),
};

/** A saved rate table with the figures of the machines its rows name. */
export const withMachineRates = (
  ratesKey: string,
  table: unknown,
  machineOf: MachineLookup,
): unknown => {
  const read = Object.hasOwn(TABLES, ratesKey) ? TABLES[ratesKey] : undefined;
  return read !== undefined && isRecord(table) ? read(table, machineOf) : table;
};
