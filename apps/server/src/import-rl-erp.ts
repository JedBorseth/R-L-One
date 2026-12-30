/**
 * `pnpm import:rl-erp -- --from <rl-erp clone> [--only books|rates|settings ...]
 *   [--backup <rl-erp backup.json>] [--supplier BOOK=SUPPCODE ...] [--dry-run]`
 *
 * Loads rl-erp's quoting data into the database:
 *
 * - **books**: the board price books (`legacy/data/pricebooks.json`), one `board_price_books`
 *   row per book (rl-erp id `pb_acme` → code `ACME`), each change kept in the book's
 *   history with the reason "Imported from rl-erp".
 * - **rates**: the quote templates' rate tables, read by running rl-erp's own template JS
 *   (`import-rl-erp/legacy.ts`) and mapped onto RL One's rates keys (`import-rl-erp/rates.ts`),
 *   one `quoting_rates` row each. Fields only RL One has (machine codes) are kept.
 * - **settings**: the shared quoting settings (benefits, FX, US$ selling divisor,
 *   overhead, near-break %; not overs, which RL does not order), merged key by key into `quoting_settings`.
 *
 * Without `--only` it loads all three. Rates and settings are rl-erp's built-in defaults (the
 * owner's spreadsheet numbers) unless `--backup` gives an rl-erp "Back up" export, whose
 * saved settings and work centres then win, as they do in rl-erp. Running it again changes
 * nothing that is already the same.
 *
 * The real prices and rates only ever travel from a local rl-erp clone into a database, never
 * into this repository. The database is DATABASE_URL, or this checkout's database on the
 * shared dev server; any other server than this machine's is refused unless
 * `--confirm-remote <host>` names it.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { QuotingSettingsValue, UpsertPriceBookInput } from "@rl-one/domain";
import { quoteEngines, quotingSettings } from "@rl-one/domain/quoting";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { historySession } from "./history/session.ts";
import { loadRlErpLegacy } from "./import-rl-erp/legacy.ts";
import {
  canonical,
  mergeOverStored,
  type RatesImport,
  rlErpRateTables,
  rlErpSettingsPatch,
} from "./import-rl-erp/rates.ts";
import { PriceBookRepo } from "./quoting/PriceBookRepo.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const IMPORT_REASON = "Imported from rl-erp";

class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String }) {}

// ---------------------------------------------------------------------------------------
// Mapping (pure): an rl-erp book → UpsertPriceBookInput

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const numOrUndefined = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** Keeps only the keys whose value is not null/undefined (rl-erp writes `code: null`). */
const defined = (o: Raw): Raw =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** `pb_acme` → `ACME`. */
export const rlErpBookCode = (id: string) =>
  id
    .replace(/^pb_/i, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10);

