import {
  type CreateCreditOverridePayload,
  CreditOverride,
  type CreditOverrideKind,
  type CurrentUser,
  InvalidState,
  type ListCreditOverridesPayload,
  NotFound,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeOverrides = Schema.decodeUnknownEffect(Schema.Array(CreditOverride));

/**
 * For a customer on stop: the override that lets this order or despatch through, used up by
 * it, or `false` when there is none. An order already let through (`orderNo`) keeps its
 * override for the lines added to it later. A new order or despatch claims an open override
 * with no reference yet; `bindCreditOverrides` writes the number once it has one. Joins the
 * caller's transaction, so a write that fails afterwards leaves the override open.
 */
export const claimCreditOverride = (
  sql: SqlClient.SqlClient,
  customerCode: string,
  kind: CreditOverrideKind,
  orderNo?: number,
) =>
  Effect.gen(function* () {
    if (orderNo !== undefined) {
      const bound = yield* sql`
        SELECT id FROM credit_overrides
        WHERE customer_code = ${customerCode} AND kind = ${kind} AND used_ref = ${orderNo}
          AND cancelled_at IS NULL
      `.pipe(Effect.flatMap(decodeIds));
      if (bound.length > 0) return true;
    }
    const usedBy = yield* actorId;
    const claimed = yield* sql`
      UPDATE credit_overrides
      SET used_at = now(), used_by = ${usedBy}, used_ref = ${orderNo ?? null}
      WHERE id = (
        SELECT id FROM credit_overrides
        WHERE customer_code = ${customerCode} AND kind = ${kind}
          AND used_at IS NULL AND cancelled_at IS NULL
        ORDER BY id LIMIT 1
        FOR UPDATE
      )
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return claimed.length > 0;
  }).pipe(Effect.orDie, Effect.withSpan("finance.claimCreditOverride"));

/** Who gave the override the next order or despatch of customer `code` would use, by name. */
export const OPEN_OVERRIDE_BY = (code: string, kind: CreditOverrideKind) => `
  SELECT coalesce(nullif(ou.name, ''), ou.email, '')
  FROM credit_overrides cro LEFT JOIN auth_user ou ON ou.id = cro.created_by
  WHERE cro.customer_code = ${code} AND cro.kind = '${kind}'
    AND cro.used_at IS NULL AND cro.cancelled_at IS NULL
  ORDER BY cro.id LIMIT 1`;

/** Records `ref` (the new order or BOL) on the override this transaction claimed for it. */
export const bindCreditOverrides = (
  sql: SqlClient.SqlClient,
  customerCode: string,
  kind: CreditOverrideKind,
  ref: number,
) =>
  sql`
    UPDATE credit_overrides SET used_ref = ${ref}
    WHERE customer_code = ${customerCode} AND kind = ${kind}
      AND used_at IS NOT NULL AND used_ref IS NULL AND cancelled_at IS NULL
  `.pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("finance.bindCreditOverrides"));

const SELECT = `
  SELECT o.id, o.customer_code AS "customerCode", c.name AS "customerName",
         c.credit_status AS "creditStatus", o.kind, o.reason,
         CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled'
              WHEN o.used_at IS NOT NULL THEN 'used'
              ELSE 'open' END AS status,
         coalesce(cu.name, '') AS "createdBy", o.created_at AS "createdAt",
         o.used_at AS "usedAt", o.used_ref AS "usedRef",
         o.cancelled_at AS "cancelledAt", xu.name AS "cancelledBy"
  FROM credit_overrides o
  JOIN customers c ON c.code = o.customer_code
  LEFT JOIN auth_user cu ON cu.id = o.created_by
  LEFT JOIN auth_user xu ON xu.id = o.cancelled_by`;

/** PCKs017 Override Credit Check: the list, adding one and cancelling an unused one. */
export class CreditOverrides extends Context.Service<
  CreditOverrides,
  {
    readonly list: (
      input: ListCreditOverridesPayload & PageBounds,
    ) => Effect.Effect<ReadonlyArray<typeof CreditOverride.Type>>;
    readonly create: (
      input: CreateCreditOverridePayload,
    ) => Effect.Effect<typeof CreditOverride.Type, NotFound | InvalidState, CurrentUser>;
    readonly cancel: (
      id: number,
    ) => Effect.Effect<typeof CreditOverride.Type, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/finance/CreditOverrides") {
  static readonly layer = Layer.effect(
    CreditOverrides,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const one = (id: number) =>
        sql`${sql.literal(SELECT)} WHERE o.id = ${id}`.pipe(
          Effect.flatMap(decodeOverrides),
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

      const list = (input: ListCreditOverridesPayload & PageBounds) =>
        sql`
          ${sql.literal(SELECT)}
          WHERE ${sql.and([
            ...(input.customerCode === undefined
              ? []
              : [sql`o.customer_code = ${input.customerCode}`]),
            ...(input.status === "open"
              ? [sql`o.used_at IS NULL AND o.cancelled_at IS NULL`]
              : input.status === "used"
                ? [sql`o.used_at IS NOT NULL AND o.cancelled_at IS NULL`]
                : input.status === "cancelled"
                  ? [sql`o.cancelled_at IS NOT NULL`]
                  : []),
          ])}
          ORDER BY o.created_at DESC, o.id DESC
          LIMIT ${input.limit ?? 500} OFFSET ${input.offset ?? 0}
        `.pipe(
          Effect.flatMap(decodeOverrides),
          Effect.orDie,
          Effect.withSpan("CreditOverrides.list"),
        );

      const create = Effect.fn("CreditOverrides.create")(
        function* (input: CreateCreditOverridePayload) {
          const id = yield* sql.withTransaction(
            Effect.gen(function* () {
              const customers = yield* sql`
                SELECT 1 AS id FROM customers WHERE code = ${input.customerCode} FOR UPDATE
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
              if (customers.length === 0) {
                return yield* new NotFound({ entity: "Customer", key: input.customerCode });
              }
              const open = yield* sql`
                SELECT id FROM credit_overrides
                WHERE customer_code = ${input.customerCode} AND kind = ${input.kind}
                  AND used_at IS NULL AND cancelled_at IS NULL
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
              if (open.length > 0) {
                return yield* new InvalidState({
                  entity: "Customer",
                  key: input.customerCode,
                  message: `${input.customerCode} already has an unused ${input.kind} override`,
                });
              }
              const [row] = yield* sql`
                INSERT INTO credit_overrides (customer_code, kind, reason, created_by)
                VALUES (${input.customerCode}, ${input.kind}, ${input.reason}, ${yield* actorId})
                RETURNING id
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
              return row!.id;
            }),
          );
          return (yield* one(id))!;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancel = Effect.fn("CreditOverrides.cancel")(
        function* (id: number) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const current = yield* one(id);
              if (!current)
                return yield* new NotFound({ entity: "CreditOverride", key: String(id) });
              if (current.status !== "open") {
                return yield* new InvalidState({
                  entity: "CreditOverride",
                  key: String(id),
                  message:
                    current.status === "used"
                      ? "This override has been used, so it stays on record"
                      : "This override is already cancelled",
                });
              }
              yield* sql`
                UPDATE credit_overrides
                SET cancelled_at = now(), cancelled_by = ${yield* actorId}
                WHERE id = ${id} AND used_at IS NULL AND cancelled_at IS NULL
              `.pipe(Effect.orDie);
            }),
          );
          return (yield* one(id))!;
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return CreditOverrides.of({ list, create, cancel });
    }),
  );
}
