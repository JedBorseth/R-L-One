import {
  type CurrentUser,
  ItemAccounts,
  NotFound,
  type SetItemAccountsPayload,
  type UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ItemAccounts));
const decodeParts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      specId: Schema.NullOr(Schema.Int),
      incomeAccount: Schema.NullOr(Schema.String),
    }),
  ),
);

/**
 * The accounts of items and stock parts that have their own, over their style's
 * (`income_account_rules`): the exceptions, most of them kept from the accounting system's item
 * list when its stock was loaded. An item's belong to the item, whichever version is made.
 */
export class ItemAccountsRepo extends Context.Service<
  ItemAccountsRepo,
  {
    readonly list: Effect.Effect<ReadonlyArray<ItemAccounts>>;
    readonly set: (
      input: SetItemAccountsPayload,
    ) => Effect.Effect<ReadonlyArray<ItemAccounts>, NotFound | UnknownReference, CurrentUser>;
  }
>()("rl-one/finance/ItemAccountsRepo") {
  static readonly layer = Layer.effect(
    ItemAccountsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const list = sql`
        SELECT x.*
        FROM (
          SELECT DISTINCT ON (a.id) p.id AS "partId", p.part_no AS "partNo",
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
                 pa.style_no AS "styleNo", a.income_account AS "incomeAccount",
                 a.asset_account AS "assetAccount", a.cost_account AS "costAccount",
                 pa.rule_income AS "styleIncomeAccount", pa.rule_asset AS "styleAssetAccount",
                 pa.rule_cost AS "styleCostAccount",
                 (coalesce(a.income_account <> pa.rule_income, a.income_account IS NOT NULL)
                  OR (a.asset_account <> '' AND a.asset_account <> pa.rule_asset)
                  OR (a.cost_account <> '' AND a.cost_account <> pa.rule_cost)) AS differs
          FROM item_accounts a
          LEFT JOIN spec_versions sv ON sv.spec_id = a.spec_id
          JOIN parts p ON p.id = a.part_id OR p.spec_version_id = sv.id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN part_accounts pa ON pa.part_id = p.id
          ORDER BY a.id, v.version_no DESC NULLS LAST, p.id
        ) x
        ORDER BY x.differs DESC, x."partNo"
        LIMIT 5000
      `.pipe(Effect.flatMap(decodeRows), Effect.orDie, Effect.withSpan("ItemAccountsRepo.list"));

      const set = Effect.fn("ItemAccountsRepo.set")(
        function* (input: SetItemAccountsPayload) {
          const [part] = yield* sql`
            SELECT v.spec_id AS "specId", pa.own_income AS "incomeAccount"
            FROM parts p
            JOIN part_accounts pa ON pa.part_id = p.id
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE p.id = ${input.partId}
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          if (!part) return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          // The one it has may have been retired since.
          if (input.incomeAccount !== part.incomeAccount) {
            yield* references.check("incomeAccount", "income_account", input.incomeAccount);
          }
          const assetAccount = input.assetAccount.trim();
          const costAccount = input.costAccount.trim();
          const column = sql.literal(part.specId === null ? "part_id" : "spec_id");
          const owner = part.specId ?? input.partId;
          if (input.incomeAccount === null && assetAccount === "" && costAccount === "") {
            yield* sql`DELETE FROM item_accounts WHERE ${column} = ${owner}`.pipe(Effect.orDie);
          } else {
            yield* sql`
              INSERT INTO item_accounts (${column}, income_account, asset_account, cost_account,
                                         updated_by)
              VALUES (${owner}, ${input.incomeAccount}, ${assetAccount}, ${costAccount},
                      ${yield* actorId})
              ON CONFLICT (${column}) DO UPDATE
              SET income_account = excluded.income_account,
                  asset_account = excluded.asset_account, cost_account = excluded.cost_account,
                  updated_by = excluded.updated_by, updated_at = now()
            `.pipe(Effect.orDie);
          }
          return yield* list;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return ItemAccountsRepo.of({ list, set });
    }),
  );
}