/** One rl-erp book as RL One's upsert input (not yet validated). */
export const rlErpBookInput = (raw: Raw, supplierCode: string | null): Raw => {
  const tiers = Array.isArray(raw.tiers) ? raw.tiers.filter(isRecord) : [];
  const grades = Array.isArray(raw.grades) ? raw.grades.filter(isRecord) : [];
  const adders = Array.isArray(raw.adders) ? raw.adders.filter(isRecord) : [];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);
  const effective = str(raw.effective);
  return defined({
    code: rlErpBookCode(String(raw.id ?? "")),
    name: str(raw.name) ?? String(raw.id ?? ""),
    supplierCode,
    currency: raw.currency === "USD" ? "USD" : "CAD",
    effectiveDate: effective && /^\d{4}-\d{2}-\d{2}$/.test(effective) ? effective : undefined,
    active: true,
    reason: IMPORT_REASON,
    body: defined({
      effectiveNote: str(raw.effectiveNote),
      source: str(raw.source),
      notes: str(raw.notes),
      tiers: tiers.map((t) =>
        defined({
          key: String(t.key ?? ""),
          label: String(t.label ?? t.key ?? ""),
          minMsf: numOrUndefined(t.min) ?? 0,
          note: str(t.note),
          src: str(t.src),
          ksm: str(t.ksm),
        }),
      ),
      grades: grades.map((g) => {
        const wall = g.wall === "DW" ? "DW" : "SW";
        return {
          ...defined({
            id: String(g.id ?? ""),
            key: String(g.key ?? ""),
            also: Array.isArray(g.also) ? g.also.map(String) : undefined,
            label: String(g.label ?? g.key ?? ""),
            wall,
            liner: g.liner === "white" || g.liner === "coated" ? g.liner : "kraft",
            code: str(g.code),
            combo: str(g.combo),
            top: str(g.top),
            mediums: numOrUndefined(g.mediums) ?? (wall === "DW" ? 2 : 1),
            prices: (Array.isArray(g.prices) ? g.prices : []).map((p) =>
              // $0 is a blank cell, not free board: kept as no price (price on request).
              typeof p === "number" && Number.isFinite(p) && p > 0 ? p : null,
            ),
            note: str(g.note),
            star: typeof g.star === "boolean" ? g.star : undefined,
            ect: g.ect == null ? undefined : String(g.ect),
            mullen: g.mullen == null ? undefined : String(g.mullen),
            ksm: Array.isArray(g.ksm)
              ? g.ksm.map((p) => (typeof p === "number" && Number.isFinite(p) ? p : null))
              : undefined,
            onRequest: typeof g.onRequest === "boolean" ? g.onRequest : undefined,
          }),
          // null = the list does not say which flutes
          flutes: Array.isArray(g.flutes) ? g.flutes.map(String) : null,
        };
      }),
      adders: adders.map((a) =>
        defined({
          id: String(a.id ?? ""),
          label: String(a.label ?? a.id ?? ""),
          on: String(a.on ?? "extra"),
          // per-1000-lineal-ft adders have no $/MSF; the pricer reads per1000lf for them. A
          // missing $/MSF is 0, which the pricer never picks as an option (no price).
          perMSF: numOrUndefined(a.perMSF) ?? 0,
          per: a.per === "medium" || a.per === "liner" ? a.per : "msf",
          wall: a.wall === "SW" || a.wall === "DW" ? a.wall : undefined,
          topMin: numOrUndefined(a.topMin),
          topMax: numOrUndefined(a.topMax),
          variant: str(a.variant),
          setup: numOrUndefined(a.setup),
          note: str(a.note),
          from: str(a.from),
          pos: a.pos === "any" || a.pos === "first" ? a.pos : undefined,
          to: str(a.to),
          requires: str(a.requires),
          replaces: str(a.replaces),
          unit: str(a.unit),
          per1000lf: numOrUndefined(a.per1000lf),
          code: a.code == null ? undefined : String(a.code),
          star: typeof a.star === "boolean" ? a.star : undefined,
        }),
      ),
      surcharges: list(raw.surcharges).map((s) =>
        defined({
          id: String(s.id ?? ""),
          label: String(s.label ?? ""),
          pct: numOrUndefined(s.pct) ?? 0,
          flutes: Array.isArray(s.flutes) ? s.flutes.map(String) : undefined,
          liners: Array.isArray(s.liners) ? s.liners.map(String) : undefined,
        }),
      ),
      sizeAdders: list(raw.sizeAdders).map((z) => ({
        label: String(z.label ?? ""),
        dim: z.dim === "length" ? "length" : "width",
        under: numOrUndefined(z.under) ?? 0,
        SW: numOrUndefined(z.SW) ?? 0,
        DW: numOrUndefined(z.DW) ?? 0,
      })),
      setup: list(raw.setup).map((s) =>
        defined({
          label: String(s.label ?? ""),
          amount: numOrUndefined(s.amount) ?? 0,
          wall: s.wall === "SW" || s.wall === "DW" ? s.wall : undefined,
          tiers: Array.isArray(s.tiers) ? s.tiers.map(String) : undefined,
        }),
      ),
      linerInGrades: typeof raw.linerInGrades === "boolean" ? raw.linerInGrades : undefined,
      flutesStated: typeof raw.flutesStated === "boolean" ? raw.flutesStated : undefined,
      extraScore: numOrUndefined(raw.extraScore),
      insertCharge:
        isRecord(raw.insertCharge) &&
        numOrUndefined(raw.insertCharge.min) !== undefined &&
        numOrUndefined(raw.insertCharge.pct) !== undefined
          ? { min: raw.insertCharge.min, pct: raw.insertCharge.pct }
          : undefined,
    }),
  });
};

