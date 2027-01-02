import { isRecord } from "./common.ts";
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

const tableOf = (v: unknown): Readonly<Record<string, unknown>> => (isRecord(v) ? v : {});
const listOf = (v: unknown): ReadonlyArray<unknown> => (Array.isArray(v) ? v : []);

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
  const table = tableOf(saved);
  const used = tableOf(inUse)[slot.at];
  const text = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : "");
  if (slot.in === "field") {
    return replaces(text(table[slot.at])) ? { ...table, [slot.at]: code } : saved;
  }
  if (slot.in === "map") {
    const rows = tableOf(table[slot.at]);
    const row = tableOf(rows[slot.key]);
    if (!isRecord(tableOf(used)[slot.key]) || !replaces(text(row.machineCode))) return saved;
    return { ...table, [slot.at]: { ...rows, [slot.key]: { ...row, machineCode: code } } };
  }
  const isRow = (r: unknown) => isRecord(r) && r.key === slot.key;
  const rows = listOf(table[slot.at]);
  const at = rows.findIndex(isRow);
  const row = tableOf(rows[at]);
  if (!listOf(used).some(isRow) || !replaces(text(row.machineCode))) return saved;
  return {
    ...table,
    [slot.at]:
      at < 0
        ? [...rows, { key: slot.key, machineCode: code }]
        : rows.with(at, { ...row, machineCode: code }),
  };
};
