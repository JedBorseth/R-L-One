import {
  type ConfirmDraftDespatchPayload,
  type CreateDespatchPayload,
  type CreateDraftDespatchPayload,
  carrierDefaultsFor,
  DeliveryWindow,
  DraftDespatch,
  DraftDespatchLine,
  DraftDespatchSummary,
  type DraftPick,
  type ListDraftDespatchesPayload,
  type OrderLinePallets,
  shippingRulesFor,
  takePallets,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { nextDueOn, outstandingDeliveries, shipmentDueOn } from "../sales/deliveries.ts";
import { REST_JOB, REST_PO } from "../sales/lineRest.ts";
import { actorId } from "../shared/Actor.ts";
import { BILLED_AHEAD_LEFT } from "../shared/BilledAhead.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { DROP_SHIP_SUPPLY } from "../shared/freeStock.ts";
import { orderInstructionsSql } from "../shared/orderInstructions.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { given, oneOr } from "../shared/sqlParts.ts";
import { appointmentFor, blindOf, boardPlan } from "../transport/boardMarks.ts";
import { DespatchService } from "./DespatchService.ts";
import { fillCustomerPo } from "./fillCustomerPo.ts";
import { lastCarrierFor } from "./lastCarrierSql.ts";
import {
  cents,
  checkLinePallets,
  checkPalletGroups,
  checkTotalPallets,
  typedPallets,
} from "./palletGroups.ts";
import {
  ACCOUNT_ADDRESS_JSON,
  accountOnStop,
  checkLine,
  destinationOf,
  lineName,
  lockOrderLines,
  notDropShip,
  overUnderPct,
  SHIP_TO_JSON,
  shippingCustomer,
  shipToAddress,
  withoutUndefined,
} from "./shipping.ts";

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

const readSummaries = rowsAs(DraftDespatchSummary);
const readHeads = rowsOf({
  ...Struct.omit(DraftDespatch.fields, ["lines", "deliveryWindow", "appointment"]),
  usualWindow: DeliveryWindow,
});
const PrintedPick = Schema.Struct({
  salesOrderLineId: Schema.Int,
  palletId: Schema.Int,
  quantity: Schema.Number,
});
const readPrintedPicks = rowsAs(PrintedPick);

const readLines = rowsOf(Struct.omit(DraftDespatchLine.fields, ["picks"]));
/** An instalment was picked for the line, or its quantity that none calls off. */
const callOffNamed = (line: Pick<DraftDespatchLine, "callOffId" | "unscheduled">) =>
  line.callOffId !== null || line.unscheduled;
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

const readStatus = rowsOf({
  status: Schema.String,
  despatchNo: Schema.NullOr(Schema.Int),
  idempotencyKey: Schema.NullOr(Schema.String),
});
const readTaken = rowsOf({
  draftNo: Schema.Int,
  salesOrderLineId: Schema.Int,
  callOffId: Schema.NullOr(Schema.Int),
  callOffNamed: Schema.Boolean,
});
const readSeqs = rowsOf({ salesOrderLineId: Schema.Int, seq: Schema.Int });
const readCallOffs = rowsOf({ id: Schema.Int, lineId: Schema.Int });
const readTrips = rowsOf({ status: Schema.String });
/**
 * Draft despatch notes (OrderlineBOX PCKt027 Draft Despatch, PCKt028 Confirm Draft Despatch):
 * a despatch prepared for the warehouse to pick and load, printed, then confirmed as the real
 * despatch, which takes the stock and raises the invoice with every check `createDespatch`
 * makes. A draft moves no stock and bills nothing; one not wanted is cancelled.
 */
export class DraftDespatches extends Context.Service<DraftDespatches>()(
  "rl-one/despatch/DraftDespatches",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const despatches = yield* DespatchService;

      /** The board's plan for a draft's lines: with no instalment named, the earliest still owed. */
      const draftPlan = (
        usual: DeliveryWindow,
        lines: ReadonlyArray<{
          readonly salesOrderLineId: number;
          readonly callOffId: number | null;
          readonly named: boolean;
        }>,
      ) =>
        sql`
          SELECT sol.id AS "salesOrderLineId",
                 coalesce(CASE WHEN l.named
                               THEN (SELECT co.seq FROM sales_order_call_offs co
                                     WHERE co.id = l."callOffId")
                               ELSE (SELECT od.seq
                                     FROM (${sql.literal(outstandingDeliveries("sol"))}) od
                                     ORDER BY od.due_on, od.seq LIMIT 1) END, 0)::int AS seq
          FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
            AS l ("salesOrderLineId" integer, "callOffId" integer, named boolean)
          JOIN sales_order_lines sol ON sol.id = l."salesOrderLineId"
        `.pipe(
          readSeqs,
          Effect.flatMap((seqs) => boardPlan(sql, usual, seqs)),
        );

      const list = (input: ListDraftDespatchesPayload) => {
        const filters = given(
          sql`dd.status = ${input.status ?? "open"}`,
          input.customerCode !== undefined && sql`dd.customer_code = ${input.customerCode}`,
        );
        return sql`
          SELECT ${sql.literal(SUMMARY_COLUMNS)} FROM ${sql.literal(SUMMARY_FROM)}
          WHERE ${sql.and(filters)}
          ORDER BY dd.despatch_date, dd.draft_no
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(readSummaries, Effect.withSpan("DraftDespatches.list"));
      };

      /** The pallets its pick list was last printed with, in the order it named them. */
      const printedPicks = (draftNo: number) =>
        sql`
          SELECT sales_order_line_id AS "salesOrderLineId", pallet_id AS "palletId",
                 quantity::float8 AS quantity
          FROM draft_despatch_picks WHERE draft_no = ${draftNo}
          ORDER BY sales_order_line_id, pallet_id
        `.pipe(readPrintedPicks);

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
                 ${sql.literal(SHIP_TO_JSON)} AS "deliveryAddress",
                 ${sql.literal(ACCOUNT_ADDRESS_JSON)} AS "invoiceAddress",
                 c.delivery_instructions AS "deliveryInstructions",
                 ${sql.literal(
                   orderInstructionsSql(`
                     SELECT isol.order_no FROM draft_despatch_lines idl
                     JOIN sales_order_lines isol ON isol.id = idl.sales_order_line_id
                     WHERE idl.draft_no = dd.draft_no`),
                 )} AS "orderInstructions"
          FROM ${sql.literal(SUMMARY_FROM)}
          WHERE dd.draft_no = ${draftNo}
        `.pipe(readHeads);
        if (!head) return yield* notFound("Draft despatch", draftNo);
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
        `.pipe(readLines);
        // As confirming it would give it: what was keyed on it, else what the board says now.
        const { usualWindow, ...draft } = head;
        const plan = yield* draftPlan(
          usualWindow,
          lines.map((l) => ({
            salesOrderLineId: l.salesOrderLineId,
            callOffId: l.callOffId,
            named: callOffNamed(l),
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
            inStock: !open || line.closed || line.dropShip ? line.inStock : picks[i]!.inStock,
            picks: picks[i]!.picks,
          })),
          deliveryWindow: keyed ?? plan.deliveryWindow,
          appointment: appointmentFor(plan, keyed),
        } satisfies DraftDespatch;
      });
      /** A draft known to exist. */
      const read = (draftNo: number) => get(draftNo).pipe(Effect.orDie);

      const create = Effect.fn("DraftDespatches.create")(
        function* (input: CreateDraftDespatchPayload) {
          yield* holdNumbers(sql, "draft_despatch");
          const customer = yield* shippingCustomer(sql, input.customerCode);
          if (customer.creditStatus === "on_stop") return yield* accountOnStop(customer.code);
          const ids = input.lines.map((l) => l.salesOrderLineId);
          const orderLines = yield* lockOrderLines(sql, ids);
          const byId = new Map(orderLines.map((l) => [l.id, l]));
          const pct = yield* overUnderPct(sql);
          for (const request of input.lines) {
            const found = byId.get(request.salesOrderLineId);
            const line = yield* checkLine(found, request, customer.code, pct);
            yield* checkLinePallets(lineName(line), request);
            if (request.dropShip === true && line.dropShipPoNo === null) {
              return yield* notDropShip(line);
            }
          }

          // The order's own fact, not the draft's: it stays if the draft is cancelled.
          yield* fillCustomerPo(sql, orderLines, input.lines);

          const { moving, deliveryAddressId } = yield* destinationOf(
            input,
            orderLines,
            () => "The order lines go to different delivery addresses: draft them separately",
          );
          const shipTo = yield* shipToAddress(sql, deliveryAddressId, customer.code);

          // A call-off named must be the line's own.
          const named = input.lines.filter(
            (l) => l.callOffId !== undefined && l.callOffId !== null,
          );
          if (named.length > 0) {
            const found = yield* sql`
              SELECT id, sales_order_line_id AS "lineId" FROM sales_order_call_offs
              WHERE id IN ${sql.in(named.map((l) => l.callOffId))}
            `.pipe(readCallOffs);
            for (const { callOffId, salesOrderLineId } of named) {
              if (found.find((c) => c.id === callOffId)?.lineId !== salesOrderLineId) {
                return yield* invalid(
                  `Call-off ${callOffId} is not on order line ${salesOrderLineId}`,
                );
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
          const blind = yield* blindOf(
            input.blind,
            plan,
            shipTo?.alwaysBlind ?? false,
            shipTo?.name.trim() ?? "",
          );

          // What is already on an open draft is not drafted twice: the same line, unless
          // both name different call-off instalments.
          const taken = yield* sql`
            SELECT ddl.draft_no AS "draftNo", ddl.sales_order_line_id AS "salesOrderLineId",
                   ddl.call_off_id AS "callOffId", ddl.call_off_named AS "callOffNamed"
            FROM draft_despatch_lines ddl
            JOIN draft_despatches dd ON dd.draft_no = ddl.draft_no AND dd.status = 'open'
            WHERE ddl.sales_order_line_id IN ${sql.in(ids)}
          `.pipe(readTaken);
          for (const { salesOrderLineId, callOffId } of input.lines) {
            const clash = taken.find(
              (t) =>
                t.salesOrderLineId === salesOrderLineId &&
                !(t.callOffNamed && callOffId !== undefined && t.callOffId !== callOffId),
            );
            if (clash) {
              return yield* invalid(
                `${lineName(byId.get(salesOrderLineId)!)} is already on draft note ${clash.draftNo}: confirm or cancel that first`,
              );
            }
          }

          if (input.tripNo !== undefined) {
            const trip = yield* sql`
              SELECT status FROM trips WHERE trip_no = ${input.tripNo}
            `.pipe(readTrips, oneOr(notFound("Trip", input.tripNo)));
            if (trip.status !== "planned") {
              return yield* invalidState(
                "Trip",
                input.tripNo,
                "The trip has left: draft without it",
              );
            }
          }

          const groups = input.palletGroups ?? [];
          yield* checkPalletGroups(groups, input.lines, "drafted");
          const last = yield* lastCarrierFor(
            sql,
            orderLines.map((l) => l.orderNo),
            deliveryAddressId,
            input.deliveryMethod,
          );
          // What nobody said stays unsaid (JSON leaves it out), for the confirm to fill in.
          const terms = {
            deliveryMethod: last === null ? input.deliveryMethod : "carrier",
            deliveryWindow: input.deliveryWindow,
            freightTerms: input.freightTerms ?? last?.freightTerms,
            callAhead: input.callAhead,
            callAheadNote: input.callAheadNote,
          };
          // Kept with the draft, not left for the confirm: the draft shows what the BOL will
          // say, and a blank typed here stays blank.
          const usual =
            (terms.deliveryMethod ?? customer.deliveryMethod) === "carrier"
              ? (last ?? carrierDefaultsFor(customer, shipTo))
              : null;
          const carrier = {
            proNumber: input.proNumber,
            freightBillTo: input.freightBillTo ?? usual?.freightBillTo,
            freightClass: input.freightClass ?? usual?.freightClass,
            declaredValue: input.declaredValue,
          };
          // A line left blank goes on pallets nobody has counted yet, so the lines only add
          // up to the note's count when every one has its own.
          const linePallets = input.lines.map(typedPallets);
          const counted = linePallets.filter((n) => n !== null);
          const palletCount =
            input.palletCount ??
            typedPallets({ palletGroups: groups }) ??
            (counted.length === linePallets.length ? counted.reduce((sum, n) => sum + n, 0) : null);
          yield* checkTotalPallets(palletCount, linePallets);

          const draftNo = yield* sequences.next("draft_despatch");
          yield* sql`
            INSERT INTO draft_despatches (draft_no, customer_code, delivery_address_id,
                                          move_orders_to_address, despatch_date, narrative,
                                          haulier, blind, delivery_terms, carrier_details,
                                          gross_weight, net_weight, volume, pallet_count,
                                          pallet_groups, trip_no, driver_note, created_by)
            VALUES (${draftNo}, ${customer.code}, ${deliveryAddressId}, ${moving},
                    coalesce(${input.despatchDate ?? null}::date, current_date),
                    ${input.narrative?.trim() ?? ""},
                    ${input.haulier?.trim() ?? usual?.carrierName ?? ""}, ${blind},
                    ${JSON.stringify(terms)}::jsonb, ${JSON.stringify(carrier)}::jsonb,
                    ${input.grossWeight ?? null}, ${input.netWeight ?? null},
                    ${input.volume ?? null}, ${palletCount}, ${JSON.stringify(groups)}::jsonb,
                    ${input.tripNo ?? null},
                    ${input.driverNote?.trim() ?? shippingRulesFor(customer, shipTo).driverNote},
                    ${yield* actorId})
          `;
          for (const [i, line] of input.lines.entries()) {
            yield* sql`
              INSERT INTO draft_despatch_lines (draft_no, seq, sales_order_line_id, call_off_id,
                                                call_off_named, quantity, pallet_count,
                                                complete_line, rest_follows, drop_ship,
                                                pallet_groups)
              VALUES (${draftNo}, ${i + 1}, ${line.salesOrderLineId}, ${line.callOffId ?? null},
                      ${line.callOffId !== undefined}, ${line.quantity}, ${linePallets[i]},
                      ${line.completeLine ?? false}, ${line.completeLine === false},
                      ${line.dropShip ?? false}, ${JSON.stringify(line.palletGroups ?? [])}::jsonb)
            `;
          }
          return draftNo;
        },
        atomic(sql),
        Effect.flatMap(read),
      );

      const confirm = Effect.fn("DraftDespatches.confirm")(function* (
        input: ConfirmDraftDespatchPayload,
      ) {
        const { draftNo } = input;
        // The despatch's key is the draft's own, so a key can't fetch another despatch.
        const idempotencyKey =
          input.idempotencyKey === undefined
            ? undefined
            : `draft:${draftNo}:${input.idempotencyKey}`;
        yield* holdNumbers(sql, "bol", "invoice");
        const state = yield* sql`
          SELECT dd.status, dd.despatch_no AS "despatchNo", dn.idempotency_key AS "idempotencyKey"
          FROM draft_despatches dd
          LEFT JOIN despatch_notes dn ON dn.despatch_no = dd.despatch_no
          WHERE dd.draft_no = ${draftNo}
          FOR UPDATE OF dd
        `.pipe(readStatus, oneOr(notFound("Draft despatch", draftNo)));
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
          return yield* invalidState(
            "Draft despatch",
            draftNo,
            state.status === "confirmed"
              ? `The draft is already confirmed as BOL ${state.despatchNo}`
              : "The draft is cancelled",
          );
        }
        const draft = yield* read(draftNo);
        const picked: NonNullable<ConfirmDraftDespatchPayload["lines"]> =
          input.lines ??
          draft.lines.map(({ salesOrderLineId, quantity, palletCount }) =>
            withoutUndefined({
              salesOrderLineId,
              quantity,
              palletCount: palletCount ?? undefined,
            }),
          );
        const draftedOf = (line: (typeof picked)[number]) =>
          draft.lines.find((d) => d.salesOrderLineId === line.salesOrderLineId)!;
        for (const line of picked) {
          if (!draftedOf(line)) {
            return yield* invalid(
              `Order line ${line.salesOrderLineId} is not on draft note ${draftNo}`,
            );
          }
        }
        // Nobody said which pallets were loaded: the ones on the pick list, as many as went.
        const unsaid = picked.filter((l) => l.pallets === undefined);
        const pickList = picksFor(
          unsaid,
          yield* despatches.linePallets(
            unsaid.map((l) => l.salesOrderLineId),
            draftNo,
          ),
          draft.lines.flatMap(({ salesOrderLineId, picks }) =>
            picks.map(({ palletId, quantity }) => ({ salesOrderLineId, palletId, quantity })),
          ),
        );
        const palletsLoaded = (line: (typeof picked)[number]) => {
          if (line.pallets !== undefined) return line.pallets;
          const { picks } = pickList[unsaid.indexOf(line)]!;
          // Too few to fill it: named, they would only say they don't add up.
          const held = picks.reduce((sum, p) => sum + cents(p.quantity), 0);
          return held < cents(line.quantity)
            ? undefined
            : picks.map(({ palletId, quantity }) => ({ palletId, quantity }));
        };
        const lines = picked.map((line) => {
          const drafted = draftedOf(line);
          const sameQuantity = cents(line.quantity) === cents(drafted.quantity);
          // Off the pallets of the pick list, or nobody says.
          const samePallets =
            line.pallets === undefined ||
            (drafted.picks.length === line.pallets.length &&
              line.pallets.every((p) =>
                drafted.picks.some(
                  (k) => k.palletId === p.palletId && cents(k.quantity) === cents(p.quantity),
                ),
              ));
          // The draft's count is of what was drafted: loaded otherwise, the BOL counts it.
          const palletCount =
            line.palletCount ?? (sameQuantity && samePallets ? drafted.palletCount : null);
          return withoutUndefined({
            salesOrderLineId: line.salesOrderLineId,
            quantity: line.quantity,
            completeLine: line.completeLine ?? drafted.completeLine,
            customerPo: line.customerPo,
            callOffId: callOffNamed(drafted) ? drafted.callOffId : undefined,
            palletCount: palletCount ?? undefined,
            // As drafted only while the quantity and pallets loaded are.
            palletGroups:
              sameQuantity && palletCount === drafted.palletCount ? drafted.palletGroups : [],
            dropShip: drafted.dropShip,
            pallets: drafted.dropShip ? undefined : palletsLoaded(line),
          });
        });
        // The pallet breakdown holds what was drafted: it stands only if that is what was
        // loaded (closing a line short does not change it).
        const unchanged =
          input.palletCount === undefined &&
          picked.length === draft.lines.length &&
          draft.lines.every((d) =>
            picked.some(
              (l) =>
                l.salesOrderLineId === d.salesOrderLineId &&
                cents(l.quantity) === cents(d.quantity) &&
                (l.palletCount ?? null) === d.palletCount,
            ),
          );
        const despatch = yield* despatches.create({
          ...draft.deliveryTerms,
          ...draft.carrierDetails,
          customerCode: draft.customerCode as CreateDespatchPayload["customerCode"],
          moveOrdersToAddress: draft.moveOrdersToAddress,
          despatchDate: input.despatchDate ?? draft.despatchDate,
          narrative: draft.narrative,
          haulier: draft.haulier,
          blind: draft.blind,
          palletGroups: unchanged ? draft.palletGroups : [],
          driverNote: draft.driverNote,
          lines,
          ...withoutUndefined({
            deliveryAddressId: draft.deliveryAddressId ?? undefined,
            despatchNo: input.despatchNo,
            grossWeight: input.grossWeight ?? draft.grossWeight ?? undefined,
            netWeight: input.netWeight ?? draft.netWeight ?? undefined,
            volume: draft.volume ?? undefined,
            palletCount: input.palletCount ?? (unchanged ? draft.palletCount : null) ?? undefined,
            tripNo: draft.tripNo ?? undefined,
            customerNotified: input.customerNotified,
            invoiceSentFirst: input.invoiceSentFirst,
            supplierHasOrder: input.supplierHasOrder,
            idempotencyKey,
          }),
        });
        yield* sql`
          UPDATE draft_despatches
          SET status = 'confirmed', despatch_no = ${despatch.despatchNo}, closed_at = now()
          WHERE draft_no = ${draftNo}
        `;
        return despatch;
      }, atomic(sql));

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
          return yield* invalidState(
            "Draft despatch",
            draftNo,
            draft.status === "confirmed"
              ? `The draft is already confirmed as BOL ${draft.despatchNo}: cancel the BOL instead`
              : "The draft is already cancelled",
          );
        }
        return yield* get(draftNo).pipe(Effect.orDie);
      });

      /** Record that an open draft note was printed, now, by the current user. */
      const markPrinted = Effect.fn("DraftDespatches.markPrinted")(function* (draftNo: number) {
        const updated = yield* sql`
          UPDATE draft_despatches SET printed_at = now(), printed_by = ${yield* actorId}
          WHERE draft_no = ${draftNo} AND status = 'open'
          RETURNING draft_no
        `;
        const draft = yield* get(draftNo);
        if (updated.length === 0) {
          return yield* invalidState(
            "Draft despatch",
            draftNo,
            draft.status === "confirmed"
              ? `The draft is confirmed as BOL ${draft.despatchNo}: print the BOL instead`
              : "The draft is cancelled",
          );
        }
        // The pallets it names are now the ones somebody is sent to fetch.
        const picks = draft.lines.flatMap((l) =>
          l.picks.map((p) => ({
            line_id: l.salesOrderLineId,
            pallet_id: p.palletId,
            quantity: p.quantity,
          })),
        );
        yield* sql`DELETE FROM draft_despatch_picks WHERE draft_no = ${draftNo}`;
        yield* sql`
          INSERT INTO draft_despatch_picks (draft_no, sales_order_line_id, pallet_id, quantity)
          SELECT ${draftNo}, line_id, pallet_id, quantity
          FROM json_to_recordset(${JSON.stringify(picks)}::json)
                 AS i(line_id int, pallet_id int, quantity numeric)
        `;
        return Struct.pick(draft, Struct.keys(DraftDespatchSummary.fields));
      }, atomic(sql));

      return { create, list, get, confirm, cancel, markPrinted };
    }),
  },
) {
  static readonly layer = Layer.effect(DraftDespatches, DraftDespatches.make);
}
