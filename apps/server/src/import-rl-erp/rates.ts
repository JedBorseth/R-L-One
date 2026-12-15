/**
 * Maps rl-erp's quoting rate tables and shared settings (read by `legacy.ts`) onto RL One's
 * rate tables (`quoting_rates`, one per rates key) and settings (`quoting_settings`). Pure.
 *
 * RL One's engines kept rl-erp's field names and nesting (docs/quoting.md), so most of a table
 * carries across as is. What differs:
 *
 * - `boxes` is rl-erp's `boxpad` table. Its `nearBreakPct` is a shared setting in RL One. Its
 *   `gpPct` (a new box quote's gross profit) is the `gp` of boxpad.js's quote defaults: rl-erp
 *   starts every box style there, in code rather than in its rate table.
 * - Machine rows lose rl-erp's `workcenterId`; RL One rows name an RL One machine
 *   (`machineCode`) instead, which the import leaves as it is (set on the Quoting rates screen).
 * - `partition` drops the bobst and assembler rows, `nearBreakPct`, `manualWorkcenterId` and
 *   the chipboard's `vendorId`: RL One's partition engine has none of them. Its `chipRoll`
 *   (round 22: chipboard rolls bought by weight) carries across as is.
 * - `custom` comes from rl-erp's app settings (default margin, waste, minimum order) and its
 *   work centres, which only an rl-erp backup carries.
 *
 * Everything else rl-erp has that the engine's `defaultRates()` lacks is dropped and reported.
 */

import { mergeRates } from "@rl-one/domain/quoting";
import type { RlErpLegacy } from "./legacy.ts";

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isKeyedRows = (v: unknown): v is ReadonlyArray<Raw> =>
  Array.isArray(v) && v.length > 0 && isRecord(v[0]) && "key" in v[0];

/** An engine's rate table as RL One defines it. */
export interface RatesEngine {
  readonly ratesKey: string;
  defaultRates(): unknown;
}

export interface RatesImport {
  readonly ratesKey: string;
  /** Where in rl-erp it came from. */
  readonly source: string;
  /** The table to store (rl-erp's values in RL One's shape). */
  readonly value: Raw;
  /** rl-erp fields RL One's table has no place for (dropped). */
  readonly dropped: ReadonlyArray<string>;
  /** RL One fields rl-erp does not have (left as they are). */
  readonly notInRlErp: ReadonlyArray<string>;
  /** rl-erp has null where RL One has a number: the stored null keeps RL One's value. */
  readonly nullKeepsDefault: ReadonlyArray<string>;
  readonly notes: ReadonlyArray<string>;
}

/**
 * Keeps the parts of `raw` that `defaults` has a place for. Objects keep known keys; rows
 * with a `key` keep every row (a new row is checked against the first default row); other
 * arrays and values are taken as they are. `dropped` collects the paths left out.
 */
export const fitToDefaults = (
  defaults: unknown,
  raw: unknown,
  path = "",
): { value: unknown; dropped: Array<string> } => {
  const dropped: Array<string> = [];
  const at = (k: string) => (path ? `${path}.${k}` : k);
  if (isRecord(defaults) && isRecord(raw)) {
    const out: Raw = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!(k in defaults)) {
        dropped.push(at(k));
        continue;
      }
      const fit = fitToDefaults(defaults[k], v, at(k));
      out[k] = fit.value;
      dropped.push(...fit.dropped);
    }
    return { value: out, dropped };
  }
  if (isKeyedRows(defaults) && Array.isArray(raw)) {
    const value = raw.filter(isRecord).map((row) => {
      const d = defaults.find((x) => x.key === row.key) ?? defaults[0];
      const fit = fitToDefaults(d, row, at(String(row.key)));
      dropped.push(...fit.dropped);
      return fit.value;
    });
    return { value, dropped };
  }
  return { value: raw, dropped };
};

