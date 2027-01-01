import {
  BUSINESS_TIME_ZONE,
  businessDate,
  type CreateStatusLinkInput,
  type CurrentUser,
  InvalidState,
  IsoDate,
  NotFound,
  OrderStatusCallOff,
  OrderStatusLine,
  OrderStatusOrder,
  OrderStatusProof,
  OrderStatusShipment,
  OrderStatusView,
  PositiveInt,
  ProofContentType,
  SalesOrderStatus,
  StatusLink,
  StatusLinkCreated,
  StatusLinkInvalid,
  type StatusLinkScope,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readBytes } from "../files/FileStorage.ts";
import { addDays, type CalendarView, ProductionCalendar } from "../production/Calendar.ts";
import { IN_HOUSE, LINE_DUE_BACK } from "../production/outworkSql.ts";
import { CALL_OFF_DESPATCHED } from "../sales/CallOffRepo.ts";
import { REST_JOB, REST_PO } from "../sales/lineRest.ts";
import { actorId } from "../shared/Actor.ts";
import { AT_CUSTOMER_LOCATION } from "../shared/customerLocations.ts";
import { FREE_STOCK_READY } from "../shared/freeStock.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { LINE_STAGE_JOINS } from "../summaries/lineStageSql.ts";
import { IS_DRIVERS_RECEIPT } from "../transport/DeliveryRecords.ts";
import { describeLine, latest, plannedReadyOn } from "./progress.ts";
import { hashToken, isTokenShaped, newToken, TOKEN_HINT_LENGTH } from "./token.ts";

/** Days of dated calendar rows read past the last planned day; further out, the week alone. */
const LOOK_AHEAD = 240;

/** The most orders a customer-wide link lists. */
const MAX_ORDERS = 200;

/** A link with its state and the names of who created and revoked it (`sl`). */
const linkSelect = `
  SELECT sl.id, sl.customer_code AS "customerCode", sl.order_no AS "orderNo",
         coalesce(so.customer_po, '') AS "customerPo",
         sl.token_hint AS "tokenHint", sl.expires_on::text AS "expiresOn",
         CASE WHEN sl.revoked_at IS NOT NULL THEN 'revoked'
              WHEN sl.expires_on < current_date THEN 'expired'
              ELSE 'active' END AS state,
         sl.created_at AS "createdAt",
         coalesce(nullif(cu.name, ''), cu.email) AS "createdBy",
         sl.revoked_at AS "revokedAt",
         coalesce(nullif(ru.name, ''), ru.email) AS "revokedBy",
         sl.last_viewed_at AS "lastViewedAt", sl.view_count AS "viewCount",
         sl.allow_requests AS "allowRequests"
  FROM status_links sl
  LEFT JOIN sales_orders so ON so.order_no = sl.order_no
  LEFT JOIN auth_user cu ON cu.id = sl.created_by
  LEFT JOIN auth_user ru ON ru.id = sl.revoked_by`;

const decodeLinks = Schema.decodeUnknownEffect(Schema.Array(StatusLink));
const decodeOrderRef = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String, status: SalesOrderStatus })),
);
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeReplaceable = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      customerCode: Schema.String,
      orderNo: Schema.NullOr(Schema.Int),
      expiresOn: Schema.NullOr(Schema.String),
      allowRequests: Schema.Boolean,
      state: Schema.String,
      orderStatus: Schema.NullOr(SalesOrderStatus),
    }),
  ),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeGrant = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      customerCode: Schema.String,
      orderNo: Schema.NullOr(Schema.Int),
      allowRequests: Schema.Boolean,
    }),
  ),
);

