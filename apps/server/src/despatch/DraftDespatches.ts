import {
  CarrierDefaults,
  type ConfirmDraftDespatchPayload,
  type CreateDespatchPayload,
  type CreateDraftDespatchPayload,
  type CurrentUser,
  carrierDefaultsFor,
  DeliveryMethod,
  DeliveryWindow,
  DespatchAddress,
  type DespatchDetail,
  DraftDespatch,
  DraftDespatchLine,
  DraftDespatchSummary,
  type DraftPick,
  type InsufficientStock,
  InvalidState,
  isWholeEnough,
  type ListDraftDespatchesPayload,
  NotFound,
  type OrderLinePallets,
  OverShipment,
  PalletGroup,
  PrintedAddress,
  partBoxText,
  ShippingRules,
  shippingRulesFor,
  takePallets,
  ValidationFailed,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { nextDueOn, outstandingDeliveries, shipmentDueOn } from "../sales/deliveries.ts";
import { REST_JOB, REST_PO } from "../sales/lineRest.ts";
import { actorId } from "../shared/Actor.ts";
import { BILLED_AHEAD_LEFT } from "../shared/BilledAhead.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { DROP_SHIP_PO, DROP_SHIP_SUPPLY } from "../shared/freeStock.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { orderInstructionsSql } from "../shared/orderInstructions.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { appointmentFor, blindOf, boardPlan } from "../transport/boardMarks.ts";
import { cents, DespatchService, maxQuantityFor } from "./DespatchService.ts";
import { fillCustomerPo } from "./fillCustomerPo.ts";
import { lastCarrierFor } from "./lastCarrierSql.ts";
import { notOpenMessage } from "./notOpenMessage.ts";
import { groupedPallets, linePalletsProblem, totalPalletsProblem } from "./palletGroups.ts";

/** A draft's summary columns over `dd` (draft_despatches) and `c` (its customer). */
const SUMMARY_COLUMNS = `
  dd.draft_no AS "draftNo", dd.status, dd.customer_code AS "customerCode",
  c.name AS "customerName", dd.delivery_address_id AS "deliveryAddressId",
  coalesce(nullif(btrim(da.name), ''), CASE WHEN da.id IS NULL THEN '' ELSE 'Address ' || da.number END)
    AS "deliverTo",
  dd.despatch_date::text AS "despatchDate",
  coalesce((SELECT sum(quantity) FROM draft_despatch_lines WHERE draft_no = dd.draft_no), 0)::float8
    AS "totalQuantity",
  (SELECT count(*) FROM draft_despatch_lines WHERE draft_no = dd.draft_no)::int AS "lineCount",
  dd.pallet_count AS "palletCount", dd.trip_no AS "tripNo", dd.despatch_no AS "despatchNo",
  u.name AS "createdBy", dd.created_at AS "createdAt",
  dd.printed_at AS "printedAt", pu.name AS "printedBy"`;

const SUMMARY_FROM = `
  draft_despatches dd
  JOIN customers c ON c.code = dd.customer_code
  LEFT JOIN delivery_addresses da ON da.id = dd.delivery_address_id
  LEFT JOIN auth_user u ON u.id = dd.created_by
  LEFT JOIN auth_user pu ON pu.id = dd.printed_by`;

const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(DraftDespatchSummary));
const decodeHeads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...DraftDespatchSummary.fields,
      moveOrdersToAddress: Schema.Boolean,
      narrative: Schema.String,
      haulier: Schema.String,
      blind: Schema.Boolean,
      deliveryTerms: DraftDespatch.fields.deliveryTerms,
      carrierDetails: DraftDespatch.fields.carrierDetails,
      grossWeight: Schema.NullOr(Schema.Number),
      netWeight: Schema.NullOr(Schema.Number),
      volume: Schema.NullOr(Schema.Number),
      palletGroups: Schema.Array(PalletGroup),
      driverNote: Schema.String,
      usualWindow: DeliveryWindow,
      notifyBeforeShipping: Schema.Boolean,
      invoiceBeforeShipping: Schema.Boolean,
      cancelReason: Schema.String,
      closedAt: Schema.NullOr(Schema.Date),
      deliveryAddress: Schema.NullOr(DespatchAddress),
      invoiceAddress: PrintedAddress,
      deliveryInstructions: Schema.String,
      orderInstructions: DraftDespatch.fields.orderInstructions,
    }),
  ),
);
const PrintedPick = Schema.Struct({
  salesOrderLineId: Schema.Int,
  palletId: Schema.Int,
  quantity: Schema.Number,
});
const decodePrintedPicks = Schema.decodeUnknownEffect(Schema.Array(PrintedPick));

const { picks: _picks, ...DraftLineFields } = DraftDespatchLine.fields;
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(DraftLineFields)));
/**
 * The pallets to pick each line from (`takePallets`), line by line as a BOL takes them: what one
 * line takes is not offered to the next. `inStock` is what the lines above leave it. The pallets
 * its pick list was printed with come first (`printed`). In walking order.
 */
