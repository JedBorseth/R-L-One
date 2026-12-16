import {
  Authentication,
  CurrentUser,
  canCall,
  Forbidden,
  RPC_PERMISSIONS,
  type RpcName,
  STAFF_USER_HEADER,
  StaffUser,
  Unauthorized,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));

/**
 * RPCs that write although anyone who may read their area may call them: a driver's
 * deliveries, and a salesperson turning down a customer's request.
 */
const WRITES_ON_READ_PERMISSION: ReadonlySet<string> = new Set<RpcName>([
  "declineCustomerRequest",
  "recordDelivery",
  "markStopCalled",
]);

/**
 * Whether a call may change records: anything needing more than an area's `view` (or just
 * being signed in), and the few writes listed above.
 */
export const isWrite = (name: RpcName): boolean => {
  const permission = RPC_PERMISSIONS[name];
  return (
    WRITES_ON_READ_PERMISSION.has(name) ||
    !(permission === "signedIn" || permission.endsWith(".view"))
  );
};

/**
 * Runs a write call as `user` for the record of changes (docs/change-history.md): in one
 * transaction that names them in `rlone.user_id`, which the `change_history` triggers read.
 * The setting is transaction-local, so it never leaks to the next call on a pooled
 * connection, and a handler's own transactions nest inside as savepoints. Reads run as they
 * are: a transaction would make their parallel queries wait on one connection.
 */
export const asActor =
  (sql: SqlClient.SqlClient, user: StaffUser, name: RpcName) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    isWrite(name)
      ? sql`SELECT set_config('rlone.user_id', ${user.id}, true)`.pipe(
          Effect.andThen(effect),
          sql.withTransaction,
          Effect.catchIf(isSqlError, Effect.die),
        )
      : effect;

/**
 * Reads the signed-in user from the header the website's `/rpc` proxy sets
 * after it checks the session cookie and looks up the user's roles. The backend
 * worker is reachable only through that proxy (it has no public URL), so the
 * header can be trusted here.
 *
 * Then checks the call against `RPC_PERMISSIONS`: a user without the permission
 * the RPC needs (including a pending or disabled user, who has none) gets
 * `Forbidden`. An RPC missing from the map is refused too, though the map's type
 * makes that a compile error. A write runs `asActor` the user.
 */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return Authentication.of((effect, { headers, rpc }) => {
      const raw = headers[STAFF_USER_HEADER];
      const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
      return Option.match(user, {
        onNone: () => Effect.fail(new Unauthorized()),
        onSome: (user) => {
          const name = rpc._tag as RpcName;
          if (!(name in RPC_PERMISSIONS) || !canCall(user.permissions, name)) {
            return Effect.fail(new Forbidden({ permission: RPC_PERMISSIONS[name] ?? "unknown" }));
          }
          return Effect.provideService(effect, CurrentUser, user).pipe(asActor(sql, user, name));
        },
      });
    });
  }),
);