const LineRow = Schema.Struct({
  lineNo: Schema.Int,
  description: Schema.String,
  customerPartNo: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  status: SalesOrderStatus,
  dueOn: IsoDate,
  jobStatus: Schema.NullOr(Schema.String),
  boughtIn: Schema.Boolean,
  started: Schema.Boolean,
  waitingForMaterials: Schema.Boolean,
  moreComing: Schema.Boolean,
  lastOp: Schema.NullOr(
    Schema.Struct({
      machineCode: Schema.String,
      plannedOn: Schema.NullOr(IsoDate),
      machineHours: Schema.Number,
    }),
  ),
  /** When a supplier's work for it is due back; null with none on order. */
  dueBackOn: Schema.NullOr(IsoDate),
  stockOnHand: Schema.Number,
  callOffs: Schema.Array(
    Schema.Struct({
      seq: PositiveInt,
      dueOn: IsoDate,
      quantity: Schema.Number,
      reference: Schema.String,
      despatchedQty: Schema.Number,
    }),
  ),
  shipments: Schema.Array(OrderStatusShipment),
});
const OrderRow = Schema.Struct({
  orderNo: Schema.Int,
  customerPo: Schema.String,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  lines: Schema.Unknown,
});
const decodeProof = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      contentType: ProofContentType,
      storageKey: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Schema.Uint8Array),
    }),
  ),
);
const decodeOrders = Schema.decodeUnknownEffect(Schema.Array(OrderRow));
const decodeLines = decodeJsonRows(LineRow);

/**
 * Order line `l` (item `p` at version `v`, job `wo`) is goods we buy, not make: a bought-in
 * item, a product with no item of its own and no job, or one whose whole quantity a PO buys.
 */
const BOUGHT_IN = `(coalesce(v.bought_in, false)
  OR (p.spec_version_id IS NULL AND wo.wo_no IS NULL)
  OR EXISTS (SELECT 1 FROM purchase_order_lines bl JOIN purchase_orders bo ON bo.po_no = bl.po_no
             WHERE bo.type = 'back_to_back' AND bl.status <> 'cancelled'
               AND (bl.works_order_no = wo.wo_no OR bl.sales_order_line_id = l.id)))`;

/** Our driver's record `sd` says the customer took the goods: all, short or damaged. */
const TAKEN = "sd.outcome <> 'refused'";

/**
 * Uploaded proof `sp` may be opened by the customer: staff said so, and it is not our driver's
 * own receipt, which has the photo and the driver's note.
 */
const SHOWN_SCAN = `sp.customer_may_see AND NOT (${IS_DRIVERS_RECEIPT("sp")})`;

/**
 * The order-status page's query: each order's lines that are not cancelled, with what the
 * progress and ETA rules need. It selects nothing priced, no notes and no staff names.
 */
