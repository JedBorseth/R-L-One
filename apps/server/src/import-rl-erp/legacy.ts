/**
 * Reads rl-erp's quoting rate tables by running its own browser JS (`legacy/js/quotetpl.js`
 * and the quote templates) in a Node `vm` with a stub `window`, `ERP.ui` and `ERP.store`.
 * What comes back is what rl-erp's quote templates price with: each template's rate table
 * (`ERP.qt.rates(id)`: the settings' saved table merged over the template's defaults), the
 * shared benefits and exchange rates, and the app settings custom quotes read.
 *
 * Without a backup the settings are rl-erp's own defaults, so the tables are the templates'
 * built-in ones (the owner's spreadsheet numbers). With `backup` (an rl-erp "Back up" JSON
 * export, `ERP.store.exportAll()`) its settings and work centres are used, as rl-erp would.
 *
 * The numbers only ever travel from the local clone into the database: nothing here holds any.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import * as NodeVm from "node:vm";

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** Script load order, as rl-erp's page loads them (templates/diecut.js provides `ERP._dck`). */
const SCRIPTS = [
  "quotetpl.js",
  "templates/diecut.js",
  "templates/boxpad.js",
  "templates/partition.js",
  "templates/sheeter.js",
  "templates/laminate.js",
] as const;

export interface RlErpLegacy {
  /** Each template's rate table as its calc reads it; null when the template is missing. */
  readonly tables: {
    readonly boxpad: Raw | null;
    readonly partition: Raw | null;
    readonly sheeter: Raw | null;
    readonly lamination: Raw | null;
    readonly kitting: Raw | null;
  };
  /**
   * A new box quote's starting inputs (boxpad.js `DEFAULTS`, through the template's
   * `defaults()`): where rl-erp keeps the gross profit (`gp`) every box style starts from. It
   * is code, not a setting, so a backup does not change it. Null when the template is missing.
   */
  readonly boxQuoteDefaults: Raw | null;
  /** The app settings (rl-erp's defaults, with the backup's settings over them). */
  readonly settings: Raw;
  /**
   * `ERP.qt.benefits()` (fractions), `fxBuy()` and `usdSell()`. rl-erp's default overs % is not
   * read: RL orders no overs, so the importer leaves RL One's (0) alone.
   */
  readonly shared: {
    readonly benefits: Raw;
    readonly fxBuy: number;
    readonly usdSell: number;
  };
  /** Work centres (custom quotes' costing centres): the backup's, else none. */
  readonly workcenters: ReadonlyArray<Raw>;
  /** Every registered quote template (hidden ones are rl-erp's older-quote sheets). */
  readonly templates: ReadonlyArray<{ readonly id: string; readonly hidden: boolean }>;
  /** Anything rl-erp's code logged as an error while loading. */
  readonly errors: ReadonlyArray<string>;
}

/** rl-erp's `DEFAULT_SETTINGS` literal from `legacy/js/store.js` (store.js itself boots a database). */
const defaultSettings = (jsDir: string): Raw => {
  const text = NodeFs.readFileSync(NodePath.join(jsDir, "store.js"), "utf8");
  const m = text.match(/const DEFAULT_SETTINGS\s*=\s*(\{[\s\S]*?\});/);
  if (!m) throw new Error("store.js has no DEFAULT_SETTINGS");
  const value = NodeVm.runInNewContext(`(${m[1]})`, {}, { timeout: 1000 });
  if (!isRecord(value)) throw new Error("store.js DEFAULT_SETTINGS is not an object");
  return clone(value);
};

/**
 * Runs rl-erp's quote templates and reads their rate tables. Throws when the clone does not
 * look like rl-erp (missing files, a script that fails to load).
 */