/** Paths `defaults` has that `value` does not, and paths where value is null over a number. */
const compare = (
  defaults: unknown,
  value: unknown,
  path: string,
  out: { missing: Array<string>; nulls: Array<string> },
) => {
  const at = (k: string) => (path ? `${path}.${k}` : k);
  if (isRecord(defaults)) {
    if (!isRecord(value)) return;
    for (const [k, d] of Object.entries(defaults)) {
      if (!(k in value)) out.missing.push(at(k));
      else compare(d, value[k], at(k), out);
    }
    return;
  }
  if (isKeyedRows(defaults) && Array.isArray(value)) {
    for (const d of defaults) {
      const row = value.find((x) => isRecord(x) && x.key === d.key);
      if (row === undefined) out.missing.push(at(String(d.key)));
      else compare(d, row, at(String(d.key)), out);
    }
    return;
  }
  if (typeof defaults === "number" && value === null) out.nulls.push(path);
};

const omit = (o: Raw, keys: ReadonlyArray<string>): Raw =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

const UNIT_LABELS = new Set(["sheets", "pcs", "boxes"]);
const KINDS = new Set(["machine", "manual", "outside"]);
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** rl-erp work centre → RL One custom work-centre row (`key` = rl-erp id). */
const customWorkCentre = (w: Raw): Raw => ({
  key: String(w.id),
  name: String(w.name ?? w.id),
  kind: KINDS.has(String(w.kind)) ? w.kind : "machine",
  ...(finite(w.ratePerHr) ? { ratePerHr: w.ratePerHr } : {}),
  ...(finite(w.crew) ? { crew: w.crew } : {}),
  ...(finite(w.defaultSetupMin) ? { defaultSetupMin: w.defaultSetupMin } : {}),
  ...(finite(w.defaultRunPerHr) ? { defaultRunPerHr: w.defaultRunPerHr } : {}),
  // rl-erp also counts 'partitions'; RL One counts those as pieces.
  unitLabel: UNIT_LABELS.has(String(w.unitLabel)) ? w.unitLabel : "pcs",
  active: w.active !== false,
});

/** The rl-erp source of each RL One rates key, before fitting it to RL One's table. */
const rlErpSource = (
  ratesKey: string,
  legacy: RlErpLegacy,
): { source: string; raw: Raw | null; notes: Array<string> } => {
  const t = legacy.tables;
  const notes: Array<string> = [];
  switch (ratesKey) {
    case "boxes": {
      if (t.boxpad && "nearBreakPct" in t.boxpad)
        notes.push("nearBreakPct goes to the shared settings");
      if (!t.boxpad) return { source: "boxpad.js", raw: null, notes };
      const gp = legacy.boxQuoteDefaults?.gp;
      if (finite(gp))
        notes.push("gpPct is the gross profit a new box quote starts from (boxpad.js DEFAULTS gp)");
      else notes.push("boxpad.js has no starting gross profit (DEFAULTS gp): gpPct left as it is");
      return {
        source: "settings.quoting.boxpad (boxpad.js RATES)",
        raw: {
          ...omit(t.boxpad, ["nearBreakPct"]),
          ...(finite(gp) ? { gpPct: gp } : {}),
          // rl-erp leaves these out of a row when they take the usual value; RL One spells them.
          machines: (Array.isArray(t.boxpad.machines) ? t.boxpad.machines : [])
            .filter(isRecord)
            .map((m) => ({
              ...m,
              noBen: m.noBen === true,
              basis: m.basis === "sheet" ? "sheet" : "piece",
              pcsPerHrDW: finite(m.pcsPerHrDW) ? m.pcsPerHrDW : null,
            })),
        },
        notes,
      };
    }
    case "partition":
      return { source: "settings.quoting.partition (partition.js DEF)", raw: t.partition, notes };
    case "sheeter":
      return { source: "settings.quoting.sheeter (sheeter.js DEF)", raw: t.sheeter, notes };
    case "lamination":
      return {
        source: "settings.quoting.lamination (laminate.js LAM_DEF)",
        raw: t.lamination,
        notes,
      };
    case "kitting":
      return { source: "settings.quoting.kitting (laminate.js KIT_DEF)", raw: t.kitting, notes };
    case "custom": {
      const s = legacy.settings;
      const raw: Raw = {};
      for (const k of ["defaultMarginPct", "defaultWastePct", "minOrderCharge"])
        if (finite(s[k])) raw[k] = s[k];
      if (legacy.workcenters.length > 0) raw.workcenters = legacy.workcenters.map(customWorkCentre);
      else notes.push("work centres come only from an rl-erp backup (--backup): left as they are");
      return { source: "app settings + workcenters (store.js, calc.js)", raw, notes };
    }
    default:
      return { source: "-", raw: null, notes: ["rl-erp has no table for it"] };
  }
};

