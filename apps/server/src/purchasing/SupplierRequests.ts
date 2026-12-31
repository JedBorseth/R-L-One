import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  NotFound,
  type PurchaseOrderSendMethod,
  SupplierRequest,
  type SupplierRequestBreakInput,
  type SupplierRequestItemInput,
  type SupplierRequestStatus,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { SupplierRequestNotices } from "./SupplierRequestNotices.ts";

const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(SupplierRequest));
const decodeSpecs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, description: Schema.String })),
);
const decodeState = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      items: Schema.Int,
      seqs: Schema.Array(Schema.Int),
    }),
  ),
);

export interface ListSupplierRequestsInput {
  readonly supplierCode?: string;
  readonly specNo?: string;
  readonly quoteNo?: number;
  readonly status?: SupplierRequestStatus;
  readonly includeClosed?: boolean;
}

export interface CreateSupplierRequestInput {
  readonly supplierCode: string;
  readonly specNo?: string;
  readonly description?: string;
  readonly notes?: string;
  readonly replyBy?: IsoDate;
  readonly quoteNo?: number;
  readonly breaks?: ReadonlyArray<SupplierRequestBreakInput>;
  readonly items?: ReadonlyArray<SupplierRequestItemInput>;
}

export interface UpdateSupplierRequestInput {
  readonly requestNo: number;
  readonly description?: string;
  readonly notes?: string;
  readonly replyBy?: IsoDate | null;
  readonly breaks?: ReadonlyArray<SupplierRequestBreakInput>;
  readonly items?: ReadonlyArray<SupplierRequestItemInput>;
}

/** A kit list line checked against the specs: what goes in the table. */
interface ResolvedItem {
  readonly specId: number | null;
  readonly description: string;
  readonly breaks: ReadonlyArray<SupplierRequestBreakInput>;
}

type Errors = NotFound | UnknownReference | InvalidState | ValidationFailed;

const STATUS = `(CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled'
                      WHEN r.replied_on IS NOT NULL THEN 'replied'
                      WHEN r.sent_at IS NOT NULL THEN 'sent' ELSE 'draft' END)`;

/**
 * Supplier quote requests (domain SupplierRequest.ts; OrderlineBOX PCKt001dq, its kit list
 * PCKt001dk, and PCKp023): asking a supplier to price one or more items at some quantities,
 * recording how the request went and the prices that came back. The request row keeps its
 * first item's spec and description, so a request reads the same with one item or several.
 */
export class SupplierRequests extends Context.Service<
  SupplierRequests,
  {
    readonly list: (
      input: ListSupplierRequestsInput & PageBounds,
    ) => Effect.Effect<ReadonlyArray<SupplierRequest>>;
    readonly get: (requestNo: number) => Effect.Effect<SupplierRequest, NotFound>;
    readonly create: (
      input: CreateSupplierRequestInput,
    ) => Effect.Effect<SupplierRequest, Errors, CurrentUser>;
    readonly update: (input: UpdateSupplierRequestInput) => Effect.Effect<SupplierRequest, Errors>;
    readonly recordSent: (input: {
      readonly requestNo: number;
      readonly method: PurchaseOrderSendMethod;
      readonly sentTo?: string;
    }) => Effect.Effect<SupplierRequest, NotFound | InvalidState, CurrentUser>;
    readonly recordReply: (input: {
      readonly requestNo: number;
      readonly repliedOn?: IsoDate;
      readonly prices: ReadonlyArray<{ readonly seq: number; readonly price: number }>;
      readonly note?: string;
    }) => Effect.Effect<SupplierRequest, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly cancel: (requestNo: number) => Effect.Effect<SupplierRequest, NotFound | InvalidState>;
  }
