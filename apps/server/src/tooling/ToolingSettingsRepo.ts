import { ToolingSettings } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(ToolingSettings));

/** How long a die or plate is kept unused (`system_parameters`): what the disposal list lists. */
export class ToolingSettingsRepo extends Context.Service<
  ToolingSettingsRepo,
  {
    readonly get: Effect.Effect<ToolingSettings>;
    readonly set: (input: { readonly keepMonths: number }) => Effect.Effect<ToolingSettings>;
  }
>()("rl-one/tooling/ToolingSettingsRepo") {
  static readonly layer = Layer.effect(
    ToolingSettingsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const columns = sql`tooling_keep_months AS "keepMonths"`;
      const get = sql`SELECT ${columns} FROM system_parameters`.pipe(
        Effect.flatMap(decodeRows),
        Effect.orDie,
        Effect.map((rows) => rows[0]!),
      );
      const set = Effect.fn("ToolingSettingsRepo.set")(function* (input: {
        readonly keepMonths: number;
      }) {
        const [row] = yield* sql`
          INSERT INTO system_parameters (id, tooling_keep_months, updated_at)
          VALUES (true, ${input.keepMonths}, now())
          ON CONFLICT (id) DO UPDATE
          SET tooling_keep_months = excluded.tooling_keep_months, updated_at = now()
          RETURNING ${columns}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        return row!;
      });
      return ToolingSettingsRepo.of({ get, set });
    }),
  );
}
