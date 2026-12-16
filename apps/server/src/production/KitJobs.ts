import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  KitComponentChange,
  type KitComponentChangeKind,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { JobFactory } from "./JobFactory.ts";
import { releaseJobBoard } from "./jobBoard.ts";
import { type CostedBreak, componentsFor, costEachAt } from "./kitCosting.ts";
import { freeHeldComponents } from "./kitLeftovers.ts";
import { HELD_PALLETS, ON_ORDER_QTY, PURCHASE_LINES, USED_QTY } from "./kitRows.ts";
import { isMaterialLine, OUTWORK_PO_NOS, outworkPoNos } from "./outworkSql.ts";
import { timerRunsOn } from "./runningTimers.ts";

const CostedBreaks = Schema.Array(
  Schema.Struct({ quantity: Schema.Number, costPer1000: Schema.Number }),
);

const ComponentRow = Schema.Struct({
  seq: Schema.Int,
  qtyPerKit: Schema.Number,
  /** Made, or bought from a supplier: a bought-in part or a bought-in spec. */
  boughtIn: Schema.Boolean,
  supplierCode: Schema.NullOr(Schema.String),
  /** A bought-in part's cost, as entered on the kit's spec. */
  unitCost: Schema.NullOr(Schema.Number),
  partId: Schema.NullOr(Schema.Int),
  /** The bought-in part's number, or the spec's (spec.version). */
  partNo: Schema.String,
  /** Why the component cannot be ordered: "archived", "inactive", or its spec's status. */
  unusable: Schema.NullOr(Schema.String),
  /** The spec is approved and goes live with this order. */
  goesLive: Schema.Boolean,
  /** The component spec's latest version; null for a bought-in part. */
  specVersionId: Schema.NullOr(Schema.Int),
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  /** The version's costed breaks. */
  breaks: CostedBreaks,
});
const decodeComponents = Schema.decodeUnknownEffect(Schema.Array(ComponentRow));

/** The costed breaks of spec version `cv`, as a JSON array of { quantity, costPer1000 }. */
export const COSTED_BREAKS = `
  coalesce((SELECT json_agg(json_build_object('quantity', b.quantity,
                                              'costPer1000', b.total_cost_per_1000::float8))
            FROM spec_qty_breaks b
            WHERE b.spec_version_id = cv.id AND b.total_cost_per_1000 IS NOT NULL), '[]'::json)`;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const StockPallet = Schema.Struct({
  id: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
});
type StockPallet = typeof StockPallet.Type;
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(StockPallet));
const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, activity: Schema.Number })),
);

const KitJobRow = Schema.Struct({ quantity: Schema.Number, dueOn: Schema.String });
const decodeKitJobs = Schema.decodeUnknownEffect(Schema.Array(KitJobRow));

/** An open job making a component for the kit. */
const ComponentJobRow = Schema.Struct({
  woNo: Schema.Int,
  quantity: Schema.Number,
  dueOn: Schema.String,
  received: Schema.Number,
  /** Booked, received to stock or issued material. */
  /** Booked, timed, received or issued to, or with a supplier: its quantity is left alone. */
  started: Schema.Boolean,
  outworkPoNos: Schema.Array(Schema.Int),
  /** Open POs raised for the job (its board). */
  boardPoNos: Schema.Array(Schema.Int),
});

/** What a kit job holds of a component: what it needs, has, and has coming. */
const NeedRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  qtyPerKit: Schema.Number,
  boughtIn: Schema.Boolean,
  useStock: Schema.Boolean,
  breaks: CostedBreaks,
  used: Schema.Number,
  held: Schema.Number,
  onOrder: Schema.Number,
  openPoNos: Schema.Array(Schema.Int),
  free: Schema.Number,
  jobs: Schema.Array(ComponentJobRow),
});
const decodeNeeds = Schema.decodeUnknownEffect(Schema.Array(NeedRow));

const round2 = (value: number) => Math.round(value * 100) / 100;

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

/** A new quantity or due date for a kit job. */
export interface AmendKit {
  readonly kitWoNo: number;
  readonly quantity?: number | undefined;
  readonly dueOn?: IsoDate | undefined;
}

