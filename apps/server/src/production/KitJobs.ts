import { type CurrentUser, InvalidState, type IsoDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { JobFactory } from "./JobFactory.ts";
import { componentsFor, costEachAt } from "./kitCosting.ts";

const ComponentRow = Schema.Struct({
  seq: Schema.Int,
  qtyPerKit: Schema.Number,
  specVersionId: Schema.Int,
  specNo: Schema.Int,
  versionNo: Schema.Int,
  status: Schema.String,
  archived: Schema.Boolean,
  description: Schema.String,
  customerCode: Schema.String,
  partId: Schema.NullOr(Schema.Int),
  /** The version's costed breaks. */
  breaks: Schema.Array(Schema.Struct({ quantity: Schema.Number, costPer1000: Schema.Number })),
});
const decodeComponents = Schema.decodeUnknownEffect(Schema.Array(ComponentRow));

/** The costed breaks of spec version `cv`, as a JSON array of { quantity, costPer1000 }. */
export const COSTED_BREAKS = `
  coalesce((SELECT json_agg(json_build_object('quantity', b.quantity,
                                              'costPer1000', b.total_cost_per_1000::float8))
            FROM spec_qty_breaks b
            WHERE b.spec_version_id = cv.id AND b.total_cost_per_1000 IS NOT NULL), '[]'::json)`;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeFree = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      quantity: Schema.Number,
      unitCost: Schema.Number,
      locationCode: Schema.String,
      palletTypeCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, activity: Schema.Number })),
);
const decodePalletIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

export interface RaiseKitJobs {
  /** The order line's job, already created for the kit part. */
  readonly kitWoNo: number;
  /** The kit's spec version. */
  readonly specVersionId: number;
  /** Kits ordered. */
  readonly quantity: number;
  readonly dueOn: IsoDate;
  /** Allocate free component stock to the kit job first (default true). */
  readonly useComponentStock?: boolean | undefined;
}

/**
 * The production side of ordering a kit (docs/orderline-departures.md, "Kits"). `raise`
 * records what the kit job needs and, per component, holds free stock for it and raises a
 * component job for the rest; `release` undoes that for a cancelled kit line. Both join the
 * caller's transaction. Used by sales order entry.
 */
export class KitJobs extends Context.Service<
  KitJobs,
  {
    readonly raise: (input: RaiseKitJobs) => Effect.Effect<void, InvalidState, CurrentUser>;
    readonly release: (kitWoNo: number) => Effect.Effect<void, never, CurrentUser>;
  }