/** `pricebooks.json` → validated upsert inputs. */
export const rlErpBooks = (
  json: unknown,
  suppliers: ReadonlyMap<string, string>,
): Effect.Effect<ReadonlyArray<UpsertPriceBookInput>, Refused> =>
  Effect.gen(function* () {
    const books = isRecord(json) && Array.isArray(json.books) ? json.books.filter(isRecord) : [];
    if (books.length === 0)
      return yield* new Refused({ message: "pricebooks.json lists no books" });
    const decode = Schema.decodeUnknownEffect(UpsertPriceBookInput);
    const out: Array<UpsertPriceBookInput> = [];
    for (const raw of books) {
      const code = rlErpBookCode(String(raw.id ?? ""));
      const input = yield* decode(rlErpBookInput(raw, suppliers.get(code) ?? null)).pipe(
        Effect.mapError(
          (e) => new Refused({ message: `book ${String(raw.id)} does not fit: ${e.message}` }),
        ),
      );
      out.push(input);
    }
    return out;
  });

// ---------------------------------------------------------------------------------------
// Rates and settings

const decodeRateRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ratesKey: Schema.String, value: Schema.Unknown })),
);
const decodeSettingsRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);
const decodeSettings = Schema.decodeUnknownEffect(QuotingSettingsValue);

type Status = "new" | "same" | "updated";

/** Writes each table over the stored one (keeping RL One-only fields); unchanged rows stay. */
const writeRates = (tables: ReadonlyArray<RatesImport>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT rates_key AS "ratesKey", value FROM quoting_rates
    `.pipe(Effect.flatMap(decodeRateRows), Effect.orDie);
    const stored = new Map(rows.map((r) => [r.ratesKey, r.value]));
    const out: Array<{ table: RatesImport; status: Status }> = [];
    for (const table of tables) {
      const before = stored.get(table.ratesKey);
      const next = mergeOverStored(before, table.value);
      const status: Status =
        before === undefined ? "new" : canonical(before) === canonical(next) ? "same" : "updated";
      if (status !== "same")
        yield* sql`
          INSERT INTO quoting_rates (rates_key, value, updated_at, updated_by)
          VALUES (${table.ratesKey}, ${JSON.stringify(next)}::jsonb, now(), NULL)
          ON CONFLICT (rates_key) DO UPDATE
          SET value = excluded.value, updated_at = now(), updated_by = NULL
        `.pipe(Effect.orDie);
      out.push({ table, status });
    }
    return out;
  });

/** Merges the patch into the stored settings (objects key by key), checked like the repo does. */
const writeSettings = (patch: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
      Effect.flatMap(decodeSettingsRows),
      Effect.orDie,
    );
    const stored = isRecord(row?.value) ? row.value : {};
    const next: Raw = { ...stored };
    for (const [k, v] of Object.entries(patch))
      next[k] = isRecord(v) && isRecord(stored[k]) ? { ...stored[k], ...v } : v;
    yield* decodeSettings(quotingSettings(next)).pipe(
      Effect.mapError(
        (e) => new Refused({ message: `rl-erp's settings do not fit: ${e.message}` }),
      ),
    );
    const status: Status = canonical(stored) === canonical(next) ? "same" : "updated";
    if (status === "updated")
      yield* sql`
        INSERT INTO quoting_settings (id, value, updated_at, updated_by)
        VALUES (1, ${JSON.stringify(next)}::jsonb, now(), NULL)
        ON CONFLICT (id) DO UPDATE
        SET value = excluded.value, updated_at = now(), updated_by = NULL
      `.pipe(Effect.orDie);
    return { status, keys: Object.keys(patch) };
  });

/** `machines.gluing.workcenterId` ×12 → `machines.*.workcenterId (12)`. */
const pathSummary = (paths: ReadonlyArray<string>) => {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const parts = p.split(".");
    const key = parts.length >= 3 ? [parts[0], "*", ...parts.slice(2)].join(".") : p;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([k, n]) => (n > 1 ? `${k} (${n})` : k)).join(", ");
};

/** "12 machines, 6 flutes, ..." without any of the numbers. */
const shapeSummary = (value: Raw) =>
  Object.entries(value)
    .map(([k, v]) =>
      Array.isArray(v) ? `${k}[${v.length}]` : isRecord(v) ? `${k}{${Object.keys(v).length}}` : k,
    )
    .join(" ");

// ---------------------------------------------------------------------------------------
// Command

