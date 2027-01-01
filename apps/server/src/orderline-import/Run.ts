/**
 * What every import step shares: the database, the snapshot, what has been imported so far
 * (ids by OrderlineBOX key), and the tallies and warnings the reconciliation prints.
 */
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type { ItemNumbers } from "../shared/ItemNumbers.ts";
import { ORDER_IMPORT_USER_ID } from "./importUser.ts";
import { accountCode, int, type OldItemNumbers, oldItemNumbers, text } from "./mapping.ts";
import type { Snapshot } from "./Snapshot.ts";

/** The `auth_user` the import writes `created_by` as. It has no sign-in. */
export const IMPORT_USER = {
  id: ORDER_IMPORT_USER_ID,
  name: "Old system import",
  email: "old-system-import@rlpackaging.ca",
} as const;

export const IdRow = Schema.Struct({ id: Schema.Int, inserted: Schema.Boolean });
/**
 * Row decoders for statements inside `record`: a row that doesn't match is a bug (a
 * defect), while the statement's own `SqlError` stays in the error channel so `record`
 * can roll the record back and report it.
 */
export const dieOnMismatch =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (rows: unknown) =>
    Schema.decodeUnknownEffect(schema)(rows).pipe(Effect.orDie);
export const decodeIdRows = dieOnMismatch(Schema.Array(IdRow));
export const decodeInserted = dieOnMismatch(
  Schema.Array(Schema.Struct({ inserted: Schema.Boolean })),
);
export const decodeIds = dieOnMismatch(Schema.Array(Schema.Struct({ id: Schema.Int })));
const KeyRow = Schema.Struct({
  entity: Schema.String,
  source_key: Schema.String,
  target_id: Schema.Int,
});
const decodeKeys = Schema.decodeUnknownEffect(Schema.Array(KeyRow));

export type AccountKind = "customer" | "supplier";
export const decodeFormerCodes = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["customer", "supplier"]),
      former_code: Schema.String,
      code: Schema.String,
    }),
  ),
);

export type Outcome = "inserted" | "updated" | "skipped";

export interface Tally {
  inserted: number;
  updated: number;
  skipped: number;
}

/** Whose a row with a natural key is: new, from an earlier import, or made in RL One. */
export type Ownership = "new" | "ours" | "foreign";

export interface Run {
  readonly sql: SqlClient.SqlClient;
  readonly snapshot: Snapshot;
  /** Hands out item numbers to specs with no clear old one. */
  readonly itemNumbers: ItemNumbers["Service"];
  /** The item numbers staff wrote in the snapshot's specs. */
  readonly oldItems: OldItemNumbers;
  readonly tallies: Map<string, Tally>;
  readonly warnings: Map<string, Array<string>>;
  /** `entity|source key` -> id, from `orderline_import_keys` and this run. */
  readonly keys: Map<string, number>;
  /** OrderlineBOX's code -> RL One's, for accounts renamed in RL One since they were imported. */
  readonly formerCodes: Record<AccountKind, Map<string, string>>;
  /** Duplicate customers merged into another in RL One: their records go to that account. */
  readonly mergedCustomers: Set<string>;
  /** Caches of ids by natural key, filled as steps go. */
  readonly ids: {
    readonly flutes: Set<string>;
    readonly machines: Set<string>;
    readonly styles: Map<string, number>;
    readonly materials: Map<string, number>;
    readonly supplierMaterials: Map<string, number>;
    readonly customers: Set<string>;
    readonly suppliers: Set<string>;
    readonly deliveryAddresses: Map<string, number>;
    readonly specs: Map<number, number>;
    /** Item number by OrderlineBOX spec number. */
    readonly itemNos: Map<number, string>;
    readonly specVersions: Map<string, number>;
    /** By OrderlineBOX's part number: "200247.001" for a spec's, not its item number. */
    readonly parts: Map<string, number>;
    readonly boardParts: Map<string, number>;
    readonly salesOrders: Set<number>;
    readonly salesLines: Map<string, { id: number; partId: number; quantity: number }>;
    readonly worksOrders: Set<number>;
    readonly despatches: Set<number>;
    readonly despatchLines: Map<string, number>;
    readonly referenceCodes: Set<string>;
  };
}

/**
 * Undo steps for the caches, so a record the database refuses (rolled back to its
 * savepoint) also leaves no ids behind in memory for later records to point at.
 */
class Journal {
  readonly undo: Array<() => void> = [];
}

