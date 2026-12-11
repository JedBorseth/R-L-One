/**
 * Loads an OrderlineBOX snapshot (see `tools/orderline-export`) into RL One's database.
 *
 * Everything runs in one transaction: a load lands whole or not at all, and a dry run is
 * the same load rolled back, so it also catches what the database would refuse. Inside it,
 * each record has its own savepoint: a record the database refuses is reported and skipped
 * rather than stopping the load. Running it again with the same or a newer snapshot
 * updates what an earlier run imported and never touches rows created in RL One.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { Path } from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { importCustomers, loadDeliveryAddresses } from "./accounts.ts";
import {
  importCrmTasks,
  importDespatches,
  importInvoices,
  importJobs,
  importPurchaseOrders,
  importSalesOrders,
  importStock,
  loadDocumentIds,
} from "./documents.ts";
import {
  importCalendars,
  importFlutes,
  importMachines,
  importMaterials,
  importReferenceCodes,
  importStyles,
  importSuppliers,
  loadMasterIds,
  loadReferenceCodes,
  REFERENCE_NOT_IMPORTED,
} from "./master.ts";
import { IMPORT_USER, loadKeys, newRun, type Run } from "./Run.ts";
import { readSnapshot, type SnapshotError } from "./Snapshot.ts";
import {
  advanceSequences,
  reconciliationTotals,
  type SequenceRow,
  type Total,
} from "./sequences.ts";
import { importBoardParts, importSpecs, loadSpecIds } from "./specs.ts";

export interface ImportOptions {
  /** The snapshot directory. */
  readonly input: string;
  /** Load everything, then roll it back. */
  readonly dryRun: boolean;
  /** Load a snapshot whose extraction did not finish. */
  readonly allowIncomplete: boolean;
}

export interface ImportReport {
  readonly dryRun: boolean;
  readonly snapshot: {
    readonly dir: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly complete: boolean;
    readonly missingStages: ReadonlyArray<string>;
    readonly incompleteRecords: ReadonlyArray<string>;
    /** Record files skipped because they could not be decoded. */
    readonly invalidRecords: ReadonlyArray<string>;
  };
  readonly tallies: ReadonlyArray<{
    readonly entity: string;
    readonly inserted: number;
    readonly updated: number;
    readonly skipped: number;
  }>;
  readonly warnings: ReadonlyArray<{
    readonly category: string;
    readonly count: number;
    readonly examples: ReadonlyArray<string>;
  }>;
  readonly sequences: {
    readonly before: ReadonlyArray<SequenceRow>;
    readonly after: ReadonlyArray<SequenceRow>;
  };
  readonly totals: ReadonlyArray<Total>;
  readonly notImported: ReadonlyArray<string>;
}

/** The snapshot can't be loaded as asked (for example, its extraction did not finish). */
export class OrderlineImportError extends Schema.TaggedError<OrderlineImportError>()(
  "OrderlineImportError",
  { message: Schema.String },
) {}

/** What OrderlineBOX holds that this import leaves behind, and why. */
export const NOT_IMPORTED: ReadonlyArray<string> = [
  `Code tables with no RL One table yet: ${REFERENCE_NOT_IMPORTED.join(", ")}`,
  "Formes, stereos and samples (listed in the snapshot for reference)",
  "Customer-specific prices and sales order charges",
  "Production bookings (job operations keep their booked totals)",
  "Despatch pallets and trips",
  "Credit notes (OrderlineBOX does not say which invoice a credit note credits)",
  "Stock movement history (each pallet starts with an opening balance)",
  "CRM task assignees (kept as a note; assign them to RL One users)",
];

/** Rolls a dry run back with its report. */
class DryRun extends Schema.TaggedError<DryRun>()("DryRun", {}) {}

const steps: ReadonlyArray<(run: Run) => Effect.Effect<unknown, SqlError>> = [
  importReferenceCodes,
  importFlutes,
  importMachines,
  importCalendars,
  importStyles,
  importSuppliers,
  importMaterials,
  importCustomers,
  importBoardParts,
  importSpecs,
  importSalesOrders,
  importJobs,
  importPurchaseOrders,
  importStock,
  importDespatches,
  importInvoices,
  importCrmTasks,
];

export class OrderlineImport extends Context.Service<
  OrderlineImport,
  {
    readonly run: (
      options: ImportOptions,
    ) => Effect.Effect<ImportReport, SnapshotError | OrderlineImportError, FileSystem | Path>;
  }
>()("rl-one/orderline-import/OrderlineImport") {
  static readonly layer = Layer.effect(
    OrderlineImport,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const run = Effect.fn("OrderlineImport.run")(function* (options: ImportOptions) {
        const snapshot = yield* readSnapshot(options.input);
        if (snapshot.manifest.complete !== true && !options.allowIncomplete) {
          return yield* new OrderlineImportError({
            message:
              "The snapshot's extraction has not finished (manifest.json says complete: false). " +
              "Run the extractor again to finish it, or pass --allow-incomplete to load it anyway.",
          });
        }
        const state = newRun(sql, snapshot);

        const load = Effect.gen(function* () {
          yield* sql`
            INSERT INTO auth_user (id, name, email, email_verified)
            VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
            ON CONFLICT (id) DO NOTHING
          `;
          yield* loadKeys(state);
          yield* loadReferenceCodes(state);
          yield* loadMasterIds(state);
          yield* loadDeliveryAddresses(state);
          yield* loadSpecIds(state);
          yield* loadDocumentIds(state);
          for (const step of steps) yield* step(state);
          const sequences = yield* advanceSequences(state);
          const totals = yield* reconciliationTotals(state);
          return { sequences, totals };
        });

        let result: LoadResult | undefined;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              result = yield* load;
              if (options.dryRun) return yield* new DryRun();
            }),
          )
          .pipe(
            Effect.catchTag("DryRun", () => Effect.void),
            Effect.orDie,
          );
        return report(options, state, result!);
      });

      return OrderlineImport.of({ run });
    }),
  );
}

interface LoadResult {
  readonly sequences: {
    readonly before: ReadonlyArray<SequenceRow>;
    readonly after: ReadonlyArray<SequenceRow>;
  };
  readonly totals: ReadonlyArray<Total>;
}

const report = (options: ImportOptions, run: Run, result: LoadResult): ImportReport => ({
  dryRun: options.dryRun,
  snapshot: {
    dir: run.snapshot.dir,
    createdAt: run.snapshot.manifest.created_at ?? "",
    updatedAt: run.snapshot.manifest.updated_at ?? "",
    complete: run.snapshot.manifest.complete === true,
    missingStages: run.snapshot.missingStages,
    incompleteRecords: run.snapshot.incomplete,
    invalidRecords: run.snapshot.invalid,
  },
  tallies: [...run.tallies.entries()].map(([entity, t]) => ({ entity, ...t })),
  warnings: [...run.warnings.entries()].map(([category, list]) => ({
    category,
    count: list.length,
    examples: list.slice(0, 5),
  })),
  sequences: result.sequences,
  totals: result.totals,
  notImported: NOT_IMPORTED,
});