const picksFor = (
  lines: ReadonlyArray<{ readonly salesOrderLineId: number; readonly quantity: number }>,
  pickable: ReadonlyArray<OrderLinePallets>,
  printed: ReadonlyArray<typeof PrintedPick.Type>,
): ReadonlyArray<{ readonly picks: ReadonlyArray<DraftPick>; readonly inStock: number }> => {
  const taken = new Map<number, number>();
  return lines.map((line) => {
    const pallets =
      pickable.find((p) => p.salesOrderLineId === line.salesOrderLineId)?.pallets ?? [];
    const inStock = pallets.reduce(
      (sum, p) => sum + cents(p.quantity) - cents(taken.get(p.palletId) ?? 0),
      0,
    );
    const picks = takePallets(pallets, line.quantity, {
      chosen: printed.filter((p) => p.salesOrderLineId === line.salesOrderLineId),
      taken,
    });
    for (const p of picks) {
      taken.set(p.palletId, (cents(taken.get(p.palletId) ?? 0) + cents(p.quantity)) / 100);
    }
    const palletOf = (id: number) => pallets.find((p) => p.palletId === id)!;
    return {
      picks: picks
        .map((p) => ({ ...p, locationCode: palletOf(p.palletId).locationCode }))
        .sort((a, b) => palletOf(a.palletId).walk - palletOf(b.palletId).walk),
      inStock: inStock / 100,
    };
  });
};

const DraftLineRow = Schema.Struct({
  salesOrderLineId: Schema.Int,
  callOffId: Schema.NullOr(Schema.Int),
  callOffNamed: Schema.Boolean,
  quantity: Schema.Number,
  palletCount: Schema.NullOr(Schema.Int),
  palletGroups: Schema.Array(PalletGroup),
  completeLine: Schema.Boolean,
  dropShip: Schema.Boolean,
});
const decodeDraftLines = Schema.decodeUnknownEffect(Schema.Array(DraftLineRow));

const OrderLineRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: Schema.String,
  customerPo: Schema.String,
  status: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  exactQty: Schema.Boolean,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  dropShipPoNo: Schema.NullOr(Schema.Int),
});
const decodeOrderLines = Schema.decodeUnknownEffect(Schema.Array(OrderLineRow));

const decodeCustomers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      code: Schema.String,
      creditStatus: Schema.String,
      deliveryMethod: DeliveryMethod,
      ...CarrierDefaults.fields,
      ...ShippingRules.fields,
    }),
  ),
);
const decodeAddresses = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      customerCode: Schema.String,
      name: Schema.String,
      alwaysBlind: Schema.Boolean,
      ...CarrierDefaults.fields,
      ...ShippingRules.fields,
    }),
  ),
);
const decodeStatus = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      despatchNo: Schema.NullOr(Schema.Int),
      idempotencyKey: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeTaken = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      draftNo: Schema.Int,
      salesOrderLineId: Schema.Int,
      callOffId: Schema.NullOr(Schema.Int),
      callOffNamed: Schema.Boolean,
    }),
  ),
);
const decodeIds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, lineId: Schema.Int })),
);
const decodeSettings = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);
const decodeTrips = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);

/**
 * Draft despatch notes (OrderlineBOX PCKt027 Draft Despatch, PCKt028 Confirm Draft Despatch):
 * a despatch prepared for the warehouse to pick and load, printed, then confirmed as the real
 * despatch, which takes the stock and raises the invoice with every check `createDespatch`
 * makes. A draft moves no stock and bills nothing; one not wanted is cancelled.
 */