const databaseUrl = Effect.gen(function* () {
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  return Option.isSome(configured) ? Redacted.value(configured.value) : devDatabaseUrl(repoRoot);
});

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/** Rolls the transaction back after a dry run. */
class DryRun extends Schema.TaggedError<DryRun>()("DryRun", {}) {}

const PARTS = ["books", "rates", "settings"] as const;

const importRlErp = Command.make(
  "import-rl-erp",
  {
    from: Flag.Directory("from", { mustExist: true }).pipe(
      Flag.withDescription("A local clone of rl-erp"),
    ),
    only: Flag.Literals("only", PARTS).pipe(
      Flag.withDescription("Import only this part (repeatable): books, rates or settings"),
      Flag.atLeast(0),
    ),
    backup: Flag.File("backup", { mustExist: true }).pipe(
      Flag.withDescription(
        "An rl-erp backup (Settings → Back up) whose saved rates, settings and work centres win",
      ),
      Flag.optional,
    ),
    supplier: Flag.String("supplier").pipe(
      Flag.withDescription("Link a book to an RL One supplier: BOOKCODE=SUPPLIERCODE (repeatable)"),
      Flag.atLeast(0),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Check and load everything, report, then roll it back"),
      Flag.withDefault(false),
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
  },
  Effect.fn("importRlErp")(function* ({ from, only, backup, supplier, dryRun, confirmRemote }) {
    const parts = new Set(only.length > 0 ? only : PARTS);
    const url = yield* databaseUrl;
    const host = hostOf(url);
    if (!LOCAL_HOSTS.has(host) && Option.getOrUndefined(confirmRemote) !== host)
      return yield* new Refused({
        message:
          `DATABASE_URL points at ${host || "an unreadable URL"}, not this machine. ` +
          `To load into it, pass --confirm-remote ${host || "<host>"}.`,
      });
    const suppliers = new Map<string, string>();
    for (const pair of supplier) {
      const m = pair.match(/^([A-Za-z0-9]+)=([A-Za-z0-9]+)$/);
      if (!m)
        return yield* new Refused({
          message: `--supplier ${pair}: expected BOOKCODE=SUPPLIERCODE`,
        });
      suppliers.set(m[1]!.toUpperCase(), m[2]!.toUpperCase());
    }
    const cwd = (yield* Config.option(Config.String("INIT_CWD"))).pipe(
      Option.getOrElse(() => process.cwd()),
    );
    const cloneDir = NodePath.resolve(cwd, from);
    const readJson = (file: string) =>
      Effect.try({
        try: () => JSON.parse(NodeFs.readFileSync(file, "utf8")) as unknown,
        catch: (e) => new Refused({ message: `cannot read ${file}: ${String(e)}` }),
      });

    // Books
    const file = NodePath.join(cloneDir, "legacy", "data", "pricebooks.json");
    const inputs = parts.has("books") ? yield* rlErpBooks(yield* readJson(file), suppliers) : [];
    for (const code of suppliers.keys())
      if (parts.has("books") && !inputs.some((b) => b.code === code))
        return yield* new Refused({ message: `--supplier names ${code}, which is not a book` });

    // Rates and settings, from rl-erp's own template code
    const wantsLegacy = parts.has("rates") || parts.has("settings");
    const backupFile = Option.map(backup, (b) => NodePath.resolve(cwd, b));
    const backupJson = Option.isSome(backupFile) ? yield* readJson(backupFile.value) : undefined;
    const legacy = wantsLegacy
      ? yield* Effect.try({
          try: () => loadRlErpLegacy(cloneDir, backupJson),
          catch: (e) =>
            new Refused({ message: `cannot run rl-erp's quote templates: ${String(e)}` }),
        })
      : null;
    const tables = legacy && parts.has("rates") ? rlErpRateTables(legacy, quoteEngines()) : [];
    const settings = legacy && parts.has("settings") ? rlErpSettingsPatch(legacy) : null;

    const load = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* PriceBookRepo;
      const rows: Array<{ code: string; name: string; status: string; counts: string }> = [];
      let rates: ReadonlyArray<{ table: RatesImport; status: Status }> = [];
      const written: { settings: { status: Status; keys: ReadonlyArray<string> } | null } = {
        settings: null,
      };
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            for (const input of inputs) {
              const before = yield* repo.get(input.code).pipe(
                Effect.map((b) => b.updatedAt.getTime()),
                Effect.catchTag("NotFound", () => Effect.succeed(null)),
              );
              const saved = yield* repo.upsert(input, null);
              const b = saved.body;
              rows.push({
                code: saved.code,
                name: saved.name,
                status:
                  before === null
                    ? "new"
                    : before === saved.updatedAt.getTime()
                      ? "same"
                      : "updated",
                counts: `${b.tiers.length} tiers, ${b.grades.length} grades, ${b.adders.length} adders, ${b.surcharges.length} surcharges, ${b.sizeAdders.length} size adders, ${b.setup.length} set-up charges`,
              });
            }
            rates = yield* writeRates(tables);
            if (settings) written.settings = yield* writeSettings(settings.patch);
            if (dryRun) return yield* new DryRun();
          }),
        )
        .pipe(
          Effect.catchTag("DryRun", () => Effect.void),
          Effect.catchTag("SqlError", Effect.die),
        );
      return { rows, rates, settings: written.settings };
    });

    const result = yield* load.pipe(
      Effect.provide(
        PriceBookRepo.layer.pipe(
          Layer.provideMerge(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession("rl-erp-import"),
            }),
          ),
        ),
      ),
      Effect.mapError(
        (e) =>
          new Refused({
            message:
              e._tag === "UnknownReference"
                ? `supplier ${e.value} is not in RL One`
                : e._tag === "ValidationFailed" || e._tag === "Refused"
                  ? e.message
                  : String(e),
          }),
      ),
    );
    yield* Console.log(
      dryRun ? `DRY RUN against ${host}: rolled back.` : `Imported into ${host} from ${cloneDir}.`,
    );
    if (parts.has("books")) {
      yield* Console.log(`Price books (${file}):`);
      for (const r of result.rows)
        yield* Console.log(`  ${r.code.padEnd(10)} ${r.status.padEnd(8)} ${r.name}: ${r.counts}`);
    }
    if (legacy) {
      const hidden = legacy.templates.filter((t) => t.hidden).map((t) => t.id);
      yield* Console.log(
        `rl-erp templates read: ${legacy.templates.length} (older-quote sheets not imported: ${hidden.join(", ")})` +
          (Option.isSome(backupFile)
            ? `; backup ${backupFile.value}`
            : "; no backup: rl-erp's defaults"),
      );
      for (const e of legacy.errors) yield* Console.log(`  rl-erp logged: ${e}`);
    }
    if (parts.has("rates")) {
      yield* Console.log("Rate tables (quoting_rates):");
      for (const { table: t, status } of result.rates) {
        yield* Console.log(
          `  ${t.ratesKey.padEnd(10)} ${status.padEnd(8)} from ${t.source}: ${shapeSummary(t.value)}`,
        );
        if (t.dropped.length > 0)
          yield* Console.log(`    not in RL One (dropped): ${pathSummary(t.dropped)}`);
        if (t.notInRlErp.length > 0)
          yield* Console.log(`    not in rl-erp (kept as is): ${pathSummary(t.notInRlErp)}`);
        if (t.nullKeepsDefault.length > 0)
          yield* Console.log(
            `    blank in rl-erp, RL One keeps its value: ${pathSummary(t.nullKeepsDefault)}`,
          );
        for (const n of t.notes) yield* Console.log(`    note: ${n}`);
      }
    }
    if (settings && result.settings) {
      yield* Console.log(
        `Settings (quoting_settings): ${result.settings.status}: ${result.settings.keys.join(", ")}`,
      );
      for (const n of settings.notes) yield* Console.log(`    note: ${n}`);
    }
  }),
).pipe(
  Command.withDescription("Load rl-erp's price books, quoting rates and settings into RL One"),
);

if (import.meta.main) {
  // `pnpm import:rl-erp -- --from …` hands the script a literal "--" first.
  if (process.argv[2] === "--") process.argv.splice(2, 1);
  importRlErp.pipe(
    Command.run({ version: "1.0.0" }),
    Effect.catchTag("Refused", (e) =>
      Console.error(`import-rl-erp: ${e.message}`).pipe(
        Effect.andThen(
          Effect.sync(() => {
            process.exitCode = 1;
          }),
        ),
      ),
    ),
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
