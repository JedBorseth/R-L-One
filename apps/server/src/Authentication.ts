import {
  Authentication,
  businessDate,
  CALLER_HEADER,
  CurrentUser,
  canCall,
  decodeSaidYes,
  doubtsAboutDates,
  Forbidden,
  isSave,
  permissionNeeded,
  RPC_PERMISSIONS,
  type RpcName,
  SAID_YES_HEADER,
  STAFF_USER_HEADER,
  StaffUser,
  Unauthorized,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import { type CallerVia, callerVia, nameActor } from "./history/session.ts";
import { savedOnce } from "./SavedAnswers.ts";
import { Analytics } from "./shared/Analytics.ts";
import { askFirst, SaidYes } from "./shared/AskFirst.ts";
import { afterCommit, finishOnceBegun, runAfterCommit } from "./shared/afterCommit.ts";
import { ChangeNotices } from "./watching/ChangeNotices.ts";

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));

/**
 * Runs a call that saves (`isSave`) as `user` for the record of changes
 * (docs/change-history.md): in one transaction that names them in `rlone.user_id`, which the
 * `change_history` triggers read, and says in `rlone.via_ai` whether an AI made the call for
 * them. The settings are transaction-local, so they never leak to the next call on a pooled
 * connection, and a handler's own transactions nest inside as savepoints.
 *
 * Reads run as they are: a transaction would make their parallel queries wait on one
 * connection, and add four statements to each. So do the lookups only those who may save can
 * make (`READS_ON_WRITE_PERMISSION`): one that has to undo trial writes, as
 * `previewOrderLineItemChange` does, opens a transaction of its own.
 *
 * Before it saves, whoever watches a record the call changed is told (`changes`,
 * docs/notifications.md); once it has saved, the pushes go out. It is saved even when whoever
 * sent it has gone by then (`finishOnceBegun`, docs/saves-once.md).
 */
export const asActor =
  (
    sql: SqlClient.SqlClient,
    changes: ChangeNotices["Service"],
    user: StaffUser,
    name: RpcName,
    via: CallerVia = "screen",
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    isSave(name)
      ? nameActor(sql, user, via).pipe(
          Effect.andThen(effect),
          Effect.tap(changes.send(user)),
          sql.withTransaction,
          Effect.catchIf(isSqlError, Effect.die),
          runAfterCommit,
          finishOnceBegun,
        )
      : effect;

/**
 * Records a write `user` made for usage analytics (docs/analytics.md), once it has saved: an
 * event named after the RPC, tagged with whether it came from a screen or from Claude. Reads
 * record nothing, as the browser already counts the screens people open.
 */
const recordUse = (user: StaffUser, name: RpcName, via: CallerVia) =>
  isSave(name)
    ? Analytics.use((analytics) =>
        afterCommit(
          analytics.capture({
            distinctId: user.id,
            event: name,
            properties: {
              via,
              roles: user.roles.join(","),
              preview_role: user.previewRole ?? null,
            },
          }),
        ),
      )
    : Effect.void;

/**
 * Reads the signed-in user from the header the website's `/rpc` proxy sets
 * after it checks the session cookie and looks up the user's roles. The backend
 * worker is reachable only through that proxy (it has no public URL), so the
 * header can be trusted here.
 *
 * Then checks the call against `RPC_PERMISSIONS`: a user without the permission
 * the RPC needs (including a pending or disabled user, who has none) gets
 * `Forbidden`. An RPC missing from the map is refused too, though the map's type
 * makes that a compile error. A save with a date that is probably a slip is asked about
 * (`DatesAsked.ts`). A call that saves runs `asActor` the user, and is recorded for usage
 * analytics once it has saved (`recordUse`). A save sent again because its answer was lost
 * answers the same again (`savedOnce`).
 */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* ChangeNotices;
    return Authentication.of((effect, { headers, payload, rpc }) => {
      const raw = headers[STAFF_USER_HEADER];
      const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
      return Option.match(user, {
        onNone: () => Effect.fail(new Unauthorized()),
        onSome: (user) => {
          const name = rpc._tag as RpcName;
          if (!(name in RPC_PERMISSIONS) || !canCall(user.permissions, name)) {
            return Effect.fail(
              new Forbidden({
                permission: name in RPC_PERMISSIONS ? permissionNeeded(name) : "unknown",
              }),
            );
          }
          const via = callerVia(headers[CALLER_HEADER]);
          // Asked once the save has run, so what can't be saved is refused and not asked about; its
          // transaction undoes it. Every RPC asked about has the question among its own errors.
          const askAboutDates = askFirst(doubtsAboutDates(name, payload, businessDate())).pipe(
            Effect.mapError((question) => question as never),
          );
          return Effect.tap(effect, () => askAboutDates).pipe(
            Effect.provideService(CurrentUser, user),
            Effect.provideService(SaidYes, decodeSaidYes(headers[SAID_YES_HEADER])),
            Effect.tap(() => recordUse(user, name, via)),
            isSave(name) ? savedOnce(sql, user, rpc, headers) : identity,
            asActor(sql, changes, user, name, via),
          );
        },
      });
    });
  }),
).pipe(Layer.provide(ChangeNotices.layer));