class JournaledMap<K, V> extends Map<K, V> {
  readonly #journal: Journal;
  constructor(journal: Journal) {
    super();
    this.#journal = journal;
  }
  override set(key: K, value: V) {
    // `#journal` is unset while `super()` runs; nothing is recorded then.
    if (this.#journal) {
      const had = super.has(key);
      const old = super.get(key);
      this.#journal.undo.push(() => (had ? super.set(key, old as V) : super.delete(key)));
    }
    return super.set(key, value);
  }
  override delete(key: K) {
    if (this.#journal && super.has(key)) {
      const old = super.get(key) as V;
      this.#journal.undo.push(() => super.set(key, old));
    }
    return super.delete(key);
  }
}

class JournaledSet<T> extends Set<T> {
  readonly #journal: Journal;
  constructor(journal: Journal) {
    super();
    this.#journal = journal;
  }
  override add(value: T) {
    if (this.#journal && !super.has(value)) this.#journal.undo.push(() => super.delete(value));
    return super.add(value);
  }
}

const journals = new WeakMap<Run, Journal>();

export const newRun = (
  sql: SqlClient.SqlClient,
  snapshot: Snapshot,
  itemNumbers: ItemNumbers["Service"],
): Run => {
  const journal = new Journal();
  const map = <K, V>() => new JournaledMap<K, V>(journal);
  const set = <T>() => new JournaledSet<T>(journal);
  const run: Run = {
    sql,
    snapshot,
    itemNumbers,
    oldItems: oldItemNumbers(
      snapshot.specs.flatMap(({ data: { spec } }) => {
        const specNo = int(spec.spec_ref);
        const customer = accountCode(spec.customer);
        return specNo === null || customer === null
          ? []
          : [
              {
                specNo,
                customer,
                customerRef: text(spec.customer_ref),
                altRef: text(spec.alt_spec_ref),
              },
            ];
      }),
    ),
    tallies: new Map(),
    warnings: new Map(),
    keys: map(),
    formerCodes: { customer: new Map(), supplier: new Map() },
    mergedCustomers: new Set(),
    ids: {
      flutes: set(),
      machines: set(),
      styles: map(),
      materials: map(),
      supplierMaterials: map(),
      customers: set(),
      suppliers: set(),
      deliveryAddresses: map(),
      specs: map(),
      itemNos: map(),
      specVersions: map(),
      parts: map(),
      boardParts: map(),
      salesOrders: set(),
      salesLines: map(),
      worksOrders: set(),
      despatches: set(),
      despatchLines: map(),
      referenceCodes: set(),
    },
  };
  journals.set(run, journal);
  return run;
};

export const count = (run: Run, entity: string, outcome: Outcome, n = 1) => {
  const tally = run.tallies.get(entity) ?? { inserted: 0, updated: 0, skipped: 0 };
  tally[outcome] += n;
  run.tallies.set(entity, tally);
};

/** Warnings about item numbers. Staff need to see every one, so they are listed in full. */
export const ITEM_NUMBER_WARNINGS = {
  unclear: "Specs with no clear old item number (given a new one)",
  shared: "Specs sharing one old item number (told apart by a suffix)",
  taken: "Specs whose old item number is already used in RL One (given a new one)",
} as const;

/** Staff must fix each of these before the spec runs, so they are listed in full too. */
export const SPEC_SIZE_WARNING = "Specs whose scores do not add up to the blank (check them)";

export const warn = (run: Run, category: string, detail: string) => {
  const list = run.warnings.get(category) ?? [];
  list.push(detail);
  run.warnings.set(category, list);
};

/** Load the keys earlier imports recorded. */
export const loadKeys = (run: Run) =>
  Effect.gen(function* () {
    const rows = yield* run.sql`
      SELECT entity, source_key, target_id FROM orderline_import_keys
    `.pipe(Effect.flatMap(decodeKeys), Effect.orDie);
    for (const r of rows) run.keys.set(`${r.entity}|${r.source_key}`, r.target_id);
    const former = yield* run.sql`
      SELECT kind, former_code, code FROM account_former_codes
    `.pipe(Effect.flatMap(decodeFormerCodes), Effect.orDie);
    for (const r of former) run.formerCodes[r.kind].set(r.former_code, r.code);
    const merged = yield* run.sql<{ code: string }>`
      SELECT code FROM customers WHERE merged_into_code IS NOT NULL
    `.pipe(Effect.orDie);
    for (const r of merged) run.mergedCustomers.add(r.code);
  });

/**
 * The code RL One holds an OrderlineBOX account under: its own, or the one staff changed it to
 * in RL One (Change code, or a prospect converted under a new code). OrderlineBOX still sends
 * the old code, and the account's records are imported onto the renamed account.
 */
export const currentCode = (run: Run, kind: AccountKind, code: string) =>
  run.formerCodes[kind].get(code) ?? code;

export const RENAMED_WARNING = "Accounts renamed in RL One (imported under their new code)";

export const MERGED_WARNING =
  "Duplicate accounts merged in RL One (left as they are; their records go to the account kept)";

/**
 * Note that OrderlineBOX knows an account made in RL One by this code. The import leaves such
 * an account as it is but puts OrderlineBOX's records on it, so a later change of its code has
 * to be remembered too (the rename trigger reads this key). It never makes the account the
 * import's: `ownership` reads only the `customer` / `supplier` key.
 */
export const noteKnown = (run: Run, kind: AccountKind, source: string) =>
  keyOf(run, kind, source) === undefined ? remember(run, `${kind}_known`, source, 0) : Effect.void;

export const keyOf = (run: Run, entity: string, sourceKey: string) =>
  run.keys.get(`${entity}|${sourceKey}`);

/** Record that `entity` `sourceKey` was imported as `id`. */
export const remember = (run: Run, entity: string, sourceKey: string, id: number) =>
  Effect.gen(function* () {
    if (run.keys.get(`${entity}|${sourceKey}`) === id) return;
    yield* run.sql`
      INSERT INTO orderline_import_keys (entity, source_key, target_id)
      VALUES (${entity}, ${sourceKey}, ${id})
      ON CONFLICT (entity, source_key) DO UPDATE
        SET target_id = EXCLUDED.target_id, imported_at = now()
    `;
    run.keys.set(`${entity}|${sourceKey}`, id);
  });

/**
 * Whether a row with this natural key may be written: a row created in RL One (not by an
 * earlier import) is never overwritten.
 */
export const ownership = (
  run: Run,
  entity: string,
  sourceKey: string,
  exists: boolean,
): Ownership => {
  if (keyOf(run, entity, sourceKey) !== undefined) return "ours";
  return exists ? "foreign" : "new";
};

/**
 * Import one record in a savepoint: if a statement fails (a constraint, a bad value), that
 * record is rolled back, reported, and the import goes on with the next.
 */
export const record = <A, R>(
  run: Run,
  entity: string,
  key: string,
  effect: Effect.Effect<A, SqlError, R>,
): Effect.Effect<A | undefined, never, R> =>
  Effect.suspend(() => {
    const journal = journals.get(run);
    const mark = journal?.undo.length ?? 0;
    const tallies = new Map([...run.tallies].map(([k, t]) => [k, { ...t }]));
    const warnings = new Map([...run.warnings].map(([k, list]) => [k, list.length]));
    return run.sql.withTransaction(effect).pipe(
      // Kept: nothing to undo any more (records are not nested).
      Effect.tap(() =>
        Effect.sync(() => {
          if (journal) journal.undo.length = mark;
        }),
      ),
      Effect.catchTag("SqlError", (error) =>
        Effect.sync(() => {
          // The savepoint is rolled back: forget what this record cached and counted.
          while (journal && journal.undo.length > mark) journal.undo.pop()!();
          run.tallies.clear();
          for (const [k, t] of tallies) run.tallies.set(k, t);
          for (const k of [...run.warnings.keys()]) {
            const n = warnings.get(k);
            if (n === undefined) run.warnings.delete(k);
            else run.warnings.get(k)!.length = n;
          }
          count(run, entity, "skipped");
          warn(run, "Records the database refused", `${entity} ${key}: ${sqlMessage(error)}`);
          return undefined;
        }),
      ),
    );
  });

/** Postgres's own words for a refused statement: the innermost cause's message. */
const sqlMessage = (error: SqlError): string => {
  let current: unknown = error;
  let message = error.message;
  for (let depth = 0; depth < 6 && Predicate.isObject(current); depth++) {
    if ("message" in current && Predicate.isString(current.message) && current.message)
      message = current.message;
    if ("detail" in current && Predicate.isString(current.detail) && current.detail)
      message = `${message} (${current.detail})`;
    current =
      "reason" in current && current.reason
        ? current.reason
        : (current as { cause?: unknown }).cause;
  }
  return text(message).slice(0, 300);
};

/** The newest `fetched_at` of a record, as a timestamp for "completed" style columns. */
export const fetchedAt = (iso: string) => (iso === "" ? new Date().toISOString() : iso);