/** What amending a kit job would do to its components. */
export interface KitPlan {
  readonly changes: ReadonlyArray<KitComponentChange>;
  /** Why the quantity cannot change; null when it can. The changes are then the date's alone. */
  readonly blocked: string | null;
  /** What to check if it goes ahead: started component jobs, and POs already raised. */
  readonly notes: ReadonlyArray<string>;
}

/** A planned change with what carrying it out needs. */
interface Step {
  readonly kind: KitComponentChangeKind;
  readonly partId: number;
  readonly partNo: string;
  readonly description: string;
  readonly breaks: ReadonlyArray<CostedBreak>;
  readonly boughtIn: boolean;
  readonly woNo: number | null;
  readonly from: number;
  readonly to: number;
  readonly dueFrom: IsoDate | null;
  readonly dueTo: IsoDate | null;
}

/** A step as it is recorded on the line's history. */
export interface KitChangeRecord {
  readonly kind: KitComponentChangeKind;
  readonly partId: number;
  readonly woNo: number | null;
  readonly quantityFrom: number;
  readonly quantityTo: number;
  readonly dueFrom: IsoDate | null;
  readonly dueTo: IsoDate | null;
}

/**
 * The component jobs and stock for a new kit quantity. More kits: free stock first (unless the
 * order makes everything new), then a component job nobody has started is enlarged, else another
 * is raised. Fewer: unstarted component jobs are cut first, newest first, then stock held for
 * the kit goes back to free stock. A started job, or one with a supplier, is never resized, so the change is `blocked`
 * when one would still make more than the kits need. Only the difference between the two
 * quantities moves: a component already short, or over, stays so.
 */
const resize = (need: typeof NeedRow.Type, before: number, after: number) => {
  const jobs = new Map<number, number>();
  const notes: Array<string> = [];
  const toMake = need.jobs.reduce((sum, j) => sum + Math.max(j.quantity - j.received, 0), 0);
  const have = need.used + need.held + need.onOrder + toMake;
  const startedJobs = need.jobs.filter((j) => j.started && j.quantity > j.received);
  const unstarted = need.jobs.filter((j) => !j.started).sort((a, b) => b.woNo - a.woNo);
  const started = startedJobs.map((j) => j.woNo).join(", ");
  const outworkPos = [...new Set(startedJobs.flatMap((j) => j.outworkPoNos))];
  const underway =
    outworkPos.length > 0
      ? `which is with a supplier on PO ${outworkPos.join(", ")}`
      : "which has started";
  let held = need.held;
  let newJob = 0;
  let blocked: string | null = null;
  if (after > before) {
    const extra = round2(Math.max(Math.min(after - before, after - have), 0));
    const fromStock = need.useStock ? round2(Math.min(extra, need.free)) : 0;
    held = round2(held + fromStock);
    const rest = round2(extra - fromStock);
    if (rest > 0 && !need.boughtIn) {
      const [job] = unstarted;
      if (job) {
        jobs.set(job.woNo, round2(job.quantity + rest));
      } else {
        newJob = rest;
        if (startedJobs.length > 0) {
          notes.push(
            `Component ${need.partNo} is being made on job ${started}, ${underway}: the extra goes on a new job.`,
          );
        }
      }
    }
  } else if (after < before) {
    let surplus = round2(Math.max(Math.min(before - after, have - after), 0));
    for (const job of unstarted) {
      const cut = Math.min(surplus, job.quantity);
      if (cut <= 0) break;
      jobs.set(job.woNo, round2(job.quantity - cut));
      surplus = round2(surplus - cut);
    }
    // Bought-in parts still on order may never arrive as ordered, so stock on hand is only
    // freed beyond what the kits need; the buyer is told to check the PO.
    const spare = need.boughtIn ? Math.max(need.used + held - after, 0) : held;
    const freed = round2(Math.min(surplus, spare));
    held = round2(held - freed);
    surplus = round2(surplus - freed);
    if (surplus > 0 && startedJobs.length > 0) {
      blocked = `Component ${need.partNo} is being made on job ${started}, ${underway} and would make ${surplus} more than the kits need.`;
    } else if (freed > 0 && startedJobs.length > 0) {
      notes.push(
        `Component ${need.partNo} is being made on job ${started}, ${underway} and keeps its quantity: ${freed} on hand goes to free stock instead.`,
      );
    }
  }
  const toOrder = (required: number, inHand: number) =>
    need.boughtIn ? round2(Math.max(required - need.used - inHand - need.onOrder, 0)) : 0;
  return {
    jobs,
    newJob,
    held,
    blocked,
    notes,
    toOrderFrom: toOrder(before, need.held),
    toOrderTo: toOrder(after, held),
  };
};

