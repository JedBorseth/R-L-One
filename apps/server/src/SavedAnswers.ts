import { SAVE_KEY_HEADER, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type { Headers } from "effect/http/Headers";
import type { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/** A key the browser could have made: a UUID, or anything as short. */
const isKey = (key: string | undefined): key is string =>
  key !== undefined && key.length >= 8 && key.length <= 100;

/** Each RPC's answer as JSON, both ways. */
const codecs = new WeakMap<object, ReturnType<typeof codecOf>>();
const codecOf = (schema: Schema.Top) => {
  const json = Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, unknown>;
  return { encode: Schema.encodeUnknownEffect(json), decode: Schema.decodeUnknownEffect(json) };
};
const codecFor = (schema: Schema.Top) => {
  let codec = codecs.get(schema);
  if (codec === undefined) {
    codec = codecOf(schema);
    codecs.set(schema, codec);
  }
  return codec;
};

/**
 * Runs a save once for each `SAVE_KEY_HEADER` the browser sends (docs/saves-once.md). It goes
 * inside the save's own transaction (`asActor`), so the key and what was saved are kept or
 * undone together: a save that failed can be tried again under the same key, and one whose
 * answer was lost on the way back answers the same again and changes nothing. A second press
 * that arrives while the first is still saving waits for it at the `INSERT`.
 *
 * Answers a day old are cleared a few at a time, as new ones are kept.
 */
export const savedOnce =
  (sql: SqlClient.SqlClient, user: StaffUser, rpc: Rpc.AnyWithProps, headers: Headers) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    const key = headers[SAVE_KEY_HEADER];
    if (!isKey(key)) return effect;
    const mine = sql`user_id = ${user.id} AND rpc = ${rpc._tag} AND save_key = ${key}`;
    const codec = codecFor(rpc.successSchema);
    return Effect.gen(function* () {
      const first = yield* sql`
        WITH cleared AS (
          DELETE FROM saved_answers WHERE ctid = ANY (ARRAY(
            SELECT ctid FROM saved_answers WHERE saved_at < now() - interval '1 day'
            LIMIT 20 FOR UPDATE SKIP LOCKED
          ))
        )
        INSERT INTO saved_answers (user_id, rpc, save_key)
        VALUES (${user.id}, ${rpc._tag}, ${key})
        ON CONFLICT DO NOTHING
        RETURNING save_key
      `.pipe(Effect.orDie);
      if (first.length > 0) {
        const answer = yield* effect;
        const json = JSON.stringify(yield* codec.encode(answer).pipe(Effect.orDie));
        yield* sql`UPDATE saved_answers SET answer = ${json ?? null} WHERE ${mine}`.pipe(
          Effect.orDie,
        );
        return answer;
      }
      const [saved] = yield* sql<{ readonly answer: string | null }>`
        SELECT answer FROM saved_answers WHERE ${mine}
      `.pipe(Effect.orDie);
      const json = saved?.answer ?? null;
      return (yield* codec
        .decode(json === null ? undefined : JSON.parse(json))
        .pipe(Effect.orDie)) as A;
    });
  };
