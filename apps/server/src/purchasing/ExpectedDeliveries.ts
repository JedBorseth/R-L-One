import {
  businessDate,
  type CurrentUser,
  type DeliveryKind,
  type EtaPart,
  EXPECTED_DELIVERIES_LIMIT,
  ExpectedDelivery,
  ExpectedDeliveryChange,
  InvalidState,
  type IsoDate,
  NotFound,
  UnknownReference,
  type UnloadSpot,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { tellingLateArrivals } from "../production/lateArrivals.ts";
import { actorId } from "../shared/Actor.ts";
import { boardLineItemNo } from "./boardLineItem.ts";
import { EXPECTED_ON } from "./expectedOn.ts";
import { palletEstimateSql } from "./palletEstimate.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ExpectedDelivery));
const decodeChanges = Schema.decodeUnknownEffect(Schema.Array(ExpectedDeliveryChange));
const LateGoods = Schema.Struct({ id: Schema.Int, orderNo: Schema.Int, poNo: Schema.Int });
const decodeLate = Schema.decodeUnknownEffect(Schema.Array(LateGoods));
const decodeStates = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.String })),
);
const decodeDetails = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      unloadSpot: Schema.NullOr(Schema.String),
      unloadMachineCode: Schema.NullOr(Schema.String),
    }),
  ),
);

export interface ListInput {
  readonly kinds?: ReadonlyArray<DeliveryKind>;
  readonly supplierCode?: string;
  readonly to?: IsoDate;
  /** These lines only (what a write returns). */
  readonly ids?: ReadonlyArray<number>;
}

/** Drop-shipped to a customer: it never comes here, so the screen leaves it out. */
const COMES_HERE = `po.deliver_to <> 'customer'`;

/**
 * The collection trip that fetches PO line `l` (our pickups): the one still to collect it,
 * else the last that collected some of it (on our truck, not yet booked in).
 */
const PICKUP_TRIP = `
  LEFT JOIN LATERAL (
    SELECT ct.trip_no, ct.trip_date, tc.pallets
    FROM trip_collections tc
    JOIN trips ct ON ct.trip_no = tc.trip_no
    WHERE tc.purchase_order_line_id = l.id
    ORDER BY tc.collected_qty IS NULL DESC, ct.trip_date DESC, ct.trip_no DESC
    LIMIT 1
  ) pk ON true`;

/** A line still to come: open or part received, with something outstanding. */
const STILL_TO_COME = `l.status IN ('open', 'part_received') AND l.quantity > l.received_qty`;

/**
 * PO lines the screen lists, as rows with the day each is expected (`eta_on`): what "Goods due in
 * today" counts.
 */
export const EXPECTED_HERE = `
  SELECT ${EXPECTED_ON("l")} AS eta_on
  FROM purchase_order_lines l
  JOIN purchase_orders po ON po.po_no = l.po_no
  WHERE ${STILL_TO_COME} AND ${COMES_HERE}`;

/**
 * Expected deliveries (domain ExpectedDelivery.ts): PO lines still to come, by the day the
 * office expects them, with the ETA kept apart from the line's due date and every change of it
 * recorded with who, when and a note.
 */
export class ExpectedDeliveries extends Context.Service<
  ExpectedDeliveries,
  {
    readonly list: (input: ListInput) => Effect.Effect<ReadonlyArray<ExpectedDelivery>>;
    readonly setEta: (input: {
      readonly poLineIds: ReadonlyArray<number>;
      readonly etaOn: IsoDate;
      readonly etaPart: EtaPart | null;
      readonly confirmed?: boolean;
      readonly note: string;
    }) => Effect.Effect<ReadonlyArray<ExpectedDelivery>, NotFound | InvalidState, CurrentUser>;
    readonly setDetails: (input: {
      readonly poLineId: number;
      readonly unloadSpot?: UnloadSpot | null;
      readonly unloadMachineCode?: string | null;
      readonly pallets?: number | null;
    }) => Effect.Effect<ExpectedDelivery, NotFound | InvalidState | UnknownReference, CurrentUser>;
    readonly changes: (poLineId: number) => Effect.Effect<ReadonlyArray<ExpectedDeliveryChange>>;
  }
