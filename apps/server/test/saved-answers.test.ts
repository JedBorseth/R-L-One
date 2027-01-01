import { expect, layer } from "@effect/vitest";
import { type CustomerCode, RlOneRpcs, SAVE_KEY_HEADER } from "@rl-one/domain";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { RpcClient, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { Background } from "../src/shared/afterCommit.ts";
import { signedIn, testLayer, zz } from "./support.ts";

/** A call as the browser sends one that must save once. */
const under =
  (key: string) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(RpcClient.withHeaders({ [SAVE_KEY_HEADER]: key }), signedIn);

const newKey = () => crypto.randomUUID();

const contacts = (code: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT id FROM contacts WHERE customer_code = ${code}`;
    return rows.length;
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("saves sent again", (it) => {
  const customer = Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    const code = zz("SA") as CustomerCode;
    yield* client.createCustomer({ code, name: "ZZ Saved once" });
    return { client, code };
  });

  it.effect("answers a repeat from the first save, and changes nothing", () =>
    Effect.gen(function* () {
      const { client, code } = yield* customer;
      const key = newKey();
      const add = client.createContact({ customerCode: code, surname: "ZZ Once" });
      const first = yield* add.pipe(under(key));
      const again = yield* add.pipe(under(key));
      expect(again).toEqual(first);
      expect(yield* contacts(code)).toBe(1);

      // Pressed again on purpose, it goes under a new key.
      const second = yield* add.pipe(under(newKey()));
      expect(second.id).not.toBe(first.id);
      expect(yield* contacts(code)).toBe(2);
    }),
  );

  it.effect("saves once when both arrive together", () =>
    Effect.gen(function* () {
      const { client, code } = yield* customer;
      const add = client
        .createContact({ customerCode: code, surname: "ZZ Twice" })
        .pipe(under(newKey()));
      const [one, two] = yield* Effect.all([add, add], { concurrency: 2 });
      expect(one).toEqual(two);
      expect(yield* contacts(code)).toBe(1);
    }),
  );

  it.effect("lets a save that was refused be tried again under its key", () =>
    Effect.gen(function* () {
      const { client } = yield* customer;
      const code = zz("SA") as CustomerCode;
      const add = client
        .createContact({ customerCode: code, surname: "ZZ Later" })
        .pipe(under(newKey()));
      yield* Effect.flip(add);
      yield* client.createCustomer({ code, name: "ZZ Late customer" });
      expect((yield* add).surname).toBe("ZZ Later");
      expect(yield* contacts(code)).toBe(1);
    }),
  );

  it.effect("keeps no answer without a key, and clears those a day old", () =>
    Effect.gen(function* () {
      const { client, code } = yield* customer;
      const sql = yield* SqlClient.SqlClient;
      const old = newKey();
      yield* client.createContact({ customerCode: code, surname: "ZZ Old" }).pipe(under(old));
      yield* sql`
        UPDATE saved_answers SET saved_at = now() - interval '2 days' WHERE save_key = ${old}
      `;
      const kept = (key: string) => sql`SELECT 1 FROM saved_answers WHERE save_key = ${key}`;
      yield* client.createContact({ customerCode: code, surname: "ZZ Plain" }).pipe(signedIn);
      expect(yield* kept(old)).toHaveLength(1);
      yield* client.createContact({ customerCode: code, surname: "ZZ New" }).pipe(under(newKey()));
      expect(yield* kept(old)).toHaveLength(0);
    }),
  );

  it.effect("finishes a save whose caller has gone, as when the tab is closed on it", () =>
    Effect.gen(function* () {
      const { client, code } = yield* customer;
      const sql = yield* SqlClient.SqlClient;
      const gone = yield* Deferred.make<void>();
      const locked = yield* Deferred.make<number>();
      // Holds the save half way: it waits for the customer's row until the caller has gone.
      const holding = yield* Effect.gen(function* () {
        yield* sql`SELECT 1 FROM customers WHERE code = ${code} FOR UPDATE`;
        const [me] = yield* sql<{ readonly pid: number }>`SELECT pg_backend_pid() AS pid`;
        yield* Deferred.succeed(locked, me?.pid ?? 0);
        yield* Deferred.await(gone);
      }).pipe(sql.withTransaction, Effect.forkScoped);
      const pid = yield* Deferred.await(locked);
      const caller = yield* client
        .createContact({ customerCode: code, surname: "ZZ Left" })
        .pipe(signedIn, Effect.forkScoped);
      const aMoment = sql`SELECT pg_sleep(0.02)`;
      const held = sql`
        SELECT 1 FROM pg_stat_activity WHERE ${pid} = ANY (pg_blocking_pids(pid))
      `;
      while ((yield* held).length === 0) yield* aMoment;

      yield* Fiber.interrupt(caller);
      yield* Deferred.succeed(gone, undefined);
      yield* Fiber.join(holding);
      while ((yield* contacts(code)) === 0) yield* aMoment;
      expect(yield* contacts(code)).toBe(1);
    }).pipe(
      // As the Worker runs it: apart from the call (`waitUntil`).
      Effect.provideService(Background, (job) => Effect.asVoid(Effect.forkDetach(job))),
      Effect.scoped,
    ),
  );
});
