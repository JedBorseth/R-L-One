import { OrderEntrySettings } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(OrderEntrySettings));

/** How a new order is filled in (`system_parameters`): the screens read it, never the server. */
export class OrderEntrySettingsRepo extends Context.Service<
  OrderEntrySettingsRepo,
  {
    readonly get: Effect.Effect<OrderEntrySettings>;
    readonly set: (input: {
      readonly sendForBoardDecision: boolean;
    }) => Effect.Effect<OrderEntrySettings>;
  }
>()("rl-one/reference/OrderEntrySettingsRepo") {
  static readonly layer = Layer.effect(
    OrderEntrySettingsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const columns = sql`send_for_board_decision AS "sendForBoardDecision"`;
      const get = sql`SELECT ${columns} FROM system_parameters`.pipe(
        Effect.flatMap(decodeRows),
        Effect.orDie,
        Effect.map((rows) => rows[0]!),
      );
      const set = Effect.fn("OrderEntrySettingsRepo.set")(function* (input: {
        readonly sendForBoardDecision: boolean;
      }) {
        const [row] = yield* sql`
          INSERT INTO system_parameters (id, send_for_board_decision, updated_at)
          VALUES (true, ${input.sendForBoardDecision}, now())
          ON CONFLICT (id) DO UPDATE
          SET send_for_board_decision = excluded.send_for_board_decision, updated_at = now()
          RETURNING ${columns}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        return row!;
      });
      return OrderEntrySettingsRepo.of({ get, set });
    }),
  );
}
