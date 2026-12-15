import type { UnknownReference } from "@rl-one/domain";
import { type CurrentUser, FloorOperator, InvalidState, OperatorAccount } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorEmail, actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";

const decodeOperators = Schema.decodeUnknownEffect(Schema.Array(FloorOperator));
const decodeAccounts = Schema.decodeUnknownEffect(Schema.Array(OperatorAccount));

const NOBODY = new FloorOperator({ operatorCode: null, operatorName: null });

/**
 * Which operator each Microsoft 365 account is: one account per operator, one operator per
 * account. Operators link themselves the first time they use a tablet, or the office does it
 * on Setup > Code tables; only the office changes a link.
 */
export class OperatorAccounts extends Context.Service<
  OperatorAccounts,
  {
    /** The signed-in account's operator; nulls when it has none or the code is retired. */
    readonly mine: Effect.Effect<FloorOperator, never, CurrentUser>;
    readonly linkMine: (
      operatorCode: string,
    ) => Effect.Effect<FloorOperator, InvalidState | UnknownReference, CurrentUser>;
    readonly list: Effect.Effect<ReadonlyArray<OperatorAccount>>;
    readonly set: (
      operatorCode: string,
      email: string | null,
    ) => Effect.Effect<
      ReadonlyArray<OperatorAccount>,
      InvalidState | UnknownReference,
      CurrentUser
    >;
  }
>()("rl-one/floor/OperatorAccounts") {
  static readonly layer = Layer.effect(
    OperatorAccounts,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const mine = Effect.gen(function* () {
        const email = yield* actorEmail;
        const rows = yield* sql`
          SELECT r.code AS "operatorCode", coalesce(nullif(r.description, ''), r.code) AS "operatorName"
          FROM operator_accounts a
          JOIN reference_codes r ON r.kind = 'operator' AND r.code = a.operator_code AND r.active
          WHERE a.email = ${email}
        `.pipe(Effect.flatMap(decodeOperators), Effect.orDie);
        return rows[0] ?? NOBODY;
      });

      const list = sql`
        SELECT a.operator_code AS "operatorCode",
               coalesce(nullif(r.description, ''), r.code) AS "operatorName", a.email,
               a.linked_at AS "linkedAt"
        FROM operator_accounts a
        JOIN reference_codes r ON r.kind = 'operator' AND r.code = a.operator_code
        ORDER BY "operatorName", a.operator_code
      `.pipe(Effect.flatMap(decodeAccounts), Effect.orDie);

      const inUse = (operatorCode: string, message: string) =>
        new InvalidState({ entity: "OperatorAccount", key: operatorCode, message });

      /** Inserts the link unless the account or the operator already has one. */
      const insert = Effect.fn("OperatorAccounts.insert")(function* (
        operatorCode: string,
        email: string,
      ) {
        const linkedBy = yield* actorId;
        const inserted = yield* sql`
          INSERT INTO operator_accounts ${sql.insert({
            email,
            operator_code: operatorCode,
            linked_by: linkedBy,
          })}
          ON CONFLICT DO NOTHING RETURNING email
        `.pipe(Effect.orDie);
        return inserted.length > 0;
      });

      const linkMine = Effect.fn("OperatorAccounts.linkMine")(function* (operatorCode: string) {
        yield* references.check("operatorCode", "operator", operatorCode);
        if (!(yield* insert(operatorCode, yield* actorEmail))) {
          const current = yield* mine;
          if (current.operatorCode === operatorCode) return current;
          return yield* inUse(
            operatorCode,
            current.operatorCode !== null
              ? `your account is already linked to ${current.operatorName}; the office can change it`
              : "that operator is linked to another account; the office can change it",
          );
        }
        return yield* mine;
      });

      const set = Effect.fn("OperatorAccounts.set")(function* (
        operatorCode: string,
        email: string | null,
      ) {
        if (email !== null) yield* references.check("operatorCode", "operator", operatorCode);
        yield* Effect.gen(function* () {
          yield* sql`DELETE FROM operator_accounts WHERE operator_code = ${operatorCode}`;
          if (email === null) return;
          if (!(yield* insert(operatorCode, email))) {
            return yield* inUse(operatorCode, `${email} is already linked to another operator`);
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* list;
      });

      return OperatorAccounts.of({ mine, linkMine, list, set });
    }),
  );
}
