import {
  Authentication,
  CurrentUser,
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
 * after it checks the session cookie. The backend worker is reachable only
 * through that proxy (it has no public URL), so the header can be trusted here.
 */
export const AuthenticationLive = Layer.succeed(Authentication, (effect, { headers }) => {
  const raw = headers[STAFF_USER_HEADER];
  const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
  return Option.match(user, {
    onNone: () => Effect.fail(new Unauthorized()),
    onSome: (user) => Effect.provideService(effect, CurrentUser, user),
  });
});