export const loadRlErpLegacy = (cloneDir: string, backup: unknown): RlErpLegacy => {
  const jsDir = NodePath.join(cloneDir, "legacy", "js");
  for (const f of [...SCRIPTS, "store.js"]) {
    if (!NodeFs.existsSync(NodePath.join(jsDir, f)))
      throw new Error(`${NodePath.join(jsDir, f)} is missing: is --from an rl-erp clone?`);
  }
  const backupSettings = isRecord(backup) && isRecord(backup.settings) ? backup.settings : {};
  // rl-erp's store: settings = DEFAULT_SETTINGS with the saved settings over them (_loadPlain).
  const settings: Raw = { ...defaultSettings(jsDir), ...clone(backupSettings) };
  const collections: Raw = isRecord(backup) ? backup : {};
  const list = (col: string): Array<Raw> =>
    Array.isArray(collections[col]) ? (collections[col] as Array<unknown>).filter(isRecord) : [];

  const errors: Array<string> = [];
  const text = (v: unknown) => (v == null ? "" : String(v));
  const sandbox: Raw = {
    console: {
      log() {},
      info() {},
      warn() {},
      error: (...args: Array<unknown>) => errors.push(args.map(text).join(" ")),
    },
  };
  sandbox.window = sandbox;
  sandbox.ERP = {
    ui: {
      esc: text,
      money: text,
      money4: text,
      num: text,
      select: () => "",
      toast() {},
      pageHead: () => "",
    },
    store: {
      settings: () => clone(settings),
      all: (col: string) => clone(list(col)),
      get: (col: string, id: string) => clone(list(col).find((r) => r.id === id) ?? null),
      saveSettings: () => Promise.reject(new Error("read only")),
    },
    register() {},
    lookup: () => "",
  };
  const context = NodeVm.createContext(sandbox);
  for (const f of SCRIPTS) {
    NodeVm.runInContext(NodeFs.readFileSync(NodePath.join(jsDir, f), "utf8"), context, {
      filename: `rl-erp/legacy/js/${f}`,
      timeout: 5000,
    });
  }

  // biome-ignore lint/suspicious/noExplicitAny: rl-erp's untyped browser objects.
  const ERP = sandbox.ERP as any;
  const qt = ERP.qt;
  const K = ERP._dck;
  if (!qt || typeof qt.get !== "function" || !K)
    throw new Error("rl-erp's quote templates did not load (ERP.qt / ERP._dck missing)");
  const s = clone(settings);
  const table = (id: string, read: () => unknown): Raw | null => {
    try {
      const value = read();
      return isRecord(value) ? clone(value) : null;
    } catch (e) {
      errors.push(`${id} rates: ${String(e)}`);
      return null;
    }
  };
  const withDefaults = (id: string) => {
    const t = qt.get(id);
    return t?.rateDefaults ? K.rates(s, id, t.rateDefaults) : null;
  };
  const tables = {
    boxpad: table("boxpad", () => qt.get("boxpad")?.rates(s)),
    partition: table("partition", () =>
      typeof K.partitionRates === "function" ? K.partitionRates(s) : null,
    ),
    sheeter: table("sheeter", () => {
      // sheeter.js rates(): K.rates, with the default chips when the saved list is not a list.
      const R = withDefaults("sheeter");
      if (R && !Array.isArray(R.chips)) R.chips = clone(qt.get("sheeter").rateDefaults.chips);
      return R;
    }),
    lamination: table("lamination", () => withDefaults("lamination")),
    kitting: table("kitting", () => withDefaults("kitting")),
  };
  const boxQuoteDefaults = table("boxpad defaults", () => qt.get("boxpad")?.defaults?.());
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const shared = {
    benefits: isRecord(qt.benefits(s)) ? clone(qt.benefits(s) as Raw) : {},
    fxBuy: num(qt.fxBuy(s), 0),
    usdSell: num(qt.usdSell(s), 0),
  };
  const templates = (qt.all() as Array<Raw>).map((t) => ({
    id: String(t.id),
    hidden: t.hidden === true,
  }));
  return {
    tables,
    boxQuoteDefaults,
    settings,
    shared,
    workcenters: list("workcenters"),
    templates,
    errors,
  };
};