>()("rl-one/purchasing/SupplierRequests") {
  static readonly layer = Layer.effect(
    SupplierRequests,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const notices = yield* SupplierRequestNotices;

      const select = sql`
        SELECT r.request_no AS "requestNo", ${sql.literal(STATUS)} AS status,
               r.supplier_code AS "supplierCode", s.name AS "supplierName",
               coalesce(s.po_email, '') AS "supplierEmail",
               sp.item_no AS "specNo", sp.customer_code AS "customerCode",
               q.quote_no AS "quoteNo", q.reference AS "quoteReference",
               r.description, r.notes, r.reply_by::text AS "replyBy",
               coalesce((SELECT json_agg(json_build_object(
                          'seq', i.seq, 'specNo', x.item_no, 'customerCode', x.customer_code,
                          'description', i.description,
                          'details', CASE WHEN v.id IS NOT NULL THEN json_build_object(
                            'length16ths', v.length_16ths, 'width16ths', v.width_16ths,
                            'depth16ths', v.depth_16ths, 'grade', m.grade,
                            'fluteCode', m.flute_code, 'dieCut', v.die_cut,
                            'printed', v.printed, 'colours', v.colours) END) ORDER BY i.seq)
                        FROM supplier_request_items i LEFT JOIN specs x ON x.id = i.spec_id
                        LEFT JOIN spec_versions v
                          ON v.spec_id = x.id AND v.version_no = x.latest_version
                        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
                        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
                        LEFT JOIN materials m
                          ON m.id = coalesce(sm.material_id, bp.material_id)
                        WHERE i.request_no = r.request_no),
                        '[]'::json) AS items,
               coalesce((SELECT json_agg(json_build_object(
                          'seq', b.seq, 'itemSeq', b.item_seq, 'quantity', b.quantity::float8,
                          'unitCode', b.unit_code, 'price', b.price::float8) ORDER BY b.seq)
                        FROM supplier_request_breaks b WHERE b.request_no = r.request_no),
                        '[]'::json) AS breaks,
               r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName",
               r.sent_at AS "sentAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.sent_by) AS "sentByName",
               r.sent_method AS "sentMethod", r.sent_to AS "sentTo",
               r.replied_on::text AS "repliedOn", r.reply_note AS "replyNote",
               r.cancelled_at AS "cancelledAt"
        FROM supplier_requests r
        JOIN suppliers s ON s.code = r.supplier_code
        LEFT JOIN specs sp ON sp.id = r.spec_id
        LEFT JOIN quotes q ON q.id = r.quote_id
      `;
      const decode = (rows: ReadonlyArray<unknown>) =>
        decodeRequests(
          rows.map((row) => {
            const r = row as Record<string, unknown>;
            const json = (value: unknown) =>
              typeof value === "string" ? JSON.parse(value) : value;
            return { ...r, items: json(r.items), breaks: json(r.breaks) };
          }),
        ).pipe(Effect.orDie);

      const list = Effect.fn("SupplierRequests.list")(function* (
        input: ListSupplierRequestsInput & PageBounds,
      ) {
        const where = [
          ...(input.supplierCode ? [sql`r.supplier_code = ${input.supplierCode}`] : []),
          ...(input.specNo
            ? [
                sql`EXISTS (SELECT 1 FROM supplier_request_items i JOIN specs x ON x.id = i.spec_id
                            WHERE i.request_no = r.request_no AND x.item_no = ${input.specNo})`,
              ]
            : []),
          ...(input.quoteNo ? [sql`q.quote_no = ${input.quoteNo}`] : []),
          ...(input.status ? [sql`${sql.literal(STATUS)} = ${input.status}`] : []),
          ...(input.includeClosed || input.status
            ? []
            : [sql`r.cancelled_at IS NULL AND r.replied_on IS NULL`]),
        ];
        const rows = yield* sql`
          ${select} WHERE ${sql.and(where)} ORDER BY r.request_no DESC
          LIMIT ${input.limit ?? 500} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.orDie);
        return yield* decode(rows);
      });

      const get = Effect.fn("SupplierRequests.get")(function* (requestNo: number) {
        const rows = yield* sql`${select} WHERE r.request_no = ${requestNo}`.pipe(Effect.orDie);
        const [request] = yield* decode(rows);
        if (!request) {
          return yield* new NotFound({ entity: "SupplierRequest", key: String(requestNo) });
        }
        return request;
      });

      /** Locks a request and says where it stands. */
      const lock = Effect.fn("SupplierRequests.lock")(function* (requestNo: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(STATUS)} AS status,
                 (SELECT count(*)::int FROM supplier_request_items i
                  WHERE i.request_no = r.request_no) AS items,
                 ARRAY(SELECT b.seq FROM supplier_request_breaks b
                       WHERE b.request_no = r.request_no ORDER BY b.seq) AS seqs
          FROM supplier_requests r WHERE r.request_no = ${requestNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeState), Effect.orDie);
        if (!row) {
          return yield* new NotFound({ entity: "SupplierRequest", key: String(requestNo) });
        }
        return row;
      });
      const refuse = (requestNo: number, message: string) =>
        new InvalidState({ entity: "SupplierRequest", key: String(requestNo), message });

      /** Checks each item's spec and says what it is; the description defaults to the spec's. */
      const resolveItems = Effect.fn("SupplierRequests.resolveItems")(function* (
        items: ReadonlyArray<SupplierRequestItemInput>,
      ) {
        const resolved: Array<ResolvedItem> = [];
        for (const [index, item] of items.entries()) {
          let spec: { readonly id: number; readonly description: string } | undefined;
          if (item.specNo !== undefined) {
            [spec] = yield* sql`
              SELECT s.id, coalesce(v.description, '') AS description
              FROM specs s
              LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
              WHERE s.item_no = ${item.specNo}
            `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie);
            if (!spec) return yield* new NotFound({ entity: "Spec", key: item.specNo });
          }
          const description = (item.description ?? "").trim() || spec?.description || "";
          if (description === "") {
            return yield* new ValidationFailed({
              message:
                items.length === 1
                  ? "Say what the supplier is to price"
                  : `Say what item ${index + 1} is: an item number or a description`,
            });
          }
          for (const b of item.breaks) {
            yield* references.check("unitCode", "unit", b.unitCode ?? "EAC");
          }
          resolved.push({ specId: spec?.id ?? null, description, breaks: item.breaks });
        }
        return resolved;
      });

      /** Replaces a request's kit list and quantities; the request row keeps the first item. */
      const writeItems = Effect.fn("SupplierRequests.writeItems")(function* (
        requestNo: number,
        items: ReadonlyArray<ResolvedItem>,
      ) {
        yield* sql`DELETE FROM supplier_request_breaks WHERE request_no = ${requestNo}`.pipe(
          Effect.orDie,
        );
        yield* sql`DELETE FROM supplier_request_items WHERE request_no = ${requestNo}`.pipe(
          Effect.orDie,
        );
        let seq = 0;
        for (const [index, item] of items.entries()) {
          yield* sql`
            INSERT INTO supplier_request_items (request_no, seq, spec_id, description)
            VALUES (${requestNo}, ${index + 1}, ${item.specId}, ${item.description})
          `.pipe(Effect.orDie);
          for (const b of item.breaks) {
            seq += 1;
            yield* sql`
              INSERT INTO supplier_request_breaks
                (request_no, seq, item_seq, quantity, unit_code)
              VALUES (${requestNo}, ${seq}, ${index + 1}, ${b.quantity}, ${b.unitCode ?? "EAC"})
            `.pipe(Effect.orDie);
          }
        }
        const first = items[0]!;
        yield* sql`
          UPDATE supplier_requests SET spec_id = ${first.specId}, description = ${first.description}
          WHERE request_no = ${requestNo}
        `.pipe(Effect.orDie);
      });

      /** One item given as `specNo`, `description` and `breaks`, or a kit list as `items`. */
      const itemsOf = (input: {
        readonly specNo?: string;
        readonly description?: string;
        readonly breaks?: ReadonlyArray<SupplierRequestBreakInput>;
        readonly items?: ReadonlyArray<SupplierRequestItemInput>;
      }): Effect.Effect<ReadonlyArray<SupplierRequestItemInput>, ValidationFailed> => {
        if (input.items !== undefined) {
          if (
            input.specNo !== undefined ||
            input.description !== undefined ||
            input.breaks !== undefined
          ) {
            return Effect.fail(
              new ValidationFailed({
                message: "Give the items to price, or one item's quantities, not both",
              }),
            );
          }
          return Effect.succeed(input.items);
        }
        if (input.breaks === undefined) {
          return Effect.fail(new ValidationFailed({ message: "Enter at least one quantity" }));
        }
        return Effect.succeed([
          {
            ...(input.specNo !== undefined ? { specNo: input.specNo } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            breaks: input.breaks,
          },
        ]);
      };

      const create = Effect.fn("SupplierRequests.create")(
        function* (input: CreateSupplierRequestInput) {
          const [supplier] = yield* sql`
            SELECT inactive FROM suppliers WHERE code = ${input.supplierCode}
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ inactive: Schema.Boolean }))),
            ),
            Effect.orDie,
          );
          if (!supplier)
            return yield* new NotFound({ entity: "Supplier", key: input.supplierCode });
          if (supplier.inactive) {
            return yield* new InvalidState({
              entity: "Supplier",
              key: input.supplierCode,
              message: "The supplier is inactive",
            });
          }
          const { quoteNo } = input;
          const [quote] =
            quoteNo === undefined
              ? []
              : yield* sql`SELECT id FROM quotes WHERE quote_no = ${quoteNo}`.pipe(
                  Effect.flatMap(
                    Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int }))),
                  ),
                  Effect.orDie,
                );
          if (quoteNo !== undefined && !quote) {
            return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
          }
          const items = yield* resolveItems(yield* itemsOf(input));
          const [row] = yield* sql`
            INSERT INTO supplier_requests ${sql.insert({
              supplier_code: input.supplierCode,
              spec_id: items[0]!.specId,
              description: items[0]!.description,
              notes: (input.notes ?? "").trim(),
              reply_by: input.replyBy ?? null,
              quote_id: quote?.id ?? null,
              created_by: yield* actorId,
            })}
            RETURNING request_no AS "requestNo"
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ requestNo: Schema.Int }))),
            ),
            Effect.orDie,
          );
          yield* writeItems(row!.requestNo, items);
          return yield* get(row!.requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("SupplierRequests.update")(
        function* (input: UpdateSupplierRequestInput) {
          const state = yield* lock(input.requestNo);
          if (state.status !== "draft") {
            return yield* refuse(
              input.requestNo,
              `Request ${input.requestNo} is ${state.status}: only a draft can be changed`,
            );
          }
          const oneItem = input.description !== undefined || input.breaks !== undefined;
          if (input.items !== undefined && oneItem) {
            return yield* new ValidationFailed({
              message: "Give the items to price, or one item's changes, not both",
            });
          }
          if (oneItem && state.items > 1) {
            return yield* new ValidationFailed({
              message: `Request ${input.requestNo} lists ${state.items} items: change the list of items`,
            });
          }
          if (input.description !== undefined && input.description.trim() === "") {
            return yield* new ValidationFailed({ message: "Say what the supplier is to price" });
          }
          const patch: Record<string, unknown> = {};
          if (input.notes !== undefined) patch.notes = input.notes.trim();
          if (input.replyBy !== undefined) patch.reply_by = input.replyBy;
          if (Object.keys(patch).length > 0) {
            yield* sql`
              UPDATE supplier_requests SET ${sql.update(patch)}
              WHERE request_no = ${input.requestNo}
            `.pipe(Effect.orDie);
          }
          if (input.items !== undefined) {
            yield* writeItems(input.requestNo, yield* resolveItems(input.items));
          }
          // A one-item request: its item keeps its spec; its description or quantities change.
          if (input.description !== undefined) {
            const description = input.description.trim();
            yield* sql`
              UPDATE supplier_request_items SET description = ${description}
              WHERE request_no = ${input.requestNo} AND seq = 1
            `.pipe(Effect.orDie);
            yield* sql`
              UPDATE supplier_requests SET description = ${description}
              WHERE request_no = ${input.requestNo}
            `.pipe(Effect.orDie);
          }
          if (input.breaks !== undefined) {
            for (const b of input.breaks) {
              yield* references.check("unitCode", "unit", b.unitCode ?? "EAC");
            }
            yield* sql`DELETE FROM supplier_request_breaks WHERE request_no = ${input.requestNo}`.pipe(
              Effect.orDie,
            );
            for (const [index, b] of input.breaks.entries()) {
              yield* sql`
                INSERT INTO supplier_request_breaks
                  (request_no, seq, item_seq, quantity, unit_code)
                VALUES (${input.requestNo}, ${index + 1}, 1, ${b.quantity}, ${b.unitCode ?? "EAC"})
              `.pipe(Effect.orDie);
            }
          }
          return yield* get(input.requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const recordSent = Effect.fn("SupplierRequests.recordSent")(
        function* (input: {
          readonly requestNo: number;
          readonly method: PurchaseOrderSendMethod;
          readonly sentTo?: string;
        }) {
          const state = yield* lock(input.requestNo);
          if (state.status === "cancelled" || state.status === "replied") {
            return yield* refuse(input.requestNo, `Request ${input.requestNo} is ${state.status}`);
          }
          yield* sql`
            UPDATE supplier_requests
            SET sent_at = now(), sent_by = ${yield* actorId}, sent_method = ${input.method},
                sent_to = ${input.sentTo?.trim() ?? ""}
            WHERE request_no = ${input.requestNo}
          `.pipe(Effect.orDie);
          return yield* get(input.requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const recordReply = Effect.fn("SupplierRequests.recordReply")(
        function* (input: {
          readonly requestNo: number;
          readonly repliedOn?: IsoDate;
          readonly prices: ReadonlyArray<{ readonly seq: number; readonly price: number }>;
          readonly note?: string;
        }) {
          const state = yield* lock(input.requestNo);
          if (state.status === "cancelled") {
            return yield* refuse(input.requestNo, `Request ${input.requestNo} is cancelled`);
          }
          const unknown = input.prices.find((p) => !state.seqs.includes(p.seq));
          if (unknown) {
            return yield* new ValidationFailed({
              message: `Request ${input.requestNo} has no quantity ${unknown.seq}`,
            });
          }
          if (input.prices.length === 0) {
            return yield* new ValidationFailed({
              message: "Enter a price for at least one quantity",
            });
          }
          // Only those left out, so a price corrected shows in History from what it was.
          yield* sql`
            UPDATE supplier_request_breaks SET price = NULL
            WHERE request_no = ${input.requestNo}
              AND seq NOT IN ${sql.in(input.prices.map((p) => p.seq))}
          `.pipe(Effect.orDie);
          for (const p of input.prices) {
            yield* sql`
              UPDATE supplier_request_breaks SET price = ${p.price}
              WHERE request_no = ${input.requestNo} AND seq = ${p.seq}
            `.pipe(Effect.orDie);
          }
          yield* sql`
            UPDATE supplier_requests
            SET replied_on = coalesce(${input.repliedOn ?? null}::date, current_date),
                reply_note = ${input.note?.trim() ?? ""}
            WHERE request_no = ${input.requestNo}
          `.pipe(Effect.orDie);
          // Correcting a price is no news.
          if (state.status !== "replied") yield* notices.replied(input.requestNo);
          return yield* get(input.requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
        runAfterCommit,
      );

      const cancel = Effect.fn("SupplierRequests.cancel")(
        function* (requestNo: number) {
          const state = yield* lock(requestNo);
          if (state.status === "cancelled") {
            return yield* refuse(requestNo, `Request ${requestNo} is already cancelled`);
          }
          yield* sql`
            UPDATE supplier_requests SET cancelled_at = now() WHERE request_no = ${requestNo}
          `.pipe(Effect.orDie);
          return yield* get(requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return SupplierRequests.of({ list, get, create, update, recordSent, recordReply, cancel });
    }),
  ).pipe(Layer.provide(SupplierRequestNotices.layer));
}
