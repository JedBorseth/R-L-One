import { BOX_CENTRE, SETUP_CENTRE } from "./types/custom-centres.ts";

/**
 * Where a quoted step's RL One machine is kept (docs/quoting.md, "Machines for quoted steps"):
 * each rate names the machine its work runs on, so the machine picked for a step while a quote
 * is converted can be put on the rate and the next quote need not ask.
 */

/** A rate's place in a saved rate table: a `{key}` row of a list, a row by name, or one field. */
export type MachineSlot =
  | {
      readonly ratesKey: string;
      readonly in: "list" | "map";
      readonly at: string;
      readonly key: string;
    }
  | { readonly ratesKey: string; readonly in: "field"; readonly at: string };

const boxesSlot = (key: string): MachineSlot | null =>
  // "To be decided" is a different machine on every job, and so is hand stripping, which RL
  // plans by how hard it is.
  key === "tbd" || key === "stripping"
    ? null
    : { ratesKey: "boxes", in: "list", at: "machines", key };

const field = (ratesKey: string, at: string): MachineSlot => ({ ratesKey, in: "field", at });

/**
 * The rate whose machine a step (`SpecRouteDraft.machineKey`) goes on, by its quote type's rate
 * table; null when it has none, or when the right machine differs from job to job, so one picked
 * for a job is not kept for the next.
 */
export const machineSlotOf = (ratesKey: string, machineKey: string): MachineSlot | null => {
  if (machineKey === "") return null;
  switch (ratesKey) {
    case "boxes":
      return boxesSlot(machineKey);
    case "lamination":
      // Its gluing and die cutting run on the box quotes' machines.
      return machineKey === "laminator" ? field(ratesKey, "machineCode") : boxesSlot(machineKey);
    case "partition":
      // Hand assembly goes by how many cells there are, stripping by how hard it is.
      return machineKey === "strip" || machineKey === "assembly"
        ? null
        : { ratesKey, in: "map", at: "machines", key: machineKey };
    case "sheeter":
      return machineKey === "sheeter"
        ? field(ratesKey, "sheeterMachineCode")
        : machineKey === "laminator"
          ? field(ratesKey, "laminatorMachineCode")
          : null;
    case "kitting":
      return field(ratesKey, "machineCode");
    case "custom":
      // A Boxes rates' machine keeps it on that rate, and one from Setup is its own machine.
      if (machineKey.startsWith(BOX_CENTRE)) return boxesSlot(machineKey.slice(BOX_CENTRE.length));
      if (machineKey.startsWith(SETUP_CENTRE)) return null;
      return { ratesKey, in: "list", at: "workcenters", key: machineKey };
    default:
      return null;
  }
};

type Table = Readonly<Record<string, unknown>>;
const isTable = (v: unknown): v is Table =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The saved table with `code` on the rate at `slot`, when `replaces` says the code there now may
 * be replaced; the table itself when nothing changes. `inUse` is the table quotes are priced
 * from (saved values over the defaults): a rate it does not have is never added.
 */
export const withRateMachine = (
  saved: unknown,
  inUse: unknown,
  slot: MachineSlot,
  code: string,
  replaces: (now: string) => boolean,
): unknown => {
  const table = isTable(saved) ? saved : {};
  const used = isTable(inUse) ? inUse : {};
  const text = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : "");
  if (slot.in === "field") {
    return replaces(text(table[slot.at])) ? { ...table, [slot.at]: code } : saved;
  }
  if (slot.in === "map") {
    const rows = isTable(table[slot.at]) ? (table[slot.at] as Table) : {};
    const row = rows[slot.key];
    const known = isTable(used[slot.at]) && isTable((used[slot.at] as Table)[slot.key]);
    if (!known || !replaces(isTable(row) ? text(row.machineCode) : "")) return saved;
    return {
      ...table,
      [slot.at]: { ...rows, [slot.key]: { ...(isTable(row) ? row : {}), machineCode: code } },
    };
  }
  const listOf = (v: unknown) => (Array.isArray(v) ? (v as ReadonlyArray<unknown>) : []);
  const isRow = (r: unknown): r is Table => isTable(r) && r.key === slot.key;
  const rows = listOf(table[slot.at]);
  const row = rows.find(isRow);
  if (!listOf(used[slot.at]).some(isRow) || !replaces(text(row?.machineCode))) return saved;
  return {
    ...table,
    [slot.at]:
      row === undefined
        ? [...rows, { key: slot.key, machineCode: code }]
        : rows.map((r) => (r === row ? { ...row, machineCode: code } : r)),
  };
};
