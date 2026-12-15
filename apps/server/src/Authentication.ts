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

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));

/**
 * Reads the signed-in user from the header the website's `/rpc` proxy sets
 * after it checks the session cookie and looks up the user's roles. The backend
 * worker is reachable only through that proxy (it has no public URL), so the
 * header can be trusted here.
 *
 * Then checks the call against `RPC_PERMISSIONS`: a user without the permission
 * the RPC needs (including a pending or disabled user, who has none) gets
 * `Forbidden`. An RPC missing from the map is refused too, though the map's type
 * makes that a compile error.
 */
export const AuthenticationLive = Layer.succeed(Authentication, (effect, { headers, rpc }) => {
  const raw = headers[STAFF_USER_HEADER];
  const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
  return Option.match(user, {
    onNone: () => Effect.fail(new Unauthorized()),
    onSome: (user) => {
      const name = rpc._tag as RpcName;
      if (!(name in RPC_PERMISSIONS) || !canCall(user.permissions, name)) {
        return Effect.fail(new Forbidden({ permission: RPC_PERMISSIONS[name] ?? "unknown" }));
      }
      return Effect.provideService(effect, CurrentUser, user);
    },
  });
});