export class DraftDespatches extends Context.Service<
  DraftDespatches,
  {
    readonly create: (
      input: CreateDraftDespatchPayload,
    ) => Effect.Effect<
      DraftDespatch,
      NotFound | InvalidState | ValidationFailed | OverShipment,
      CurrentUser
    >;
    readonly list: (
      input: ListDraftDespatchesPayload,
    ) => Effect.Effect<ReadonlyArray<DraftDespatchSummary>>;
    readonly get: (draftNo: number) => Effect.Effect<DraftDespatch, NotFound>;
    readonly confirm: (
      input: ConfirmDraftDespatchPayload,
    ) => Effect.Effect<
      DespatchDetail,
      NotFound | InvalidState | ValidationFailed | InsufficientStock | OverShipment,
      CurrentUser
    >;
    readonly cancel: (
      draftNo: number,
      reason: string,
    ) => Effect.Effect<DraftDespatch, NotFound | InvalidState>;
    /** Record that an open draft note was printed, now, by the current user. */
    readonly markPrinted: (
      draftNo: number,
    ) => Effect.Effect<DraftDespatchSummary, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/despatch/DraftDespatches") {
  static readonly layer = Layer.effect(
    DraftDespatches,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const despatches = yield* DespatchService;

      const overUnderPct = sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map(([row]) => quotingSettings(row?.value ?? {}).overUnderPct),
        Effect.orDie,
      );

      /** The board's plan for a draft's lines: with no instalment named, the earliest still owed. */
      const draftPlan = (
        usual: DeliveryWindow,
        lines: ReadonlyArray<{
          readonly salesOrderLineId: number;
          readonly callOffId: number | null;
          readonly named: boolean;
        }>,
      ) =>
        Effect.gen(function* () {
          const seqs = yield* sql<{ id: number; seq: number }>`
            SELECT sol.id,
                   coalesce(CASE WHEN l.named
                                 THEN (SELECT co.seq FROM sales_order_call_offs co
                                       WHERE co.id = l."callOffId")
                                 ELSE (SELECT od.seq
                                       FROM (${sql.literal(outstandingDeliveries("sol"))}) od
                                       ORDER BY od.due_on, od.seq LIMIT 1) END, 0)::int AS seq
            FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
              AS l ("salesOrderLineId" integer, "callOffId" integer, named boolean)
            JOIN sales_order_lines sol ON sol.id = l."salesOrderLineId"
          `.pipe(Effect.orDie);
          return yield* boardPlan(
            sql,
            usual,
            seqs.map((s) => ({ salesOrderLineId: Number(s.id), seq: Number(s.seq) })),
          );
        });

      const list = (input: ListDraftDespatchesPayload) =>
        sql`
          SELECT ${sql.literal(SUMMARY_COLUMNS)} FROM ${sql.literal(SUMMARY_FROM)}
          WHERE dd.status = ${input.status ?? "open"}
            ${input.customerCode === undefined ? sql`` : sql`AND dd.customer_code = ${input.customerCode}`}
          ORDER BY dd.despatch_date, dd.draft_no
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(
          Effect.flatMap(decodeSummaries),
          Effect.orDie,
          Effect.withSpan("DraftDespatches.list"),
        );

      /** The pallets its pick list was last printed with, in the order it named them. */
      const printedPicks = (draftNo: number) =>
        sql`
          SELECT sales_order_line_id AS "salesOrderLineId", pallet_id AS "palletId",
                 quantity::float8 AS quantity
          FROM draft_despatch_picks WHERE draft_no = ${draftNo}
          ORDER BY sales_order_line_id, pallet_id
        `.pipe(Effect.flatMap(decodePrintedPicks), Effect.orDie);

      const get = Effect.fn("DraftDespatches.get")(function* (draftNo: number) {
        const [head] = yield* sql`
          SELECT ${sql.literal(SUMMARY_COLUMNS)},
                 dd.move_orders_to_address AS "moveOrdersToAddress", dd.narrative, dd.haulier,
                 dd.blind, dd.delivery_terms AS "deliveryTerms",
                 dd.carrier_details AS "carrierDetails",
                 dd.gross_weight::float8 AS "grossWeight", dd.net_weight::float8 AS "netWeight",
                 dd.volume::float8 AS volume, dd.pallet_groups AS "palletGroups",
                 dd.driver_note AS "driverNote", c.delivery_window AS "usualWindow",
                 (c.notify_before_shipping OR coalesce(da.notify_before_shipping, false))
                   AS "notifyBeforeShipping",
                 (c.invoice_before_shipping OR coalesce(da.invoice_before_shipping, false))
                   AS "invoiceBeforeShipping",
                 dd.cancel_reason AS "cancelReason", dd.closed_at AS "closedAt",
                 CASE WHEN da.id IS NULL THEN NULL
                      ELSE json_build_object('id', da.id, 'number', da.number, 'name', da.name,
                                             'addressLines', da.address_lines, 'city', da.city,
                                             'region', da.region, 'postcode', da.postcode,
                                             'country', da.country, 'phone', da.phone,
                                             'contactName', da.contact_name)
                 END AS "deliveryAddress",
                 json_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city,
                                   'region', c.region, 'postcode', c.postcode,
                                   'country', c.country, 'phone', c.phone) AS "invoiceAddress",
                 c.delivery_instructions AS "deliveryInstructions",
                 ${sql.literal(
                   orderInstructionsSql(`
                     SELECT isol.order_no FROM draft_despatch_lines idl
                     JOIN sales_order_lines isol ON isol.id = idl.sales_order_line_id
                     WHERE idl.draft_no = dd.draft_no`),
                 )} AS "orderInstructions"
          FROM ${sql.literal(SUMMARY_FROM)}
          WHERE dd.draft_no = ${draftNo}
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
        if (!head) return yield* new NotFound({ entity: "Draft despatch", key: String(draftNo) });
        const lines = yield* sql`
          SELECT ddl.sales_order_line_id AS "salesOrderLineId", sol.order_no AS "orderNo",
                 sol.line_no AS "lineNo",
                 CASE WHEN wo.status <> 'cancelled' THEN wo.wo_no END AS "woNo",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
                 p.part_no AS "partNo", coalesce(v.customer_ref, '') AS "customerRef",
                 sol.delivery_ref AS "deliveryRef",
                 item_flag_ids(v.spec_id) AS "flagIds",
                 coalesce(nullif(sol.description, ''), p.description) AS description,
                 -- With no instalment named, it goes to the earliest still owed.
                 (CASE WHEN ddl.call_off_id IS NULL AND NOT ddl.call_off_named
                       THEN ${sql.literal(nextDueOn("sol"))}
                       ELSE ${sql.literal(shipmentDueOn("sol", "co"))} END)::text AS "dueOn",
                 ddl.call_off_id AS "callOffId", co.seq AS "callOffSeq",
                 co.reference AS "callOffReference",
                 (ddl.call_off_named AND ddl.call_off_id IS NULL) AS unscheduled,
                 ddl.quantity::float8 AS quantity, ddl.pallet_count AS "palletCount",
                 ddl.pallet_groups AS "palletGroups",
                 ddl.complete_line AS "completeLine", ddl.rest_follows AS "restFollows",
                 ddl.drop_ship AS "dropShip",
                 CASE WHEN ddl.drop_ship THEN ${sql.literal(DROP_SHIP_SUPPLY("sol.id"))} END
                   AS "dropShipSupply",
                 greatest(sol.quantity - sol.despatched_qty, 0)::float8 AS outstanding,
                 greatest(${sql.literal(BILLED_AHEAD_LEFT("sol.id"))}, 0)::float8
                   AS "billedAheadQty",
                 coalesce((SELECT sum(pa.quantity) FROM pallets pa
                           WHERE pa.part_id = sol.part_id AND pa.quantity > 0
                             AND (pa.works_order_no IS NULL OR pa.works_order_no = wo.wo_no)
                             AND NOT ${atCustomerLocation(sql, "pa")}),
                          0)::float8 AS "inStock",
                 nullif(v.pallet_qty, 0) AS "piecesPerPallet",
                 ${sql.literal(REST_JOB("sol"))} AS "restJobNo",
                 ${sql.literal(REST_PO("sol"))} AS "restPoNo",
                 -- With no instalment named, confirming it ships the earliest still owed.
                 (SELECT count(*) > 1 OR bool_or(ddl.call_off_named
                                                 AND od.call_off_id IS DISTINCT FROM ddl.call_off_id)
                  FROM (${sql.literal(outstandingDeliveries("sol"))}) od) IS TRUE
                   AS "moreToDeliver",
                 sol.status <> 'open' AS closed
          FROM draft_despatch_lines ddl
          JOIN sales_order_lines sol ON sol.id = ddl.sales_order_line_id
          JOIN sales_orders so ON so.order_no = sol.order_no
          JOIN parts p ON p.id = sol.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id
          LEFT JOIN sales_order_call_offs co ON co.id = ddl.call_off_id
          WHERE ddl.draft_no = ${draftNo}
          ORDER BY ddl.seq
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        // As confirming it would give it: what was keyed on it, else what the board says now.
        const { usualWindow, ...draft } = head;
        const plan = yield* draftPlan(
          usualWindow,
          lines.map((l) => ({
            salesOrderLineId: l.salesOrderLineId,
            callOffId: l.callOffId,
            named: l.callOffId !== null || l.unscheduled,
          })),
        );
        const keyed = draft.deliveryTerms.deliveryWindow;
        const open = head.status === "open";
        const pickable = open
          ? yield* despatches.linePallets(
              lines.flatMap((l) => (l.dropShip ? [] : [l.salesOrderLineId])),
              draftNo,
            )
          : [];
        const printed = open ? yield* printedPicks(draftNo) : [];
        const picks = picksFor(lines, pickable, printed);
        return {
          ...draft,
          lines: lines.map((line, i) => ({
            ...line,
            // A closed draft or line has nothing to pick: it keeps what is there now.
            inStock:
              head.status !== "open" || line.closed || line.dropShip
                ? line.inStock
                : picks[i]!.inStock,
            picks: picks[i]!.picks,
          })),
          deliveryWindow: keyed ?? plan.deliveryWindow,
          appointment: appointmentFor(plan, keyed),
        } satisfies DraftDespatch;
      });

      const create = Effect.fn("DraftDespatches.create")(
        function* (input: CreateDraftDespatchPayload) {
          const draftNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "draft_despatch");
              const [customer] = yield* sql`
                SELECT code, credit_status AS "creditStatus", delivery_method AS "deliveryMethod",
                       carrier_name AS "carrierName", freight_bill_to AS "freightBillTo",
                       freight_class AS "freightClass",
                       notify_before_shipping AS "notifyBeforeShipping",
                       invoice_before_shipping AS "invoiceBeforeShipping",
                       driver_note AS "driverNote"
                FROM customers
                WHERE code = ${input.customerCode}
              `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
              if (!customer) {
                return yield* new NotFound({ entity: "Customer", key: input.customerCode });
              }
              if (customer.creditStatus === "on_stop") {
                return yield* new InvalidState({
                  entity: "Customer",
                  key: customer.code,
                  message: "The account is on stop: nothing can be shipped to it",
                });
              }
              const ids = input.lines.map((l) => l.salesOrderLineId);
              if (new Set(ids).size !== ids.length) {
                return yield* new ValidationFailed({
                  message: "An order line is listed more than once",
                });
              }
              const orderLines = yield* sql`
                SELECT sol.id, sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                       so.customer_code AS "customerCode", sol.status,
                       coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
                       sol.quantity::float8 AS quantity,
                       sol.despatched_qty::float8 AS "despatchedQty", sol.exact_qty AS "exactQty",
                       ${sql.literal(LINE_SHIP_TO())} AS "deliveryAddressId",
                       (${sql.literal(DROP_SHIP_PO("sol.id"))}) AS "dropShipPoNo"
                FROM sales_order_lines sol
                JOIN sales_orders so ON so.order_no = sol.order_no
                WHERE sol.id IN ${sql.in(ids)}
                ORDER BY sol.id
                FOR UPDATE OF sol
              `.pipe(Effect.flatMap(decodeOrderLines), Effect.orDie);
              const byId = new Map(orderLines.map((l) => [l.id, l]));
              const pct = yield* overUnderPct;
              for (const request of input.lines) {
                const line = byId.get(request.salesOrderLineId);
                if (!line || line.customerCode !== customer.code || line.status !== "open") {
                  return yield* new ValidationFailed({
                    message: notOpenMessage(line, {
                      salesOrderLineId: request.salesOrderLineId,
                      customerCode: customer.code,
                    }),
                  });
                }
                const linePct = line.exactQty ? 0 : pct;
                const left = (cents(line.quantity) - cents(line.despatchedQty)) / 100;
                if (!isWholeEnough(request.quantity, left)) {
                  return yield* new ValidationFailed({
                    message: partBoxText(`${line.orderNo}/${line.lineNo}`, request.quantity),
                  });
                }
                const allowed = maxQuantityFor(line.quantity, line.despatchedQty, linePct);
                if (cents(request.quantity) > cents(allowed)) {
                  return yield* new OverShipment({
                    orderNo: line.orderNo,
                    lineNo: line.lineNo,
                    requested: request.quantity,
                    allowed,
                    orderedQty: line.quantity,
                    overUnderPct: linePct,
                  });
                }
                const wrong = linePalletsProblem(`${line.orderNo}/${line.lineNo}`, request);
                if (wrong !== null) return yield* new ValidationFailed({ message: wrong });
                if (request.dropShip === true && line.dropShipPoNo === null) {
                  return yield* new ValidationFailed({
                    message: `Order line ${line.orderNo}/${line.lineNo} is not on a back-to-back PO delivered to the customer, so the supplier can't ship it direct`,
                  });
                }
              }

              // The order's own fact, not the draft's: it stays if the draft is cancelled.
              yield* fillCustomerPo(sql, orderLines, input.lines);

              // One place per despatch, as on createDespatch.
              const lineAddresses = [...new Set(orderLines.map((l) => l.deliveryAddressId))];
              const moving =
                input.moveOrdersToAddress === true && input.deliveryAddressId !== undefined;
              if (input.moveOrdersToAddress === true && input.deliveryAddressId === undefined) {
                return yield* new ValidationFailed({
                  message: "Name the delivery address to move the orders to",
                });
              }
              if (lineAddresses.length > 1 && !moving) {
                return yield* new ValidationFailed({
                  message:
                    "The order lines go to different delivery addresses: draft them separately",
                });
              }
              const lineAddress = lineAddresses[0] ?? null;
              if (
                !moving &&
                input.deliveryAddressId !== undefined &&
                lineAddress !== null &&
                input.deliveryAddressId !== lineAddress
              ) {
                return yield* new ValidationFailed({
                  message: `The order lines go to delivery address ${lineAddress}, not ${input.deliveryAddressId}`,
                });
              }
              const deliveryAddressId = input.deliveryAddressId ?? lineAddress;
              let addressName = "";
              let alwaysBlind = false;
              let shipTo: (CarrierDefaults & ShippingRules) | null = null;
              if (deliveryAddressId !== null) {
                const [address] = yield* sql`
                  SELECT customer_code AS "customerCode", name, always_blind AS "alwaysBlind",
                         carrier_name AS "carrierName", freight_bill_to AS "freightBillTo",
                         freight_class AS "freightClass",
                         notify_before_shipping AS "notifyBeforeShipping",
                         invoice_before_shipping AS "invoiceBeforeShipping",
                         driver_note AS "driverNote"
                  FROM delivery_addresses
                  WHERE id = ${deliveryAddressId}
                `.pipe(Effect.flatMap(decodeAddresses), Effect.orDie);
                if (address?.customerCode !== customer.code) {
                  return yield* new ValidationFailed({
                    message: `Delivery address ${deliveryAddressId} is not an address of ${customer.code}`,
                  });
                }
                addressName = address.name.trim();
                shipTo = address;
                alwaysBlind = address.alwaysBlind;
              }

              // A call-off named must be the line's own.
              const named = input.lines.flatMap((l) =>
                l.callOffId === undefined || l.callOffId === null ? [] : [l.callOffId],
              );
              if (named.length > 0) {
                const found = yield* sql`
                  SELECT id, sales_order_line_id AS "lineId" FROM sales_order_call_offs
                  WHERE id IN ${sql.in(named)}
                `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
                for (const request of input.lines) {
                  if (request.callOffId === undefined || request.callOffId === null) continue;
                  const callOff = found.find((c) => c.id === request.callOffId);
                  if (callOff?.lineId !== request.salesOrderLineId) {
                    return yield* new ValidationFailed({
                      message: `Call-off ${request.callOffId} is not on order line ${request.salesOrderLineId}`,
                    });
                  }
                }
              }

              const plan = yield* draftPlan(
                "any",
                input.lines.map((l) => ({
                  salesOrderLineId: l.salesOrderLineId,
                  callOffId: l.callOffId ?? null,
                  named: l.callOffId !== undefined,
                })),
              );
              const blind = yield* blindOf(input.blind, plan, alwaysBlind, addressName);

              // What is already on an open draft is not drafted twice: the same line, unless
              // both name different call-off instalments.
              const taken = yield* sql`
                SELECT ddl.draft_no AS "draftNo", ddl.sales_order_line_id AS "salesOrderLineId",
                       ddl.call_off_id AS "callOffId", ddl.call_off_named AS "callOffNamed"
                FROM draft_despatch_lines ddl
                JOIN draft_despatches dd ON dd.draft_no = ddl.draft_no AND dd.status = 'open'
                WHERE ddl.sales_order_line_id IN ${sql.in(ids)}
              `.pipe(Effect.flatMap(decodeTaken), Effect.orDie);
              for (const request of input.lines) {
                const clash = taken.find(
                  (t) =>
                    t.salesOrderLineId === request.salesOrderLineId &&
                    !(
                      t.callOffNamed &&
                      request.callOffId !== undefined &&
                      t.callOffId !== request.callOffId
                    ),
                );
                if (clash) {
                  const line = byId.get(request.salesOrderLineId)!;
                  return yield* new ValidationFailed({
                    message: `Order line ${line.orderNo}/${line.lineNo} is already on draft note ${clash.draftNo}: confirm or cancel that first`,
                  });
                }
              }

              if (input.tripNo !== undefined) {
                const [trip] = yield* sql`
                  SELECT status FROM trips WHERE trip_no = ${input.tripNo}
                `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);
                if (!trip)
                  return yield* new NotFound({ entity: "Trip", key: String(input.tripNo) });
                if (trip.status !== "planned") {
                  return yield* new InvalidState({
                    entity: "Trip",
                    key: String(input.tripNo),
                    message: "The trip has left: draft without it",
                  });
                }
              }

              const groups = input.palletGroups ?? [];
              const totalCents = input.lines.reduce((sum, l) => sum + cents(l.quantity), 0);
              if (groups.length > 0) {
                const grouped = groups.reduce((sum, g) => sum + g.pallets * cents(g.quantity), 0);
                if (grouped !== totalCents) {
                  return yield* new ValidationFailed({
                    message: `The pallet groups hold ${grouped / 100}, not the ${totalCents / 100} drafted`,
                  });
                }
              }
              const last = yield* lastCarrierFor(
                sql,
                orderLines.map((l) => l.orderNo),
                deliveryAddressId,
                input.deliveryMethod,
              );
              const said = {
                ...input,
                ...(last === null
                  ? {}
                  : {
                      deliveryMethod: "carrier" as const,
                      freightTerms: input.freightTerms ?? last.freightTerms,
                    }),
              };
              const terms = Object.fromEntries(
                (
                  [
                    "deliveryMethod",
                    "deliveryWindow",
                    "freightTerms",
                    "callAhead",
                    "callAheadNote",
                  ] as const
                ).flatMap((key) => (said[key] === undefined ? [] : [[key, said[key]]])),
              );
              // Kept with the draft, not left for the confirm: the draft shows what the BOL will
              // say, and a blank typed here stays blank.
              const usual =
                (said.deliveryMethod ?? customer.deliveryMethod) === "carrier"
                  ? (last ?? carrierDefaultsFor(customer, shipTo))
                  : null;
              const haulier = input.haulier?.trim() ?? usual?.carrierName ?? "";
              const details = {
                proNumber: input.proNumber,
                freightBillTo: input.freightBillTo ?? usual?.freightBillTo,
                freightClass: input.freightClass ?? usual?.freightClass,
                declaredValue: input.declaredValue,
              };
              const carrier = Object.fromEntries(
                Object.entries(details).filter(([, value]) => value !== undefined),
              );
              const palletsOf = (line: (typeof input.lines)[number]) =>
                line.palletCount ??
                ((line.palletGroups ?? []).length > 0 ? groupedPallets(line.palletGroups!) : null);
              const linePallets = input.lines.map(palletsOf).filter((n) => n !== null);
              // A line left blank goes on pallets nobody has counted yet, so the lines only add
              // up to the note's count when every one has its own.
              const palletCount =
                input.palletCount ??
                (groups.length > 0
                  ? groupedPallets(groups)
                  : linePallets.length === input.lines.length
                    ? linePallets.reduce((sum, n) => sum + n, 0)
                    : null);

              const wrongTotal = totalPalletsProblem(palletCount, input.lines.map(palletsOf));
              if (wrongTotal !== null) return yield* new ValidationFailed({ message: wrongTotal });

              const draftNo = yield* sequences.next("draft_despatch");
              const createdBy = yield* actorId;
              yield* sql`
                INSERT INTO draft_despatches (draft_no, customer_code, delivery_address_id,
                                              move_orders_to_address, despatch_date, narrative,
                                              haulier, blind, delivery_terms,
                                              carrier_details, gross_weight, net_weight, volume, pallet_count, pallet_groups,
                                              trip_no, driver_note, created_by)
                VALUES (${draftNo}, ${customer.code}, ${deliveryAddressId}, ${moving},
                        coalesce(${input.despatchDate ?? null}::date, current_date),
                        ${input.narrative?.trim() ?? ""}, ${haulier},
                        ${blind}, ${JSON.stringify(terms)}::jsonb, ${JSON.stringify(carrier)}::jsonb,
                        ${input.grossWeight ?? null}, ${input.netWeight ?? null},
                        ${input.volume ?? null}, ${palletCount},
                        ${JSON.stringify(groups)}::jsonb, ${input.tripNo ?? null},
                        ${input.driverNote?.trim() ?? shippingRulesFor(customer, shipTo).driverNote},
                        ${createdBy})
              `.pipe(Effect.orDie);
              let seq = 0;
              for (const line of input.lines) {
                yield* sql`
                  INSERT INTO draft_despatch_lines (draft_no, seq, sales_order_line_id,
                                                    call_off_id, call_off_named, quantity,
                                                    pallet_count, complete_line, rest_follows,
                                                    drop_ship, pallet_groups)
                  VALUES (${draftNo}, ${++seq}, ${line.salesOrderLineId},
                          ${line.callOffId ?? null}, ${line.callOffId !== undefined},
                          ${line.quantity}, ${palletsOf(line)},
                          ${line.completeLine ?? false}, ${line.completeLine === false},
                          ${line.dropShip ?? false},
                          ${JSON.stringify(line.palletGroups ?? [])}::jsonb)
                `.pipe(Effect.orDie);
              }
              return draftNo;
            }),
          );
          return yield* get(draftNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const confirm = Effect.fn("DraftDespatches.confirm")(
        function* (input: ConfirmDraftDespatchPayload) {
          // The despatch's key is the draft's own, so a key can't fetch another despatch.
          const idempotencyKey =
            input.idempotencyKey === undefined
              ? undefined
              : `draft:${input.draftNo}:${input.idempotencyKey}`;
          return yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "bol", "invoice");
              const [state] = yield* sql`
                SELECT dd.status, dd.despatch_no AS "despatchNo",
                       dn.idempotency_key AS "idempotencyKey"
                FROM draft_despatches dd
                LEFT JOIN despatch_notes dn ON dn.despatch_no = dd.despatch_no
                WHERE dd.draft_no = ${input.draftNo}
                FOR UPDATE OF dd
              `.pipe(Effect.flatMap(decodeStatus), Effect.orDie);
              if (!state) {
                return yield* new NotFound({
                  entity: "Draft despatch",
                  key: String(input.draftNo),
                });
              }
              // A retry of the confirmation that went through returns its despatch.
              if (
                state.status === "confirmed" &&
                state.despatchNo !== null &&
                idempotencyKey !== undefined &&
                state.idempotencyKey === idempotencyKey
              ) {
                return yield* despatches.get(state.despatchNo).pipe(Effect.orDie);
              }
              if (state.status !== "open") {
                return yield* new InvalidState({
                  entity: "Draft despatch",
                  key: String(input.draftNo),
                  message:
                    state.status === "confirmed"
                      ? `The draft is already confirmed as BOL ${state.despatchNo}`
                      : "The draft is cancelled",
                });
              }
              const draft = yield* get(input.draftNo).pipe(Effect.orDie);
              const draftLines = yield* sql`
                SELECT sales_order_line_id AS "salesOrderLineId", call_off_id AS "callOffId",
                       call_off_named AS "callOffNamed", quantity::float8 AS quantity,
                       pallet_count AS "palletCount", pallet_groups AS "palletGroups",
                       complete_line AS "completeLine",
                       drop_ship AS "dropShip"
                FROM draft_despatch_lines WHERE draft_no = ${input.draftNo}
                ORDER BY seq
              `.pipe(Effect.flatMap(decodeDraftLines), Effect.orDie);
              const picked = input.lines ?? draftLines;
              for (const line of picked) {
                if (!draftLines.some((d) => d.salesOrderLineId === line.salesOrderLineId)) {
                  return yield* new ValidationFailed({
                    message: `Order line ${line.salesOrderLineId} is not on draft note ${input.draftNo}`,
                  });
                }
              }
              // Nobody said which pallets were loaded: the ones on the pick list, as many as went.
              const unsaid = picked.filter((l) => !("pallets" in l) || l.pallets === undefined);
              const pickList = picksFor(
                unsaid,
                yield* despatches.linePallets(
                  unsaid.map((l) => l.salesOrderLineId),
                  input.draftNo,
                ),
                draft.lines.flatMap(({ salesOrderLineId, picks }) =>
                  picks.map(({ palletId, quantity }) => ({ salesOrderLineId, palletId, quantity })),
                ),
              );
              const palletsLoaded = (line: (typeof picked)[number]) => {
                if ("pallets" in line && line.pallets !== undefined) return line.pallets;
                const picks = pickList[unsaid.indexOf(line)]!.picks;
                // Too few to fill it: named, they would only say they don't add up.
                const held = picks.reduce((sum, p) => sum + cents(p.quantity), 0);
                return held < cents(line.quantity)
                  ? undefined
                  : picks.map(({ palletId, quantity }) => ({ palletId, quantity }));
              };
              /** The quantity drafted, off the pallets of the pick list (or nobody says). */
              const asDrafted = (line: (typeof picked)[number], quantity: number) => {
                if (cents(line.quantity) !== cents(quantity)) return false;
                if (!("pallets" in line) || line.pallets === undefined) return true;
                const picks =
                  draft.lines.find((l) => l.salesOrderLineId === line.salesOrderLineId)?.picks ??
                  [];
                return (
                  picks.length === line.pallets.length &&
                  line.pallets.every((p) =>
                    picks.some(
                      (k) => k.palletId === p.palletId && cents(k.quantity) === cents(p.quantity),
                    ),
                  )
                );
              };
              const lines = picked.map((line): CreateDespatchPayload["lines"][number] => {
                const drafted = draftLines.find(
                  (d) => d.salesOrderLineId === line.salesOrderLineId,
                )!;
                const pallets = drafted.dropShip ? undefined : palletsLoaded(line);
                // The draft's count is of what was drafted: loaded otherwise, the BOL counts it.
                const palletCount =
                  line.palletCount ??
                  (asDrafted(line, drafted.quantity) ? drafted.palletCount : null);
                const completeLine = line.completeLine ?? drafted.completeLine;
                // As drafted only while the quantity and pallets loaded are.
                const palletGroups =
                  cents(line.quantity) === cents(drafted.quantity) &&
                  palletCount === drafted.palletCount
                    ? drafted.palletGroups
                    : [];
                return {
                  salesOrderLineId: line.salesOrderLineId,
                  quantity: line.quantity,
                  ...(completeLine ? { completeLine: true } : {}),
                  ...("customerPo" in line && line.customerPo !== undefined
                    ? { customerPo: line.customerPo }
                    : {}),
                  ...(drafted.callOffNamed ? { callOffId: drafted.callOffId } : {}),
                  ...(palletCount === null || palletCount === undefined ? {} : { palletCount }),
                  ...(palletGroups.length > 0 ? { palletGroups } : {}),
                  ...(drafted.dropShip ? { dropShip: true } : {}),
                  ...(pallets === undefined ? {} : { pallets }),
                };
              });
              // The pallet breakdown holds what was drafted: it stands only if that is what was
              // loaded (closing a line short does not change it).
              const unchanged =
                input.palletCount === undefined &&
                picked.length === draftLines.length &&
                draftLines.every((d) =>
                  picked.some(
                    (l) =>
                      l.salesOrderLineId === d.salesOrderLineId &&
                      cents(l.quantity) === cents(d.quantity) &&
                      (l.palletCount ?? null) === d.palletCount,
                  ),
                );
              const palletCount = input.palletCount ?? draft.palletCount;
              const grossWeight = input.grossWeight ?? draft.grossWeight;
              const netWeight = input.netWeight ?? draft.netWeight;
              const despatch = yield* despatches.create({
                customerCode: draft.customerCode as CreateDespatchPayload["customerCode"],
                ...(draft.deliveryAddressId === null
                  ? {}
                  : { deliveryAddressId: draft.deliveryAddressId }),
                ...(draft.moveOrdersToAddress ? { moveOrdersToAddress: true } : {}),
                ...(input.despatchNo === undefined ? {} : { despatchNo: input.despatchNo }),
                despatchDate: input.despatchDate ?? draft.despatchDate,
                ...(draft.narrative === "" ? {} : { narrative: draft.narrative }),
                haulier: draft.haulier,
                ...draft.deliveryTerms,
                ...draft.carrierDetails,
                blind: draft.blind,
                ...(grossWeight === null ? {} : { grossWeight }),
                ...(netWeight === null ? {} : { netWeight }),
                ...(draft.volume === null ? {} : { volume: draft.volume }),
                ...(unchanged && draft.palletGroups.length > 0
                  ? { palletGroups: draft.palletGroups }
                  : {}),
                ...(unchanged || input.palletCount !== undefined
                  ? palletCount === null
                    ? {}
                    : { palletCount }
                  : {}),
                ...(draft.tripNo === null ? {} : { tripNo: draft.tripNo }),
                driverNote: draft.driverNote,
                ...(input.customerNotified === undefined
                  ? {}
                  : { customerNotified: input.customerNotified }),
                ...(input.invoiceSentFirst === undefined
                  ? {}
                  : { invoiceSentFirst: input.invoiceSentFirst }),
                ...(input.supplierHasOrder === undefined
                  ? {}
                  : { supplierHasOrder: input.supplierHasOrder }),
                ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
                lines: lines as CreateDespatchPayload["lines"],
              });
              yield* sql`
                UPDATE draft_despatches
                SET status = 'confirmed', despatch_no = ${despatch.despatchNo}, closed_at = now()
                WHERE draft_no = ${input.draftNo}
              `.pipe(Effect.orDie);
              return despatch;
            }),
          );
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancel = Effect.fn("DraftDespatches.cancel")(function* (
        draftNo: number,
        reason: string,
      ) {
        const updated = yield* sql`
          UPDATE draft_despatches
          SET status = 'cancelled', cancel_reason = ${reason.trim()}, closed_at = now()
          WHERE draft_no = ${draftNo} AND status = 'open'
          RETURNING draft_no
        `.pipe(Effect.orDie);
        if (updated.length === 0) {
          const draft = yield* get(draftNo);
          return yield* new InvalidState({
            entity: "Draft despatch",
            key: String(draftNo),
            message:
              draft.status === "confirmed"
                ? `The draft is already confirmed as BOL ${draft.despatchNo}: cancel the BOL instead`
                : "The draft is already cancelled",
          });
        }
        return yield* get(draftNo).pipe(Effect.orDie);
      });

      const markPrinted = Effect.fn("DraftDespatches.markPrinted")(
        function* (draftNo: number) {
          const printedBy = yield* actorId;
          const updated = yield* sql`
            UPDATE draft_despatches SET printed_at = now(), printed_by = ${printedBy}
            WHERE draft_no = ${draftNo} AND status = 'open'
            RETURNING draft_no
          `.pipe(Effect.orDie);
          const draft = yield* get(draftNo);
          if (updated.length === 0) {
            return yield* new InvalidState({
              entity: "Draft despatch",
              key: String(draftNo),
              message:
                draft.status === "confirmed"
                  ? `The draft is confirmed as BOL ${draft.despatchNo}: print the BOL instead`
                  : "The draft is cancelled",
            });
          }
          // The pallets it names are now the ones somebody is sent to fetch.
          const picks = draft.lines.flatMap((l) =>
            l.picks.map((p) => ({
              line_id: l.salesOrderLineId,
              pallet_id: p.palletId,
              quantity: p.quantity,
            })),
          );
          yield* sql`DELETE FROM draft_despatch_picks WHERE draft_no = ${draftNo}`.pipe(
            Effect.orDie,
          );
          yield* sql`
            INSERT INTO draft_despatch_picks (draft_no, sales_order_line_id, pallet_id, quantity)
            SELECT ${draftNo}, line_id, pallet_id, quantity
            FROM json_to_recordset(${JSON.stringify(picks)}::json)
                   AS i(line_id int, pallet_id int, quantity numeric)
          `.pipe(Effect.orDie);
          const [summary] = yield* sql`
            SELECT ${sql.literal(SUMMARY_COLUMNS)} FROM ${sql.literal(SUMMARY_FROM)}
            WHERE dd.draft_no = ${draftNo}
          `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
          return summary!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return DraftDespatches.of({ create, list, get, confirm, cancel, markPrinted });
    }),
  );
}