>()("rl-one/purchasing/ExpectedDeliveries") {
  static readonly layer = Layer.effect(
    ExpectedDeliveries,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const list = Effect.fn("ExpectedDeliveries.list")(function* (input: ListInput) {
        const today = businessDate();
        const where = [
          ...(input.kinds !== undefined
            ? input.kinds.length === 0
              ? [sql`false`]
              : [sql`x.kind IN ${sql.in([...input.kinds])}`]
            : []),
          ...(input.supplierCode ? [sql`x."supplierCode" = ${input.supplierCode}`] : []),
          ...(input.to ? [sql`(x."etaOn" IS NULL OR x."etaOn"::date <= ${input.to}::date)`] : []),
          ...(input.ids ? [sql`x."poLineId" IN ${sql.in([...input.ids])}`] : []),
        ];
        // The customer and job a line is for, as the order book finds them: its sales order
        // line, else its job; the customer is that order's, else the PO's sales order's, else
        // the finished part's.
        return yield* sql`
          SELECT x.*,
                 CASE WHEN x."etaOn"::date < ${today}::date THEN 'late'
                      WHEN x."receivedQty" > 0 THEN 'part_received'
                      WHEN x.confirmed THEN 'confirmed'
                      ELSE 'not_confirmed' END AS status,
                 (x."etaOn"::date - x."dueOn"::date) AS "daysLate",
                 coalesce(x."etaOn"::date > x."jobRunOn"::date, false) AS "afterJobRun"
          FROM (
            SELECT l.id AS "poLineId", l.po_no AS "poNo", l.line_no AS "lineNo",
                   po.type AS "poType",
                   CASE WHEN pt.kind = 'board' THEN 'sheets'
                        WHEN pt.kind = 'roll' THEN 'rolls'
                        WHEN po.type = 'tooling' OR l.tooling_kind IS NOT NULL THEN 'tooling'
                        WHEN po.type IN ('stocked_product', 'back_to_back') THEN 'boxes'
                        ELSE 'other' END AS kind,
                   po.supplier_code AS "supplierCode", s.name AS "supplierName",
                   l.part_id AS "partId", pt.part_no AS "partNo", l.description,
                   CASE WHEN pt.kind = 'board' THEN pt.deckle_16ths
                        WHEN pt.kind = 'roll' THEN round(pt.roll_width_in * 16)::int END
                     AS "width16ths",
                   CASE WHEN pt.kind = 'board' THEN pt.chop_16ths END AS "length16ths",
                   CASE WHEN pt.kind = 'board' THEN bm.grade
                        WHEN pt.kind = 'roll' THEN nullif(pt.roll_grade, '') END AS "boardGrade",
                   (l.quantity - l.received_qty)::float8 AS "outstandingQty",
                   l.received_qty::float8 AS "receivedQty",
                   CASE WHEN l.in_sheets THEN 'sheets' ELSE l.unit_code END AS "unitCode",
                   ${sql.literal(
                     palletEstimateSql({
                       set: ["e.pallets", "pk.pallets"],
                       outstanding: "(l.quantity - l.received_qty)",
                       palletQty: "pv.pallet_qty",
                       isBoard: "pt.kind = 'board'",
                       stackHeight: "fl.stack_height",
                     }),
                   )} AS pallets,
                   (e.pallets IS NOT NULL OR pk.pallets IS NOT NULL) AS "palletsSet",
                   l.due_on::text AS "dueOn",
                   coalesce(e.eta_on, pk.trip_date, l.due_on)::text AS "etaOn",
                   e.eta_part AS "etaPart",
                   (e.eta_on IS NOT NULL) AS "etaSet",
                   coalesce(e.confirmed, false) AS confirmed,
                   (pk.trip_no IS NOT NULL) AS "ourPickup",
                   pk.trip_no AS "collectionTripNo",
                   lc.code AS "customerCode", lc.name AS "customerName",
                   lw.wo_no AS "worksOrderNo", ls.item_no AS "specNo",
                   ${sql.literal(boardLineItemNo("po"))} AS "itemNo",
                   l.sent_item_code AS "sentItemCode",
                   jr.run_on::text AS "jobRunOn", jm.machine_code AS "jobMachineCode",
                   e.unload_spot AS "unloadSpot", e.unload_machine_code AS "unloadMachineCode",
                   coalesce(ch.note, '') AS "lastNote", ch.changed_at AS "changedAt",
                   ch.by_name AS "changedByName", coalesce(ch.n, 0)::int AS "changeCount"
            FROM purchase_order_lines l
            JOIN purchase_orders po ON po.po_no = l.po_no
            JOIN suppliers s ON s.code = po.supplier_code
            LEFT JOIN parts pt ON pt.id = l.part_id
            LEFT JOIN materials bm ON bm.id = pt.material_id
            LEFT JOIN flutes fl ON fl.code = bm.flute_code
            LEFT JOIN spec_versions pv ON pt.kind = 'finished' AND pv.id = pt.spec_version_id
            LEFT JOIN po_line_etas e ON e.po_line_id = l.id
            ${sql.literal(PICKUP_TRIP)}
            LEFT JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
            LEFT JOIN works_orders lw ON lw.wo_no = l.works_order_no
            LEFT JOIN sales_order_lines wsol ON wsol.id = job_line_id(lw.sales_order_line_id, lw.split_from_wo_no)
            LEFT JOIN parts lp ON lp.id = coalesce(
              sol.part_id, lw.part_id, CASE WHEN pt.kind = 'finished' THEN pt.id END)
            LEFT JOIN sales_orders lso
              ON lso.order_no = coalesce(sol.order_no, wsol.order_no, po.sales_order_no)
            LEFT JOIN customers lc ON lc.code = coalesce(lso.customer_code, lp.customer_code)
            LEFT JOIN spec_versions lv ON lv.id = lp.spec_version_id
            LEFT JOIN specs ls ON ls.id = lv.spec_id
            -- When the job's work still to do on our machines is planned to start, and the
            -- machine of its first such step (past issuing material).
            LEFT JOIN LATERAL (
              SELECT min(o.planned_on) AS run_on FROM job_operations o
              WHERE o.wo_no = lw.wo_no AND o.completed_at IS NULL
                AND o.outside_process_code IS NULL
            ) jr ON true
            LEFT JOIN LATERAL (
              SELECT o.machine_code FROM job_operations o
              WHERE o.wo_no = lw.wo_no AND o.completed_at IS NULL
                AND o.outside_process_code IS NULL AND o.machine_code NOT IN ('ISM', 'BTS')
              ORDER BY o.seq LIMIT 1
            ) jm ON true
            LEFT JOIN LATERAL (
              SELECT c.note, c.changed_at,
                     said_by(coalesce(nullif(au.name, ''), au.email), c.via_ai) AS by_name,
                     count(*) OVER () AS n
              FROM po_line_eta_changes c
              LEFT JOIN auth_user au ON au.id = c.changed_by
              WHERE c.po_line_id = l.id
              ORDER BY c.changed_at DESC, c.id DESC
              LIMIT 1
            ) ch ON true
            WHERE ${sql.literal(STILL_TO_COME)}
              -- Lines asked for by name come either way: a supplier's new date for goods going
              -- straight to the customer is set from the PO chase list.
              AND ${input.ids ? sql`true` : sql.literal(COMES_HERE)}
          ) x
          WHERE ${sql.and(where)}
          ORDER BY x."etaOn" NULLS LAST,
                   CASE x."etaPart" WHEN 'am' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END,
                   x."supplierName", x."poNo", x."lineNo"
          LIMIT ${EXPECTED_DELIVERIES_LIMIT}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
      });

      /** Lines `ids` with their status, locked for the change; fails for one not still to come. */
      const lockStillToCome = (ids: ReadonlyArray<number>) =>
        Effect.gen(function* () {
          const rows = yield* sql`
            SELECT l.id,
                   CASE WHEN ${sql.literal(STILL_TO_COME)} THEN 'to_come' ELSE l.status END AS status
            FROM purchase_order_lines l
            WHERE l.id IN ${sql.in([...ids])}
            ORDER BY l.id
            FOR UPDATE OF l
          `.pipe(Effect.flatMap(decodeStates), Effect.orDie);
          const found = new Set(rows.map((r) => r.id));
          const missing = ids.find((id) => !found.has(id));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(missing) });
          }
          const done = rows.find((r) => r.status !== "to_come");
          if (done) {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(done.id),
              message: "that line is no longer expected: it has been received in full or closed",
            });
          }
        });

      /**
       * Of lines `ids`, those bought for an order that a move to `etaOn` makes later than before
       * and later than the order is due.
       */
      const newlyLate = (ids: ReadonlyArray<number>, etaOn: IsoDate) =>
        sql`
          SELECT l.id, so.order_no AS "orderNo", l.po_no AS "poNo"
          FROM purchase_order_lines l
          JOIN purchase_orders po ON po.po_no = l.po_no
          LEFT JOIN works_orders w ON w.wo_no = l.works_order_no
          LEFT JOIN sales_order_lines sol ON sol.id = coalesce(
            l.sales_order_line_id, job_line_id(w.sales_order_line_id, w.split_from_wo_no))
          JOIN sales_orders so ON so.order_no = coalesce(sol.order_no, po.sales_order_no)
          WHERE l.id IN ${sql.in([...ids])} AND so.status = 'open'
            AND ${sql.literal(EXPECTED_ON("l"))} IS DISTINCT FROM ${etaOn}::date
            AND coalesce(${sql.literal(EXPECTED_ON("l"))} < ${etaOn}::date, true)
            AND ${etaOn}::date > coalesce(sol.due_on, (
              SELECT min(ol.due_on) FROM sales_order_lines ol
              WHERE ol.order_no = so.order_no AND ol.status = 'open'))
        `.pipe(Effect.flatMap(decodeLate), Effect.orDie);

      /** Tells whoever watches the orders that goods for them come after the orders are due. */
      const tellOfLateGoods = (late: ReadonlyArray<typeof LateGoods.Type>) =>
        Effect.forEach(
          new Map(late.map((l) => [`${l.orderNo} ${l.poNo}`, l])).values(),
          (l) =>
            sql`SELECT note_order_change(${l.orderNo}::int, 'goods_late', 'purchaseOrder', ${String(l.poNo)})`.pipe(
              Effect.orDie,
            ),
          { discard: true },
        );

      const setEta = Effect.fn("ExpectedDeliveries.setEta")(function* (input: {
        readonly poLineIds: ReadonlyArray<number>;
        readonly etaOn: IsoDate;
        readonly etaPart: EtaPart | null;
        readonly confirmed?: boolean;
        readonly note: string;
      }) {
        const by = yield* actorId;
        const ids = [...new Set(input.poLineIds)];
        const note = input.note.trim();
        const confirmed = input.confirmed ?? null;
        yield* Effect.gen(function* () {
          yield* lockStillToCome(ids);
          const late = yield* newlyLate(ids, input.etaOn);
          // What each line was expected on before (the ETA set, else its trip day, else its
          // due date), recorded with the change, then the new ETA.
          yield* sql`
            WITH cur AS (
              SELECT l.id, coalesce(e.eta_on, pk.trip_date, l.due_on) AS from_on,
                     e.eta_part AS from_part, coalesce(e.confirmed, false) AS confirmed
              FROM purchase_order_lines l
              LEFT JOIN po_line_etas e ON e.po_line_id = l.id
              ${sql.literal(PICKUP_TRIP)}
              WHERE l.id IN ${sql.in(ids)}
            ), logged AS (
              INSERT INTO po_line_eta_changes
                (po_line_id, from_on, from_part, to_on, to_part, confirmed, note, changed_by)
              SELECT id, from_on, from_part, ${input.etaOn}::date, ${input.etaPart}::text,
                     coalesce(${confirmed}::boolean, confirmed), ${note}, ${by}
              FROM cur
              WHERE from_on IS DISTINCT FROM ${input.etaOn}::date
                 OR from_part IS DISTINCT FROM ${input.etaPart}::text
                 OR confirmed IS DISTINCT FROM coalesce(${confirmed}::boolean, confirmed)
                 OR ${note} <> ''
            )
            INSERT INTO po_line_etas (po_line_id, eta_on, eta_part, confirmed, updated_by)
            SELECT id, ${input.etaOn}::date, ${input.etaPart}::text,
                   coalesce(${confirmed}::boolean, confirmed), ${by}
            FROM cur
            ON CONFLICT (po_line_id) DO UPDATE SET
              eta_on = EXCLUDED.eta_on, eta_part = EXCLUDED.eta_part,
              confirmed = EXCLUDED.confirmed, updated_by = EXCLUDED.updated_by,
              updated_at = now()
          `.pipe(Effect.orDie, tellingLateArrivals(sql, ids));
          yield* tellOfLateGoods(late);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* list({ ids });
      });

      const setDetails = Effect.fn("ExpectedDeliveries.setDetails")(function* (input: {
        readonly poLineId: number;
        readonly unloadSpot?: UnloadSpot | null;
        readonly unloadMachineCode?: string | null;
        readonly pallets?: number | null;
      }) {
        const by = yield* actorId;
        yield* Effect.gen(function* () {
          yield* lockStillToCome([input.poLineId]);
          const [current] = yield* sql`
            SELECT 'to_come' AS status, e.unload_spot AS "unloadSpot",
                   e.unload_machine_code AS "unloadMachineCode"
            FROM purchase_order_lines l
            LEFT JOIN po_line_etas e ON e.po_line_id = l.id
            WHERE l.id = ${input.poLineId}
          `.pipe(Effect.flatMap(decodeDetails), Effect.orDie);
          const spot =
            input.unloadSpot !== undefined ? input.unloadSpot : (current?.unloadSpot ?? null);
          const machine =
            spot === "machine"
              ? input.unloadMachineCode !== undefined
                ? input.unloadMachineCode
                : (current?.unloadMachineCode ?? null)
              : null;
          if (spot === "machine" && !machine) {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(input.poLineId),
              message: "pick the machine it goes straight to",
            });
          }
          if (machine) {
            const known = yield* sql`SELECT 1 FROM machines WHERE code = ${machine}`.pipe(
              Effect.orDie,
            );
            if (known.length === 0) {
              return yield* new UnknownReference({ field: "unloadMachineCode", value: machine });
            }
          }
          const setPallets = input.pallets !== undefined;
          yield* sql`
            INSERT INTO po_line_etas (po_line_id, unload_spot, unload_machine_code, pallets,
                                      updated_by)
            VALUES (${input.poLineId}, ${spot}, ${machine},
                    ${input.pallets ?? null}, ${by})
            ON CONFLICT (po_line_id) DO UPDATE SET
              unload_spot = EXCLUDED.unload_spot,
              unload_machine_code = EXCLUDED.unload_machine_code,
              pallets = CASE WHEN ${setPallets}::boolean THEN EXCLUDED.pallets
                             ELSE po_line_etas.pallets END,
              updated_by = EXCLUDED.updated_by, updated_at = now()
          `.pipe(Effect.orDie);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        const [row] = yield* list({ ids: [input.poLineId] });
        if (!row) {
          return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(input.poLineId) });
        }
        return row;
      });

      const changes = Effect.fn("ExpectedDeliveries.changes")(function* (poLineId: number) {
        return yield* sql`
          SELECT c.id, c.from_on::text AS "fromOn", c.from_part AS "fromPart",
                 c.to_on::text AS "toOn", c.to_part AS "toPart", c.confirmed, c.note,
                 c.changed_at AS "changedAt",
                 said_by(coalesce(nullif(au.name, ''), au.email), c.via_ai) AS "changedByName"
          FROM po_line_eta_changes c
          LEFT JOIN auth_user au ON au.id = c.changed_by
          WHERE c.po_line_id = ${poLineId}
          ORDER BY c.changed_at DESC, c.id DESC
        `.pipe(Effect.flatMap(decodeChanges), Effect.orDie);
      });

      return ExpectedDeliveries.of({ list, setEta, setDetails, changes });
    }),
  );
}
