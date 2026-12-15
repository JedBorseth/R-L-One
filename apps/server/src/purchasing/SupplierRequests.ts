import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  NotFound,
  type PurchaseOrderSendMethod,
  SupplierRequest,
  type SupplierRequestBreakInput,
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
import { References } from "../shared/References.ts";

const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(SupplierRequest));
const decodeSpecs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, description: Schema.String })),
);
const decodeState = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      seqs: Schema.Array(Schema.Int),
    }),
  ),
);

export interface ListSupplierRequestsInput {
  readonly supplierCode?: string;
  readonly specNo?: string;
  readonly status?: SupplierRequestStatus;
  readonly includeClosed?: boolean;
}

export interface CreateSupplierRequestInput {
  readonly supplierCode: string;
  readonly specNo?: string;
  readonly description?: string;
  readonly notes?: string;
  readonly replyBy?: IsoDate;
  readonly breaks: ReadonlyArray<SupplierRequestBreakInput>;
}

export interface UpdateSupplierRequestInput {
  readonly requestNo: number;
  readonly description?: string;
  readonly notes?: string;
  readonly replyBy?: IsoDate | null;
  readonly breaks?: ReadonlyArray<SupplierRequestBreakInput>;
}

type Errors = NotFound | UnknownReference | InvalidState | ValidationFailed;

const STATUS = `(CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled'
                      WHEN r.replied_on IS NOT NULL THEN 'replied'
                      WHEN r.sent_at IS NOT NULL THEN 'sent' ELSE 'draft' END)`;

/**
 * Supplier quote requests (domain SupplierRequest.ts; OrderlineBOX PCKt001dq and PCKp023):
 * asking a supplier to price an item at some quantities, recording how the request went and
 * the prices that came back.
 */
export class SupplierRequests extends Context.Service<
  SupplierRequests,
  {
    readonly list: (
      input: ListSupplierRequestsInput,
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
    }) => Effect.Effect<SupplierRequest, NotFound | InvalidState | ValidationFailed>;
    readonly cancel: (requestNo: number) => Effect.Effect<SupplierRequest, NotFound | InvalidState>;
  }
>()("rl-one/purchasing/SupplierRequests") {
  static readonly layer = Layer.effect(
    SupplierRequests,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const select = sql`
        SELECT r.request_no AS "requestNo", ${sql.literal(STATUS)} AS status,
               r.supplier_code AS "supplierCode", s.name AS "supplierName",
               coalesce(s.po_email, '') AS "supplierEmail",
               sp.item_no AS "specNo", sp.customer_code AS "customerCode",
               r.description, r.notes, r.reply_by::text AS "replyBy",
               coalesce((SELECT json_agg(json_build_object(
                          'seq', b.seq, 'quantity', b.quantity::float8,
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
      `;
      const decode = (rows: ReadonlyArray<unknown>) =>
        decodeRequests(
          rows.map((row) => {
            const r = row as Record<string, unknown>;
            return { ...r, breaks: typeof r.breaks === "string" ? JSON.parse(r.breaks) : r.breaks };
          }),
        ).pipe(Effect.orDie);

      const list = Effect.fn("SupplierRequests.list")(function* (input: ListSupplierRequestsInput) {
        const where = [
          ...(input.supplierCode ? [sql`r.supplier_code = ${input.supplierCode}`] : []),
          ...(input.specNo ? [sql`sp.item_no = ${input.specNo}`] : []),
          ...(input.status ? [sql`${sql.literal(STATUS)} = ${input.status}`] : []),
          ...(input.includeClosed || input.status
            ? []
            : [sql`r.cancelled_at IS NULL AND r.replied_on IS NULL`]),
        ];
        const rows = yield* sql`
          ${select} WHERE ${sql.and(where)} ORDER BY r.request_no DESC LIMIT 500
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

      const writeBreaks = Effect.fn("SupplierRequests.writeBreaks")(function* (
        requestNo: number,
        breaks: ReadonlyArray<SupplierRequestBreakInput>,
      ) {
        for (const b of breaks) {
          yield* references.check("unitCode", "unit", b.unitCode ?? "EAC");
        }
        yield* sql`DELETE FROM supplier_request_breaks WHERE request_no = ${requestNo}`.pipe(
          Effect.orDie,
        );
        for (const [index, b] of breaks.entries()) {
          yield* sql`
            INSERT INTO supplier_request_breaks (request_no, seq, quantity, unit_code)
            VALUES (${requestNo}, ${index + 1}, ${b.quantity}, ${b.unitCode ?? "EAC"})
          `.pipe(Effect.orDie);
        }
      });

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
          let spec: { readonly id: number; readonly description: string } | undefined;
          if (input.specNo !== undefined) {
            [spec] = yield* sql`
              SELECT s.id, coalesce(v.description, '') AS description
              FROM specs s
              LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
              WHERE s.item_no = ${input.specNo}
            `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie);
            if (!spec) return yield* new NotFound({ entity: "Spec", key: input.specNo });
          }
          const description = (input.description ?? "").trim() || spec?.description || "";
          if (description === "") {
            return yield* new ValidationFailed({ message: "Say what the supplier is to price" });
          }
          const [row] = yield* sql`
            INSERT INTO supplier_requests ${sql.insert({
              supplier_code: input.supplierCode,
              spec_id: spec?.id ?? null,
              description,
              notes: (input.notes ?? "").trim(),
              reply_by: input.replyBy ?? null,
              created_by: yield* actorId,
            })}
            RETURNING request_no AS "requestNo"
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ requestNo: Schema.Int }))),
            ),
            Effect.orDie,
          );
          yield* writeBreaks(row!.requestNo, input.breaks);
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
          const patch: Record<string, unknown> = {};
          if (input.description !== undefined) patch.description = input.description.trim();
          if (input.notes !== undefined) patch.notes = input.notes.trim();
          if (input.replyBy !== undefined) patch.reply_by = input.replyBy;
          if (Object.keys(patch).length > 0) {
            yield* sql`
              UPDATE supplier_requests SET ${sql.update(patch)}
              WHERE request_no = ${input.requestNo}
            `.pipe(Effect.orDie);
          }
          if (input.breaks !== undefined) yield* writeBreaks(input.requestNo, input.breaks);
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
          yield* sql`
            UPDATE supplier_request_breaks SET price = NULL WHERE request_no = ${input.requestNo}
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
          return yield* get(input.requestNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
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
  );
}
