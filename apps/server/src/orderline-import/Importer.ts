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
import { ItemNumbers } from "../shared/ItemNumbers.ts";
import { importCustomers, loadDeliveryAddresses, markHouseAccount } from "./accounts.ts";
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
  mergePalletSizes,
  REFERENCE_NOT_IMPORTED,
} from "./master.ts";
import {
  IMPORT_USER,
  ITEM_NUMBER_WARNINGS,
  loadKeys,
  MERGED_WARNING,
  newRun,
  RENAMED_WARNING,
  type Run,
  SPEC_SIZE_WARNING,
} from "./Run.ts";
import { type Reconciliation, reconcile } from "./reconcile.ts";
import { readSnapshot, type Snapshot, type SnapshotError } from "./Snapshot.ts";
import {
  advanceSequences,
  reconciliationTotals,
  type SequenceRow,
  type Total,
} from "./sequences.ts";
import { importBoardParts, importMinimumStock, importSpecs, loadSpecIds } from "./specs.ts";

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
    /** Records OrderlineBOX refused to give the extractor, per stage (from the manifest). */
    readonly sourceErrors: ReadonlyArray<{
      readonly stage: string;
      readonly count: number;
      readonly examples: ReadonlyArray<string>;
    }>;
    /** Stages read but not imported. */
    readonly archiveOnly: ReadonlyArray<{ readonly stage: string; readonly records: number }>;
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
  /** The load checked against OrderlineBOX's own reports in the snapshot. */
  readonly reconciliation: ReadonlyArray<Reconciliation>;
  readonly notImported: ReadonlyArray<string>;
}

/** The snapshot can't be loaded as asked (for example, its extraction did not finish). */
export class OrderlineImportError extends Schema.TaggedError<OrderlineImportError>()(
  "OrderlineImportError",
  { message: Schema.String },
) {}

/** What OrderlineBOX holds that this import leaves behind, and why. */
export const NOT_IMPORTED: ReadonlyArray<string> = [
  `Code tables: ${REFERENCE_NOT_IMPORTED.join(", ")}`,
  "Stages: trips (delivery and collection trips), quality (quality reports), live (open production runs, portal order and quote requests), history_reports (reports over past years; RL One works its reports out from its own records)",
  "Formes, stereos and samples (listed in the snapshot for reference)",
  "Customer-specific prices, and customers' currency (every customer arrives as CAD)",
  "Production bookings and material issues (job operations keep their booked totals)",
  "A partition's slots, and a two-piece box's second blank",
  "BOL pallets",
  "Credit notes (OrderlineBOX does not say which invoice a credit note credits)",
  "Stock movement history, from stock and stock_history (OrderlineBOX's movements name no pallet; each pallet starts with an opening balance)",
  "Archive reports other than those used to check the load (other_reports: valuations, price lists, contacts export)",
  "CRM task assignees (kept as a note; assign them to RL One users)",
];

const LISTED_IN_FULL = new Set<string>([
  ...Object.values(ITEM_NUMBER_WARNINGS),
  SPEC_SIZE_WARNING,
  RENAMED_WARNING,
  MERGED_WARNING,
]);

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
  importMinimumStock,
  importDespatches,
  importInvoices,
  importCrmTasks,
  markHouseAccount,
  mergePalletSizes,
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
      const itemNumbers = yield* ItemNumbers.make;

      const run = Effect.fn("OrderlineImport.run")(function* (options: ImportOptions) {
        const snapshot = yield* readSnapshot(options.input);
        if (snapshot.manifest.complete !== true && !options.allowIncomplete) {
          return yield* new OrderlineImportError({
            message:
              "The snapshot's extraction has not finished (manifest.json says complete: false). " +
              "Run the extractor again to finish it, or pass --allow-incomplete to load it anyway.",
          });
        }
        const state = newRun(sql, snapshot, itemNumbers);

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
          const reconciliation = yield* reconcile(state);
          return { sequences, totals, reconciliation };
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
  readonly reconciliation: ReadonlyArray<Reconciliation>;
}

const ManifestStage = Schema.Struct({
  errors: Schema.optionalKey(
    Schema.NullOr(Schema.Array(Schema.Struct({ key: Schema.String, error: Schema.String }))),
  ),
});
const decodeManifestStage = Schema.decodeUnknownOption(ManifestStage);

/** What OrderlineBOX would not give the extractor, per stage, as the manifest records it. */
const sourceErrors = (snapshot: Snapshot) =>
  Object.entries(snapshot.manifest.stages ?? {}).flatMap(([stage, raw]) => {
    const decoded = decodeManifestStage(raw);
    const errors = decoded._tag === "Some" ? (decoded.value.errors ?? []) : [];
    return errors.length === 0
      ? []
      : [
          {
            stage,
            count: errors.length,
            examples: errors
              .slice(0, 8)
              .map((e) => `${e.key}: ${e.error.replace(/\s+/g, " ").slice(0, 120)}`),
          },
        ];
  });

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
    sourceErrors: sourceErrors(run.snapshot),
    archiveOnly: run.snapshot.archiveOnly,
  },
  tallies: [...run.tallies.entries()].map(([entity, t]) => ({ entity, ...t })),
  warnings: [...run.warnings.entries()].map(([category, list]) => ({
    category,
    count: list.length,
    examples: LISTED_IN_FULL.has(category) ? list : list.slice(0, 5),
  })),
  sequences: result.sequences,
  totals: result.totals,
  reconciliation: result.reconciliation,
  notImported: NOT_IMPORTED,
});