/** rl-erp's rate tables in RL One's shapes, one per rates key RL One's engines use. */
export const rlErpRateTables = (
  legacy: RlErpLegacy,
  engines: ReadonlyArray<RatesEngine>,
): ReadonlyArray<RatesImport> => {
  const byKey = new Map<string, RatesEngine>();
  for (const e of engines) if (!byKey.has(e.ratesKey)) byKey.set(e.ratesKey, e);
  const out: Array<RatesImport> = [];
  for (const [ratesKey, engine] of byKey) {
    const { source, raw, notes } = rlErpSource(ratesKey, legacy);
    if (raw === null) continue;
    const defaults = engine.defaultRates();
    const placeholder = isRecord(defaults) && Object.keys(defaults).length === 0;
    if (placeholder) notes.push("RL One's engine has no rate table yet: stored as rl-erp has it");
    const fit = placeholder ? { value: raw, dropped: [] } : fitToDefaults(defaults, raw);
    const value = isRecord(fit.value) ? fit.value : {};
    const cmp = { missing: [] as Array<string>, nulls: [] as Array<string> };
    if (!placeholder) compare(defaults, value, "", cmp);
    // RL One's own links to its machines: never in rl-erp, kept as they are.
    const ownField = (p: string) => /(^|\.)([a-z]*MachineCode|machineCode)$/.test(p);
    if (cmp.missing.some(ownField)) notes.push("machine codes are RL One's own: kept as they are");
    out.push({
      ratesKey,
      source,
      value,
      dropped: fit.dropped,
      notInRlErp: cmp.missing.filter((p) => !ownField(p)),
      nullKeepsDefault: cmp.nulls,
      notes,
    });
  }
  return out;
};

/**
 * The table to store: the import over what is stored now, so fields only RL One has (machine
 * codes, a partition's calipers) survive a re-import while every rl-erp value wins.
 */
export const mergeOverStored = (stored: unknown, imported: Raw): Raw => {
  const merged = mergeRates(isRecord(stored) ? stored : {}, imported);
  return isRecord(merged) ? merged : imported;
};

/** rl-erp's shared quoting settings as an RL One settings patch (top-level keys). */
export const rlErpSettingsPatch = (
  legacy: RlErpLegacy,
): { patch: Raw; notes: ReadonlyArray<string> } => {
  const patch: Raw = {};
  const notes: Array<string> = [];
  const { benefits, fxBuy, usdSell } = legacy.shared;
  const ben: Raw = {};
  for (const k of ["cpp", "ei", "wcb", "holidays", "stat", "misc"])
    if (finite(benefits[k])) ben[k] = benefits[k];
  if (Object.keys(ben).length > 0) patch.benefits = ben;
  if (fxBuy > 0) patch.fxUSDCAD = fxBuy;
  if (usdSell > 0) patch.usdSell = usdSell;
  if (finite(legacy.settings.overheadPct)) patch.overheadPct = legacy.settings.overheadPct;
  const overUnder = legacy.settings.overUnderPct;
  if (typeof overUnder === "number" && Number.isFinite(overUnder) && overUnder >= 0)
    patch.overUnderPct = overUnder;
  const near = legacy.tables.boxpad?.nearBreakPct;
  if (finite(near)) patch.nearBreakPct = near;
  // Overs are left out: rl-erp's 3% is its code default (SO_DEFAULT_OVERS), not RL's. RL
  // orders board for quantity ÷ number up with nothing on top, so RL One's default is 0.
  notes.push(
    "overs % is not imported: rl-erp's default is its own, and RL orders no overs (RL One's default is 0)",
  );
  if (isRecord(legacy.settings.approval))
    notes.push(
      "approval is not imported: rl-erp approves by role, RL One by named approvers (name them in RL One's quoting settings)",
    );
  return { patch, notes };
};

/** JSON with sorted keys, to tell whether a stored value changed. */
export const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    isRecord(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
