import { CurrentUser, EDITING_LAPSES_MS, PageEditingRpcs, PageEditor } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeEditors = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ userId: Schema.String, name: Schema.String })),
);

/** Who is editing which page (docs/live-updates.md). Requires `SqlClient`. */
export const PageEditingHandlers = PageEditingRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const lapsed = sql`now() - ${EDITING_LAPSES_MS / 1000} * interval '1 second'`;
    return {
      listPageEditors: Effect.fn("listPageEditors")(function* ({ page }) {
        const user = yield* CurrentUser;
        const rows = yield* sql`
          SELECT u.id AS "userId", coalesce(nullif(trim(u.name), ''), u.email) AS name
          FROM page_editors e JOIN auth_user u ON u.id = e.user_id
          WHERE e.page = ${page} AND e.user_id <> ${user.id} AND e.seen_at > ${lapsed}
          GROUP BY u.id
          ORDER BY min(e.started_at), u.id`.pipe(Effect.flatMap(decodeEditors), Effect.orDie);
        return rows.map((row) => new PageEditor(row));
      }),
      setPageEditing: Effect.fn("setPageEditing")(function* ({ page, tab, editing }) {
        const user = yield* CurrentUser;
        if (!editing) {
          yield* sql`
            DELETE FROM page_editors
            WHERE page = ${page} AND tab = ${tab} AND user_id = ${user.id}`.pipe(Effect.orDie);
          return;
        }
        // Clears the lapsed first, so a tab back after a long sleep counts as starting again.
        yield* sql`DELETE FROM page_editors WHERE seen_at <= ${lapsed}`.pipe(Effect.orDie);
        yield* sql`
          INSERT INTO page_editors ${sql.insert({ page, tab, user_id: user.id })}
          ON CONFLICT (page, tab) DO UPDATE SET seen_at = now()
          WHERE page_editors.user_id = excluded.user_id`.pipe(Effect.orDie);
      }),
    };
  }),
);
