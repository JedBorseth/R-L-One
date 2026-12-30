import {
  type CurrentUser,
  earnsIncome,
  IncomeAccountRule,
  keepsStock,
  NotFound,
  type SetIncomeAccountRulePayload,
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

const decodeSaved = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      incomeAccount: Schema.NullOr(Schema.String),
      assetAccount: Schema.String,
      costAccount: Schema.String,
    }),
  ),
);
const decodeRules = Schema.decodeUnknownEffect(Schema.Array(IncomeAccountRule));

/**
 * Which income account an invoice line is charged to when nobody chose one: by the style of the
 * item it bills, or by what the line is (pallets, an order's charges, freight, a deposit).
 * `InvoiceStore.insertLine` reads the rules; a line keeps the account it was raised with.
 * Beside it, the account that stock of the style (or board, rolls, supplies) is held in and the
 * one it is charged to once sold: the stock valuation and the invoice export give those. An item
 * with accounts of its own (`item_accounts`) keeps to them.
 */
export class IncomeAccountRules extends Context.Service<
  IncomeAccountRules,
  {
    readonly list: Effect.Effect<ReadonlyArray<IncomeAccountRule>>;
    readonly set: (
      input: SetIncomeAccountRulePayload,
    ) => Effect.Effect<
      ReadonlyArray<IncomeAccountRule>,
      NotFound | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/finance/IncomeAccountRules") {
  static readonly layer = Layer.effect(
    IncomeAccountRules,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      // A style no longer live stays listed while it has a rule, so the rule can be seen and
      // taken off: an open order can still ship its items.
      const list = sql`
        SELECT x.applies_to AS "appliesTo", x.style_no AS "styleNo",
               x.description AS "styleDescription", r.income_account AS "incomeAccount",
               coalesce(a.description, '') AS "incomeAccountName",
               coalesce(a.active, true) AS "accountActive",
               coalesce(r.asset_account, '') AS "assetAccount",
               coalesce(r.cost_account, '') AS "costAccount"
        FROM (
          SELECT 'style' AS applies_to, st.style_no, min(st.description) AS description, 0 AS seq
          FROM styles st
          GROUP BY st.style_no
          HAVING bool_or(st.live)
              OR EXISTS (SELECT 1 FROM income_account_rules o
                         WHERE o.applies_to = 'style' AND o.style_no = st.style_no)
          UNION ALL
          SELECT v.applies_to, '', '', v.seq
          FROM (VALUES ('noStyle', 1), ('pallets', 2), ('orderCharge', 3), ('freight', 4),
                       ('deposits', 5), ('board', 6), ('rolls', 7), ('supplies', 8))
                 v (applies_to, seq)
        ) x
        LEFT JOIN income_account_rules r
          ON r.applies_to = x.applies_to AND r.style_no = x.style_no
        LEFT JOIN reference_codes a ON a.kind = r.income_account_k AND a.code = r.income_account
        ORDER BY x.seq, x.style_no
      `.pipe(Effect.flatMap(decodeRules), Effect.orDie, Effect.withSpan("IncomeAccountRules.list"));

      const set = Effect.fn("IncomeAccountRules.set")(
        function* (input: SetIncomeAccountRulePayload) {
          const styleNo = input.styleNo?.trim().toUpperCase() ?? "";
          if ((input.appliesTo === "style") !== (styleNo !== "")) {
            return yield* new ValidationFailed({
              message:
                styleNo === "" ? "Say which style" : "Only a style's account names a style number",
            });
          }
          if (input.appliesTo === "style") {
            const found =
              yield* sql`SELECT 1 AS ok FROM styles WHERE style_no = ${styleNo} LIMIT 1`.pipe(
                Effect.orDie,
              );
            if (found.length === 0) return yield* new NotFound({ entity: "Style", key: styleNo });
          }
          if (input.incomeAccount && !earnsIncome(input.appliesTo)) {
            return yield* new ValidationFailed({
              message: "Stock that is no item has no income account",
            });
          }
          const assetAccount = input.assetAccount?.trim();
          const costAccount = input.costAccount?.trim();
          if ((assetAccount || costAccount) && !keepsStock(input.appliesTo)) {
            return yield* new ValidationFailed({
              message: "A line that is not an item has no stock or cost account",
            });
          }
          const [saved] = yield* sql`
          SELECT income_account AS "incomeAccount", asset_account AS "assetAccount",
                 cost_account AS "costAccount"
          FROM income_account_rules
          WHERE applies_to = ${input.appliesTo} AND style_no = ${styleNo}
          FOR UPDATE
        `.pipe(Effect.flatMap(decodeSaved), Effect.orDie);
          const next = {
            incomeAccount:
              input.incomeAccount === undefined
                ? (saved?.incomeAccount ?? null)
                : input.incomeAccount,
            assetAccount: assetAccount ?? saved?.assetAccount ?? "",
            costAccount: costAccount ?? saved?.costAccount ?? "",
          };
          // The one it has may have been retired since.
          if (next.incomeAccount !== (saved?.incomeAccount ?? null)) {
            yield* references.check("incomeAccount", "income_account", next.incomeAccount);
          }
          if (next.incomeAccount === null && next.assetAccount === "" && next.costAccount === "") {
            yield* sql`
            DELETE FROM income_account_rules
            WHERE applies_to = ${input.appliesTo} AND style_no = ${styleNo}
          `.pipe(Effect.orDie);
          } else {
            yield* sql`
            INSERT INTO income_account_rules (applies_to, style_no, income_account, asset_account,
                                              cost_account, updated_by)
            VALUES (${input.appliesTo}, ${styleNo}, ${next.incomeAccount}, ${next.assetAccount},
                    ${next.costAccount}, ${yield* actorId})
            ON CONFLICT (applies_to, style_no) DO UPDATE
            SET income_account = excluded.income_account, asset_account = excluded.asset_account,
                cost_account = excluded.cost_account, updated_by = excluded.updated_by,
                updated_at = now()
          `.pipe(Effect.orDie);
          }
          return yield* list;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return IncomeAccountRules.of({ list, set });
    }),
  );
}