const linesJson = jsonRows(
  `SELECT l.line_no AS "lineNo",
          coalesce(nullif(l.description, ''), nullif(p.description, ''), '') AS description,
          coalesce(v.customer_ref, '') AS "customerPartNo",
          l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
          l.status, l.due_on::text AS "dueOn", wo.status AS "jobStatus",
          ${BOUGHT_IN} AS "boughtIn",
          coalesce(work.started, false) AS started,
          coalesce(work.missing, false) AS "waitingForMaterials",
          (SELECT json_build_object(
                    'machineCode', o.machine_code, 'plannedOn', o.planned_on::text,
                    'machineHours', (o.setup_minutes / 60.0
                      + CASE WHEN o.run_speed > 0 THEN o.planned_qty / o.run_speed
                             ELSE 0 END)::float8)
           FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
           WHERE o.wo_no = wo.wo_no AND ${IN_HOUSE} ORDER BY o.seq DESC LIMIT 1) AS "lastOp",
          (${REST_JOB("l")} IS NOT NULL OR ${REST_PO("l")} IS NOT NULL
           OR ${LINE_DUE_BACK} IS NOT NULL) AS "moreComing",
          ${LINE_DUE_BACK}::text AS "dueBackOn",
          CASE WHEN wo.wo_no IS NOT NULL
               THEN coalesce((SELECT sum(pa.quantity) FROM pallets pa
                              WHERE pa.works_order_no = wo.wo_no AND pa.part_id = l.part_id
                                AND pa.quantity > 0 AND NOT ${AT_CUSTOMER_LOCATION("pa")}), 0)
               ELSE ${FREE_STOCK_READY("l")}
          END::float8 AS "stockOnHand",
          ${jsonRows(
            `SELECT co.seq, co.due_on::text AS "dueOn", co.quantity::float8 AS quantity,
                    co.reference, ${CALL_OFF_DESPATCHED}::float8 AS "despatchedQty"
             FROM sales_order_call_offs co WHERE co.sales_order_line_id = l.id`,
            "x.seq",
          )} AS "callOffs",
          ${jsonRows(
            `SELECT dn.despatch_no AS "despatchNo", dn.despatch_date::text AS date,
                    sum(dl.quantity)::float8 AS quantity,
                    (sd.captured_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date::text
                      AS "deliveredOn",
                    sd.receiver_name AS "receivedBy",
                    (EXISTS (SELECT 1 FROM delivery_customer_copies cc
                             WHERE cc.despatch_no = sd.despatch_no)
                     OR EXISTS (SELECT 1 FROM despatch_proofs sp
                                WHERE sp.despatch_no = dn.despatch_no AND ${SHOWN_SCAN}))
                      AS "hasProof",
                    CASE WHEN dn.delivery_method = 'carrier' THEN dn.haulier ELSE '' END
                      AS carrier,
                    CASE WHEN dn.delivery_method = 'carrier' THEN dn.pro_number ELSE '' END
                      AS "proNumber"
             FROM despatch_lines dl
             JOIN despatch_notes dn ON dn.despatch_no = dl.despatch_no
             LEFT JOIN stop_deliveries sd ON sd.despatch_no = dn.despatch_no AND ${TAKEN}
             WHERE dl.sales_order_line_id = l.id AND dn.status = 'confirmed'
             GROUP BY dn.despatch_no, sd.despatch_no`,
            `x.date, x."despatchNo"`,
          )} AS shipments
   FROM sales_order_lines l
   JOIN parts p ON p.id = l.part_id
   LEFT JOIN spec_versions v ON v.id = p.spec_version_id
   LEFT JOIN works_orders wo ON wo.sales_order_line_id = l.id AND wo.status <> 'cancelled'
   ${LINE_STAGE_JOINS}
   WHERE l.order_no = so.order_no AND l.status <> 'cancelled'`,
  `x."lineNo"`,
);

const invalid = new StatusLinkInvalid();

/** Order-status links: staff manage them; the token opens the customer's read-only page. */
export class StatusLinkRepo extends Context.Service<
  StatusLinkRepo,
  {
    readonly list: (
      scope: StatusLinkScope,
    ) => Effect.Effect<ReadonlyArray<StatusLink>, ValidationFailed>;
    readonly create: (
      input: CreateStatusLinkInput,
    ) => Effect.Effect<StatusLinkCreated, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly revoke: (id: number) => Effect.Effect<StatusLink, NotFound, CurrentUser>;
    /** Revokes an active link and creates its successor (same scope and expiry) together. */
    readonly replace: (
      id: number,
    ) => Effect.Effect<StatusLinkCreated, NotFound | InvalidState, CurrentUser>;
    /** The customer's page for `token`; one neutral error for any token that doesn't open it. */
    readonly view: (token: string) => Effect.Effect<OrderStatusView, StatusLinkInvalid>;
    /** The customer's copy of a signed delivery on one of the link's orders. */
    readonly proof: (
      token: string,
      despatchNo: number,
    ) => Effect.Effect<OrderStatusProof, StatusLinkInvalid>;
    /** Counts one view of the link; nothing for a token that doesn't open a page. */
    readonly countView: (token: string) => Effect.Effect<void>;
  }
>()("rl-one/status-links/StatusLinkRepo") {
  static readonly layer = Layer.effect(
    StatusLinkRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;

      const one = (id: number) =>
        sql`${sql.literal(linkSelect)} WHERE sl.id = ${id}`.pipe(
          Effect.flatMap(decodeLinks),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      const checkScope = (scope: StatusLinkScope) =>
        (scope.orderNo === undefined) === (scope.customerCode === undefined)
          ? Effect.fail(
              new ValidationFailed({ message: "Give either an order number or a customer code" }),
            )
          : Effect.void;

      /** A new link with a fresh token; the token is returned here and never stored. */
      const insert = Effect.fn("StatusLinkRepo.insert")(function* (link: {
        readonly customerCode: string;
        readonly orderNo: number | null;
        readonly expiresOn: string | null;
        readonly allowRequests: boolean;
      }) {
        const by = yield* actorId;
        const token = newToken();
        const tokenHash = yield* hashToken(token);
        const [row] = yield* sql`
          INSERT INTO status_links (token_hash, token_hint, customer_code, order_no, expires_on,
                                    created_by, allow_requests)
          VALUES (${tokenHash}, ${token.slice(0, TOKEN_HINT_LENGTH)}, ${link.customerCode},
                  ${link.orderNo}, ${link.expiresOn}, ${by}, ${link.allowRequests})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const created = yield* one(row!.id);
        return new StatusLinkCreated({ link: created!, token });
      });

      const list = Effect.fn("StatusLinkRepo.list")(function* (scope: StatusLinkScope) {
        yield* checkScope(scope);
        const where =
          scope.orderNo !== undefined
            ? sql`sl.order_no = ${scope.orderNo}`
            : sql`sl.customer_code = ${scope.customerCode!} AND sl.order_no IS NULL`;
        return yield* sql`
          ${sql.literal(linkSelect)} WHERE ${where} ORDER BY sl.created_at DESC, sl.id DESC
        `.pipe(Effect.flatMap(decodeLinks), Effect.orDie);
      });

      const create = Effect.fn("StatusLinkRepo.create")(function* (input: CreateStatusLinkInput) {
        yield* checkScope(input);
        if (input.expiresOn !== undefined && input.expiresOn < businessDate()) {
          return yield* new ValidationFailed({ message: "The expiry date has passed" });
        }
        if (input.allowRequests === true && input.orderNo !== undefined) {
          return yield* new ValidationFailed({
            message: "Only a customer's link can take quote and order requests",
          });
        }
        let customerCode: string;
        if (input.orderNo !== undefined) {
          const [order] = yield* sql`
            SELECT customer_code AS "customerCode", status FROM sales_orders
            WHERE order_no = ${input.orderNo}
          `.pipe(Effect.flatMap(decodeOrderRef), Effect.orDie);
          if (!order) {
            return yield* new NotFound({ entity: "SalesOrder", key: String(input.orderNo) });
          }
          if (order.status === "cancelled") {
            return yield* new InvalidState({
              entity: "SalesOrder",
              key: String(input.orderNo),
              message: "the order is cancelled",
            });
          }
          customerCode = order.customerCode;
        } else {
          const [customer] = yield* sql`
            SELECT code FROM customers WHERE code = ${input.customerCode!}
          `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
          if (!customer) {
            return yield* new NotFound({ entity: "Customer", key: input.customerCode! });
          }
          customerCode = customer.code;
        }

        return yield* insert({
          customerCode,
          orderNo: input.orderNo ?? null,
          expiresOn: input.expiresOn ?? null,
          allowRequests: input.allowRequests ?? false,
        });
      });

      const replace = Effect.fn("StatusLinkRepo.replace")(function* (id: number) {
        const by = yield* actorId;
        return yield* Effect.gen(function* () {
          // The old link is locked, so two people replacing it at once make one new link.
          const [old] = yield* sql`
            SELECT sl.customer_code AS "customerCode", sl.order_no AS "orderNo",
                   sl.expires_on::text AS "expiresOn", sl.allow_requests AS "allowRequests",
                   CASE WHEN sl.revoked_at IS NOT NULL THEN 'revoked'
                        WHEN sl.expires_on < current_date THEN 'expired'
                        ELSE 'active' END AS state,
                   so.status AS "orderStatus"
            FROM status_links sl
            LEFT JOIN sales_orders so ON so.order_no = sl.order_no
            WHERE sl.id = ${id}
            FOR UPDATE OF sl
          `.pipe(Effect.flatMap(decodeReplaceable), Effect.orDie);
          if (!old) return yield* new NotFound({ entity: "StatusLink", key: String(id) });
          if (old.state !== "active") {
            return yield* new InvalidState({
              entity: "StatusLink",
              key: String(id),
              message: `link is already ${old.state}`,
            });
          }
          if (old.orderStatus === "cancelled") {
            return yield* new InvalidState({
              entity: "SalesOrder",
              key: String(old.orderNo),
              message: "order is cancelled",
            });
          }
          yield* sql`
            UPDATE status_links SET revoked_at = now(), revoked_by = ${by} WHERE id = ${id}
          `.pipe(Effect.orDie);
          return yield* insert(old);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const revoke = Effect.fn("StatusLinkRepo.revoke")(function* (id: number) {
        const by = yield* actorId;
        yield* sql`
          UPDATE status_links SET revoked_at = now(), revoked_by = ${by}
          WHERE id = ${id} AND revoked_at IS NULL
        `.pipe(Effect.orDie);
        const link = yield* one(id);
        if (!link) return yield* new NotFound({ entity: "StatusLink", key: String(id) });
        return link;
      });

      /** The link still opens its page: neither revoked nor past its last day. */
      const opens = sql.literal(
        "revoked_at IS NULL AND (expires_on IS NULL OR expires_on >= current_date)",
      );

      const countView = Effect.fn("StatusLinkRepo.countView")(function* (token: string) {
        if (!isTokenShaped(token)) return;
        const tokenHash = yield* hashToken(token);
        yield* sql`
          UPDATE status_links SET last_viewed_at = now(), view_count = view_count + 1
          WHERE token_hash = ${tokenHash} AND ${opens}
        `.pipe(Effect.orDie);
      });

      /** What `token` opens, and the orders `so` it shows. */
      const grantOf = Effect.fn("StatusLinkRepo.grantOf")(function* (token: string) {
        if (!isTokenShaped(token)) return yield* invalid;
        const tokenHash = yield* hashToken(token);
        // A revoked or expired link matches nothing, exactly like an unknown one.
        const [grant] = yield* sql`
          SELECT customer_code AS "customerCode", order_no AS "orderNo",
                 allow_requests AS "allowRequests"
          FROM status_links WHERE token_hash = ${tokenHash} AND ${opens}
        `.pipe(Effect.flatMap(decodeGrant), Effect.orDie);
        if (!grant) return yield* invalid;

        // Every order is also filtered by the link's customer, so a link can only ever read
        // its own customer's orders.
        const where =
          grant.orderNo !== null
            ? sql`so.customer_code = ${grant.customerCode} AND so.order_no = ${grant.orderNo}`
            : sql`so.customer_code = ${grant.customerCode} AND so.status = 'open'`;
        return { grant, where };
      });

      const proof = Effect.fn("StatusLinkRepo.proof")(function* (
        token: string,
        despatchNo: number,
      ) {
        const { where } = yield* grantOf(token);
        // Our driver's delivery comes first: the customer's copy of it, never the receipt kept
        // for staff. A scan is only read when staff let the customer see it.
        const [file] = yield* sql`
          SELECT f."contentType", f."storageKey", f.content
          FROM (
            SELECT 1 AS place, cc.despatch_no, 'image/jpeg' AS "contentType",
                   cc.storage_key AS "storageKey", cc.content
            FROM delivery_customer_copies cc
            JOIN stop_deliveries sd ON sd.despatch_no = cc.despatch_no AND ${sql.literal(TAKEN)}
            UNION ALL
            SELECT 2, sp.despatch_no, sp.content_type, sp.storage_key, sp.content
            FROM despatch_proofs sp WHERE ${sql.literal(SHOWN_SCAN)}
          ) f
          JOIN despatch_notes dn ON dn.despatch_no = f.despatch_no AND dn.status = 'confirmed'
          WHERE f.despatch_no = ${despatchNo} AND EXISTS (
            SELECT 1 FROM despatch_lines dl
            JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
            JOIN sales_orders so ON so.order_no = l.order_no
            WHERE dl.despatch_no = f.despatch_no AND l.status <> 'cancelled' AND ${where})
          ORDER BY f.place
          LIMIT 1
        `.pipe(Effect.flatMap(decodeProof), Effect.orDie);
        const data = file ? yield* readBytes(file) : undefined;
        return file && data
          ? new OrderStatusProof({ contentType: file.contentType, data })
          : yield* invalid;
      });

      const view = Effect.fn("StatusLinkRepo.view")(function* (token: string) {
        const { grant, where } = yield* grantOf(token);
        const rows = yield* sql`
          SELECT so.order_no AS "orderNo", so.customer_po AS "customerPo",
                 so.order_date::text AS "orderDate", so.status,
                 ${sql.literal(linesJson)} AS lines
          FROM sales_orders so
          WHERE ${where}
          ORDER BY so.order_no DESC
          LIMIT ${MAX_ORDERS}
        `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);

        const today = businessDate();
        const decoded = [];
        for (const row of rows) decoded.push({ ...row, lines: yield* decodeLines(row.lines) });

        // When each planned job should be ready, on its machine's working calendar.
        const planned = decoded
          .flatMap((row) => row.lines)
          .flatMap((l) => (l.lastOp?.plannedOn ? [{ ...l.lastOp, day: l.lastOp.plannedOn }] : []));
        const days = planned.map((op) => op.day).sort();
        const first = days[0];
        const last = days[days.length - 1];
        const machines = [...new Set(planned.map((op) => op.machineCode))];
        const [view, { bufferDays }] = yield* Effect.all(
          [
            first !== undefined && last !== undefined
              ? calendar.view(machines, first, addDays(last, LOOK_AHEAD))
              : Effect.succeed<CalendarView | null>(null),
            calendar.settings(),
          ],
          { concurrency: "unbounded" },
        );

        const orders: Array<OrderStatusOrder> = [];
        for (const row of decoded) {
          orders.push(
            new OrderStatusOrder({
              orderNo: row.orderNo,
              customerPo: row.customerPo,
              orderDate: row.orderDate,
              status: row.status,
              lines: row.lines.map((l) => {
                const op = l.lastOp;
                const runOn =
                  view !== null && op !== null && op.plannedOn !== null
                    ? plannedReadyOn(view, { ...op, plannedOn: op.plannedOn }, bufferDays)
                    : null;
                const readyOn = latest(runOn, l.dueBackOn);
                const { progress, eta, callOffs } = describeLine(
                  { ...l, readyOn, planned: op?.plannedOn != null },
                  today,
                );
                return new OrderStatusLine({
                  lineNo: l.lineNo,
                  description: l.description,
                  customerPartNo: l.customerPartNo,
                  quantity: l.quantity,
                  despatchedQty: l.despatchedQty,
                  progress,
                  eta,
                  callOffs: callOffs.map((c) => new OrderStatusCallOff(c)),
                  shipments: l.shipments,
                });
              }),
            }),
          );
        }
        // An order link whose order has gone (it can't be deleted today) opens nothing.
        if (grant.orderNo !== null && orders.length === 0) return yield* invalid;
        return new OrderStatusView({
          scope: grant.orderNo !== null ? "order" : "customer",
          orders,
          requests: grant.allowRequests,
          asOf: today,
        });
      });

      return StatusLinkRepo.of({ list, create, revoke, replace, view, proof, countView });
    }),
  );
}