/**
 * The production side of ordering a kit (docs/orderline-departures.md, "Kits"). `raise`
 * records what the kit job needs and, per component, holds free stock for it and raises a
 * component job for the rest (a bought-in component is left for a buyer to order); `plan` and
 * `follow` carry an amendment of the kit line to its components; `release` undoes it all for a
 * cancelled kit line. All join the caller's transaction. Used by sales order entry.
 */
export class KitJobs extends Context.Service<
  KitJobs,
  {
    readonly raise: (input: RaiseKitJobs) => Effect.Effect<void, InvalidState, CurrentUser>;
    /** What `follow` would do; undefined when the job is not a kit job. */
    readonly plan: (input: AmendKit) => Effect.Effect<KitPlan | undefined>;
    /**
     * Carries a kit job's new quantity and due date to its components. Call it before the kit
     * job itself changes, once `plan` says the quantity is not blocked.
     */
    readonly follow: (
      input: AmendKit,
    ) => Effect.Effect<ReadonlyArray<KitChangeRecord>, never, CurrentUser>;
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

      /** Moves `quantity` of a pallet to `worksOrderNo` (null: free), splitting it when part. */
      const reassign = Effect.fn("KitJobs.reassign")(function* (input: {
        readonly partId: number;
        readonly pallet: StockPallet;
        readonly quantity: number;
        readonly worksOrderNo: number | null;
        readonly reference: string;
      }) {
        const { pallet, reference, worksOrderNo } = input;
        if (pallet.quantity <= input.quantity) {
          yield* ledger.allocate(pallet.id, worksOrderNo, reference).pipe(Effect.orDie);
          return;
        }
        yield* ledger
          .take({
            type: "transfer_out",
            palletId: pallet.id,
            quantity: input.quantity,
            reference,
          })
          .pipe(Effect.orDie);
        yield* ledger.receive({
          type: "transfer_in",
          partId: input.partId,
          quantity: input.quantity,
          unitCost: pallet.unitCost,
          locationCode: pallet.locationCode,
          palletTypeCode: pallet.palletTypeCode,
          worksOrderNo,
          reference,
        });
      });

      /** Holds up to `want` of a part's free stock for the kit, oldest first; returns how much. */
      const hold = Effect.fn("KitJobs.hold")(function* (
        kitWoNo: number,
        partId: number,
        want: number,
      ) {
        if (want <= 0) return 0;
        const free = yield* sql`
          SELECT id, quantity::float8 AS quantity, unit_cost::float8 AS "unitCost",
                 location_code AS "locationCode", pallet_type_code AS "palletTypeCode"
          FROM pallets
          WHERE part_id = ${partId} AND works_order_no IS NULL AND quantity > 0
          ORDER BY created_at, id
          FOR UPDATE
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
        let held = 0;
        for (const pallet of free) {
          const quantity = round2(Math.min(want - held, pallet.quantity));
          if (quantity <= 0) break;
          yield* reassign({
            partId,
            pallet,
            quantity,
            worksOrderNo: kitWoNo,
            reference: `Kit job ${kitWoNo}`,
          });
          held = round2(held + quantity);
        }
        return held;
      });

      /** Puts `quantity` of the stock held for the kit back to free stock, newest first. */
      const free = Effect.fn("KitJobs.free")(function* (
        kitWoNo: number,
        partId: number,
        quantity: number,
      ) {
        const pallets = yield* sql`
          SELECT pl.id, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                 pl.location_code AS "locationCode", pl.pallet_type_code AS "palletTypeCode"
          FROM pallets pl
          WHERE pl.part_id = ${partId} AND pl.quantity > 0
            AND (pl.works_order_no = ${kitWoNo}
                 OR pl.works_order_no IN (SELECT cw.wo_no FROM works_orders cw
                                          WHERE cw.kit_wo_no = ${kitWoNo} AND cw.part_id = ${partId}))
          ORDER BY (pl.works_order_no = ${kitWoNo}) DESC, pl.created_at DESC, pl.id DESC
          FOR UPDATE OF pl
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
        let remaining = quantity;
        for (const pallet of pallets) {
          if (remaining <= 0) break;
          const take = round2(Math.min(remaining, pallet.quantity));
          yield* reassign({
            partId,
            pallet,
            quantity: take,
            worksOrderNo: null,
            reference: `Kit job ${kitWoNo} amended`,
          });
          remaining = round2(remaining - take);
        }
      });

      const setUnitCost = (woNo: number, breaks: ReadonlyArray<CostedBreak>, quantity: number) =>
        sql`
          UPDATE works_orders SET unit_cost = ${costEachAt(breaks, quantity) ?? 0}
          WHERE wo_no = ${woNo}
        `.pipe(Effect.orDie);

      /** A job making `quantity` of a component for the kit; returns its number. */
      const makeComponent = Effect.fn("KitJobs.makeComponent")(function* (input: {
        readonly kitWoNo: number;
        readonly partId: number;
        readonly quantity: number;
        readonly dueOn: IsoDate;
        readonly breaks: ReadonlyArray<CostedBreak>;
      }) {
        const woNo = yield* sequences.next("job");
        yield* jobs.create({
          woNo,
          salesOrderLineId: null,
          partId: input.partId,
          quantity: input.quantity,
          dueOn: input.dueOn,
        });
        yield* sql`UPDATE works_orders SET kit_wo_no = ${input.kitWoNo} WHERE wo_no = ${woNo}`.pipe(
          Effect.orDie,
        );
        yield* setUnitCost(woNo, input.breaks, input.quantity);
        return woNo;
      });

      const raise = Effect.fn("KitJobs.raise")(function* (input: RaiseKitJobs) {
        const components = yield* sql`
          SELECT c.seq, c.qty_per_kit::float8 AS "qtyPerKit",
                 (c.component_part_id IS NOT NULL OR coalesce(cv.bought_in, false)) AS "boughtIn",
                 coalesce(c.supplier_code,
                          CASE WHEN cv.bought_in THEN sm.supplier_code END) AS "supplierCode",
                 c.unit_cost::float8 AS "unitCost",
                 coalesce(c.component_part_id, sp.id) AS "partId",
                 coalesce(bp.part_no, item_number(cs.item_no, cv.version_no))
                   AS "partNo",
                 (CASE WHEN NOT bp.active THEN 'inactive' WHEN cs.archived THEN 'archived'
                       WHEN cv.status NOT IN ('approved', 'live') THEN cv.status END)
                   AS unusable,
                 coalesce(cv.status = 'approved', false) AS "goesLive",
                 cv.id AS "specVersionId",
                 coalesce(bp.description, cv.description, '') AS description,
                 cs.customer_code AS "customerCode", ${sql.literal(COSTED_BREAKS)} AS breaks
          FROM spec_components c
          LEFT JOIN parts bp ON bp.id = c.component_part_id
          LEFT JOIN specs cs ON cs.id = c.component_spec_id
          LEFT JOIN spec_versions cv ON cv.spec_id = cs.id AND cv.version_no = cs.latest_version
          LEFT JOIN supplier_materials sm ON sm.id = cv.supplier_material_id
          LEFT JOIN parts sp ON sp.spec_version_id = cv.id
          WHERE c.spec_version_id = ${input.specVersionId}
          ORDER BY c.seq
        `.pipe(Effect.flatMap(decodeComponents), Effect.orDie);
        if (components.length === 0) return;

        for (const component of components) {
          // Only approved and live specs are ordered (go-live questionnaire Q5), components too.
          if (component.unusable !== null) {
            return yield* new InvalidState({
              entity: component.specVersionId === null ? "Part" : "SpecVersion",
              key: component.partNo,
              message:
                component.specVersionId === null || component.unusable === "archived"
                  ? `kit component ${component.partNo} is ${component.unusable}`
                  : `kit component ${component.partNo} is ${component.unusable}; only an approved or live item can be ordered`,
            });
          }
          if (component.goesLive) {
            yield* sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${component.specVersionId}
            `.pipe(Effect.orDie);
          }
          // A component spec's part is created with its first order, as any spec's is.
          const partId =
            component.partId ??
            (yield* sql`
              INSERT INTO parts ${sql.insert({
                part_no: component.partNo,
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
          const needed = componentsFor(input.quantity, component.qtyPerKit);
          const useStock = input.useComponentStock ?? true;
          yield* sql`
            INSERT INTO kit_job_components ${sql.insert({
              kit_wo_no: input.kitWoNo,
              seq: component.seq,
              part_id: partId,
              qty_per_kit: component.qtyPerKit,
              use_stock: useStock,
              bought_in: component.boughtIn,
              supplier_code: component.supplierCode,
              unit_cost: component.boughtIn
                ? (component.unitCost ?? costEachAt(component.breaks, needed))
                : null,
            })}
          `.pipe(Effect.orDie);

          const held = useStock ? yield* hold(input.kitWoNo, partId, needed) : 0;
          const rest = round2(needed - held);
          // What a bought-in component is short of is proposed to the buyer (KitPartPurchasing).
          if (rest > 0 && !component.boughtIn) {
            yield* makeComponent({
              kitWoNo: input.kitWoNo,
              partId,
              quantity: rest,
              dueOn: input.dueOn,
              breaks: component.breaks,
            });
          }
        }
      });

      const steps = Effect.fn("KitJobs.steps")(function* (input: AmendKit) {
        const [kit] = yield* sql`
          SELECT quantity::float8 AS quantity, due_on::text AS "dueOn"
          FROM works_orders WHERE wo_no = ${input.kitWoNo}
        `.pipe(Effect.flatMap(decodeKitJobs), Effect.orDie);
        // Lock the component jobs: nobody starts one between the plan and the change.
        yield* sql`
          SELECT wo_no FROM works_orders WHERE kit_wo_no = ${input.kitWoNo} ORDER BY wo_no FOR UPDATE
        `.pipe(Effect.orDie);
        const needs = yield* sql`
          SELECT k.part_id AS "partId", p.part_no AS "partNo",
                 coalesce(nullif(p.description, ''), cv.description, '') AS description,
                 k.qty_per_kit::float8 AS "qtyPerKit", k.bought_in AS "boughtIn",
                 k.use_stock AS "useStock", ${sql.literal(COSTED_BREAKS)} AS breaks,
                 ${sql.literal(USED_QTY)} AS used,
                 coalesce((SELECT sum(pl.quantity) FROM ${sql.literal(HELD_PALLETS)}), 0)::float8
                   AS held,
                 ${sql.literal(ON_ORDER_QTY)} AS "onOrder",
                 ARRAY(SELECT DISTINCT pol.po_no FROM ${sql.literal(PURCHASE_LINES)}
                         AND pol.status IN ('open', 'part_received') ORDER BY pol.po_no)
                   AS "openPoNos",
                 coalesce((SELECT sum(f.quantity) FROM pallets f
                           WHERE f.part_id = k.part_id AND f.works_order_no IS NULL
                             AND f.quantity > 0), 0)::float8 AS free,
                 coalesce((
                   SELECT json_agg(json_build_object(
                     'woNo', cw.wo_no, 'quantity', cw.quantity::float8, 'dueOn', cw.due_on::text,
                     'received', coalesce((SELECT sum(r.quantity) FROM job_receipts r
                                           WHERE r.wo_no = cw.wo_no), 0)::float8,
                     'started', EXISTS (SELECT 1 FROM production_bookings b
                                        JOIN job_operations o ON o.id = b.job_operation_id
                                        WHERE o.wo_no = cw.wo_no)
                             OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = cw.wo_no)
                             OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = cw.wo_no)
                             OR ${sql.literal(timerRunsOn("cw"))}
                             OR cardinality(${sql.literal(outworkPoNos("cw"))}) > 0,
                     'outworkPoNos', ${sql.literal(outworkPoNos("cw"))},
                     'boardPoNos', ARRAY(SELECT DISTINCT bl.po_no FROM purchase_order_lines bl
                                         WHERE bl.works_order_no = cw.wo_no
                                           AND bl.status IN ('open', 'part_received')
                                           AND ${sql.literal(isMaterialLine("bl"))}
                                         ORDER BY bl.po_no)) ORDER BY cw.wo_no)
                   FROM works_orders cw
                   WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id
                     AND cw.status IN ('open', 'in_progress')), '[]'::json) AS jobs
          FROM kit_job_components k
          JOIN works_orders w ON w.wo_no = k.kit_wo_no
          JOIN parts p ON p.id = k.part_id
          LEFT JOIN spec_versions cv ON cv.id = p.spec_version_id
          WHERE k.kit_wo_no = ${input.kitWoNo}
          ORDER BY k.seq
        `.pipe(Effect.flatMap(decodeNeeds), Effect.orDie);
        if (!kit || needs.length === 0) return undefined;

        const quantity = input.quantity ?? kit.quantity;
        const kitDue = kit.dueOn as IsoDate;
        const dueOn = input.dueOn ?? kitDue;
        const sized = needs.map((need) => ({
          need,
          sizes: resize(
            need,
            componentsFor(kit.quantity, need.qtyPerKit),
            componentsFor(quantity, need.qtyPerKit),
          ),
        }));
        const blocked = sized.flatMap(({ sizes }) => sizes.blocked ?? []);
        const follows = blocked.length === 0;
        const planned: Array<Step> = [];
        const notes: Array<string> = [];
        for (const { need, sizes } of sized) {
          const { partId, partNo, description, breaks, boughtIn } = need;
          const component = { partId, partNo, description, breaks, boughtIn };
          const undated = { dueFrom: null, dueTo: null };
          if (follows) notes.push(...sizes.notes);
          if (follows && sizes.held !== need.held) {
            planned.push({
              ...component,
              ...undated,
              kind: "stock",
              woNo: null,
              from: need.held,
              to: sizes.held,
            });
          }
          for (const job of need.jobs) {
            const to = follows ? (sizes.jobs.get(job.woNo) ?? job.quantity) : job.quantity;
            // A component job moves with the kit; one given a date of its own only moves when
            // the kit is now wanted before it.
            const moves =
              dueOn !== kitDue && to > 0 && job.dueOn !== dueOn
                ? job.dueOn === kitDue || job.dueOn > dueOn
                : false;
            if (to === job.quantity && !moves) continue;
            planned.push({
              ...component,
              kind: "job",
              woNo: job.woNo,
              from: job.quantity,
              to,
              dueFrom: moves ? (job.dueOn as IsoDate) : null,
              dueTo: moves ? dueOn : null,
            });
            if (job.boardPoNos.length > 0) {
              notes.push(
                `Board was ordered for component job ${job.woNo} on PO ${job.boardPoNos.join(", ")}: check the PO.`,
              );
            }
            if (job.outworkPoNos.length > 0) {
              notes.push(
                `Outside work is ordered for component job ${job.woNo} on PO ${job.outworkPoNos.join(", ")}: check the PO's date.`,
              );
            }
          }
          if (follows && sizes.newJob > 0) {
            planned.push({
              ...component,
              ...undated,
              kind: "new_job",
              woNo: null,
              from: 0,
              to: sizes.newJob,
            });
          }
          if (follows && sizes.toOrderFrom !== sizes.toOrderTo) {
            planned.push({
              ...component,
              ...undated,
              kind: "to_order",
              woNo: null,
              from: sizes.toOrderFrom,
              to: sizes.toOrderTo,
            });
          }
          if (need.openPoNos.length > 0 && (quantity !== kit.quantity || dueOn !== kitDue)) {
            notes.push(
              `Bought-in ${partNo} is on PO ${need.openPoNos.join(", ")} for the kit: check the PO's quantity and date.`,
            );
          }
        }
        return { planned, blocked: blocked.length > 0 ? blocked.join(" ") : null, notes, dueOn };
      });

      const plan = Effect.fn("KitJobs.plan")(function* (input: AmendKit) {
        const found = yield* steps(input);
        if (!found) return undefined;
        return {
          changes: found.planned.map(
            (step) =>
              new KitComponentChange({
                kind: step.kind,
                partNo: step.partNo,
                description: step.description,
                worksOrderNo: step.woNo,
                quantityFrom: step.from,
                quantityTo: step.to,
                dueFrom: step.dueFrom,
                dueTo: step.dueTo,
              }),
          ),
          blocked: found.blocked,
          notes: found.notes,
        } satisfies KitPlan;
      });

      const follow = Effect.fn("KitJobs.follow")(function* (input: AmendKit) {
        const found = yield* steps(input);
        const records: Array<KitChangeRecord> = [];
        for (const step of found?.planned ?? []) {
          let woNo = step.woNo;
          let quantityTo = step.to;
          let shortfall = 0;
          if (step.kind === "stock") {
            if (step.to > step.from) {
              // Free stock taken since the plan leaves the kit short: make the rest, as `raise` does.
              const want = round2(step.to - step.from);
              const held = yield* hold(input.kitWoNo, step.partId, want);
              quantityTo = round2(step.from + held);
              shortfall = round2(want - held);
            } else {
              yield* free(input.kitWoNo, step.partId, round2(step.from - step.to));
            }
          } else if (step.kind === "new_job") {
            woNo = yield* makeComponent({
              kitWoNo: input.kitWoNo,
              partId: step.partId,
              quantity: step.to,
              dueOn: found!.dueOn,
              breaks: step.breaks,
            });
          } else if (step.kind === "job" && woNo !== null) {
            if (step.to === 0) {
              yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${woNo}`.pipe(
                Effect.orDie,
              );
              yield* releaseJobBoard(sql, ledger, woNo, `WO ${woNo} cancelled with its kit`);
            } else {
              const resized = step.to !== step.from;
              yield* jobs.follow({
                woNo,
                quantity: resized ? step.to : undefined,
                dueOn: step.dueTo ?? undefined,
              });
              if (resized) yield* setUnitCost(woNo, step.breaks, step.to);
            }
          }
          records.push({
            kind: step.kind,
            partId: step.partId,
            woNo,
            quantityFrom: step.from,
            quantityTo,
            dueFrom: step.dueFrom,
            dueTo: step.dueTo,
          });
          // What a bought-in component is short of is proposed to the buyer (KitPartPurchasing).
          if (shortfall > 0 && !step.boughtIn) {
            const madeBy = yield* makeComponent({
              kitWoNo: input.kitWoNo,
              partId: step.partId,
              quantity: shortfall,
              dueOn: found!.dueOn,
              breaks: step.breaks,
            });
            records.push({
              kind: "new_job",
              partId: step.partId,
              woNo: madeBy,
              quantityFrom: 0,
              quantityTo: shortfall,
              dueFrom: null,
              dueTo: null,
            });
          }
        }
        return records;
      });

      const release = Effect.fn("KitJobs.release")(function* (kitWoNo: number) {
        // Component jobs nobody has started are cancelled; started ones, and ones with a supplier,
        // carry on as stock jobs. Lock them first and count what was done on them afterwards:
        // counted in the locking statement, an issue committed while it waited would be missed.
        yield* sql`
          SELECT wo_no FROM works_orders
          WHERE kit_wo_no = ${kitWoNo} AND status IN ('open', 'in_progress')
          ORDER BY wo_no
          FOR UPDATE
        `.pipe(Effect.orDie);
        const componentJobs = yield* sql`
          SELECT w.wo_no AS "woNo",
                 ((SELECT count(*) FROM production_bookings b
                   JOIN job_operations o ON o.id = b.job_operation_id WHERE o.wo_no = w.wo_no)
                  + (SELECT count(*) FROM material_issues i WHERE i.wo_no = w.wo_no)
                  + (SELECT count(*) FROM job_receipts r WHERE r.wo_no = w.wo_no)
                  + cardinality(${sql.literal(OUTWORK_PO_NOS)})
                  + ${sql.literal(timerRunsOn("w"))}::int)::float8
                   AS activity
          FROM works_orders w
          WHERE w.kit_wo_no = ${kitWoNo} AND w.status IN ('open', 'in_progress')
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        for (const job of componentJobs) {
          if (job.activity === 0) {
            yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${job.woNo}`.pipe(
              Effect.orDie,
            );
            // Its board is freed, and board on order for it comes in as free stock.
            yield* releaseJobBoard(sql, ledger, job.woNo, `WO ${job.woNo} cancelled with its kit`);
          }
        }
        // Stock held for the kit, or already made by its component jobs, is free stock again.
        yield* freeHeldComponents(sql, ledger, kitWoNo, `Kit job ${kitWoNo} cancelled`);
        // Parts still on order for the kit come in as free stock; whether to cancel the PO is
        // the buyer's call.
        yield* sql`
          UPDATE purchase_order_lines pol SET works_order_no = NULL
          FROM kit_job_components k
          WHERE k.kit_wo_no = ${kitWoNo} AND pol.works_order_no = k.kit_wo_no
            AND pol.part_id = k.part_id AND pol.status IN ('open', 'part_received')
        `.pipe(Effect.orDie);
      });

      return KitJobs.of({ raise, plan, follow, release });
    }),
  );
}