>()("rl-one/production/KitJobs") {
  static readonly layer = Layer.effect(
    KitJobs,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const ledger = yield* StockLedger;
      const jobs = yield* JobFactory;

      const raise = Effect.fn("KitJobs.raise")(function* (input: RaiseKitJobs) {
        const components = yield* sql`
          SELECT c.seq, c.qty_per_kit::float8 AS "qtyPerKit", cv.id AS "specVersionId",
                 cs.spec_no AS "specNo", cv.version_no AS "versionNo", cv.status, cs.archived,
                 cv.description, cs.customer_code AS "customerCode", p.id AS "partId",
                 ${sql.literal(COSTED_BREAKS)} AS breaks
          FROM spec_components c
          JOIN specs cs ON cs.id = c.component_spec_id
          JOIN spec_versions cv ON cv.spec_id = cs.id AND cv.version_no = cs.latest_version
          LEFT JOIN parts p ON p.spec_version_id = cv.id
          WHERE c.spec_version_id = ${input.specVersionId}
          ORDER BY c.seq
        `.pipe(Effect.flatMap(decodeComponents), Effect.orDie);
        if (components.length === 0) return;

        for (const component of components) {
          const partNo = `${component.specNo}.${String(component.versionNo).padStart(3, "0")}`;
          if (component.status === "dead" || component.archived) {
            return yield* new InvalidState({
              entity: "SpecVersion",
              key: partNo,
              message: `kit component ${partNo} is ${component.archived ? "archived" : "dead"}`,
            });
          }
          // The component's part, created with its first order as any spec's is.
          const partId =
            component.partId ??
            (yield* sql`
              INSERT INTO parts ${sql.insert({
                part_no: partNo,
                kind: "finished",
                description: component.description,
                spec_version_id: component.specVersionId,
                customer_code: component.customerCode,
              })}
              RETURNING id
            `.pipe(
              Effect.flatMap(decodeIds),
              Effect.map((rows) => rows[0]!.id),
              Effect.orDie,
            ));
          yield* sql`
            INSERT INTO kit_job_components ${sql.insert({
              kit_wo_no: input.kitWoNo,
              seq: component.seq,
              part_id: partId,
              qty_per_kit: component.qtyPerKit,
            })}
          `.pipe(Effect.orDie);

          const needed = componentsFor(input.quantity, component.qtyPerKit);
          let held = 0;
          if (input.useComponentStock ?? true) {
            const free = yield* sql`
              SELECT id, quantity::float8 AS quantity, unit_cost::float8 AS "unitCost",
                     location_code AS "locationCode", pallet_type_code AS "palletTypeCode"
              FROM pallets
              WHERE part_id = ${partId} AND works_order_no IS NULL AND quantity > 0
              ORDER BY created_at, id
              FOR UPDATE
            `.pipe(Effect.flatMap(decodeFree), Effect.orDie);
            for (const pallet of free) {
              const want = needed - held;
              if (want <= 0) break;
              const reference = `Kit job ${input.kitWoNo}`;
              if (pallet.quantity <= want) {
                yield* ledger.allocate(pallet.id, input.kitWoNo, reference).pipe(Effect.orDie);
                held += pallet.quantity;
              } else {
                // Split off just what the kit needs; the rest of the pallet stays free.
                yield* ledger
                  .take({ type: "transfer_out", palletId: pallet.id, quantity: want, reference })
                  .pipe(Effect.orDie);
                yield* ledger.receive({
                  type: "transfer_in",
                  partId,
                  quantity: want,
                  unitCost: pallet.unitCost,
                  locationCode: pallet.locationCode,
                  palletTypeCode: pallet.palletTypeCode,
                  worksOrderNo: input.kitWoNo,
                  reference,
                });
                held += want;
              }
            }
          }

          const toMake = needed - held;
          if (toMake > 0) {
            // Component jobs take the stock job series; the order line's job is the kit's.
            const woNo = yield* sequences.next("stock_job");
            yield* jobs.create({
              woNo,
              salesOrderLineId: null,
              partId,
              quantity: toMake,
              dueOn: input.dueOn,
            });
            yield* sql`
              UPDATE works_orders
              SET kit_wo_no = ${input.kitWoNo},
                  unit_cost = ${costEachAt(component.breaks, toMake) ?? 0}
              WHERE wo_no = ${woNo}
            `.pipe(Effect.orDie);
          }
        }
      });

      const release = Effect.fn("KitJobs.release")(function* (kitWoNo: number) {
        // Component jobs nobody has started are cancelled; started ones carry on as stock jobs.
        const componentJobs = yield* sql`
          SELECT w.wo_no AS "woNo",
                 ((SELECT count(*) FROM production_bookings b
                   JOIN job_operations o ON o.id = b.job_operation_id WHERE o.wo_no = w.wo_no)
                  + (SELECT count(*) FROM material_issues i WHERE i.wo_no = w.wo_no)
                  + (SELECT count(*) FROM job_receipts r WHERE r.wo_no = w.wo_no))::float8
                   AS activity
          FROM works_orders w
          WHERE w.kit_wo_no = ${kitWoNo} AND w.status IN ('open', 'in_progress')
          FOR UPDATE
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        for (const job of componentJobs) {
          if (job.activity === 0) {
            yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${job.woNo}`.pipe(
              Effect.orDie,
            );
          }
        }
        // Stock held for the kit goes back to free stock.
        const held = yield* sql`
          SELECT id FROM pallets WHERE works_order_no = ${kitWoNo} AND quantity > 0
          FOR UPDATE
        `.pipe(Effect.flatMap(decodePalletIds), Effect.orDie);
        for (const pallet of held) {
          yield* ledger
            .allocate(pallet.id, null, `Kit job ${kitWoNo} cancelled`)
            .pipe(Effect.orDie);
        }
      });

      return KitJobs.of({ raise, release });
    }),
  );
}
