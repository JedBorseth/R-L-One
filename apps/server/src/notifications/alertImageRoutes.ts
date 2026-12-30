import { CurrentUser, STAFF_ALERT_IMAGES_PATH, STAFF_USER_HEADER, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { StaffAlerts } from "./StaffAlerts.ts";

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));

const notFound = HttpServerResponse.text("Not found", {
  status: 404,
  headers: { "cache-control": "no-store" },
});

/**
 * The pictures sent with alerts (docs/notifications.md, "Alerts"), over plain HTTP so the bell
 * can show one as an image: `GET /files/alerts/<id>`.
 *
 * The website's proxy forwards these with the signed-in user in `x-rl-one-user`, as it does
 * `/rpc` and the other files. Someone the alert wasn't sent to, who isn't an admin, gets
 * "Not found", as for a picture that doesn't exist.
 */
export const alertImageRoutes = Effect.fn("AlertImageRoutes")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const raw = request.headers[STAFF_USER_HEADER];
  const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
  if (Option.isNone(user)) return HttpServerResponse.text("Sign in first", { status: 401 });

  const rest = url.pathname.slice(STAFF_ALERT_IMAGES_PATH.length);
  if (!/^\/[1-9][0-9]{0,8}$/.test(rest) || request.method !== "GET") return notFound;
  const alerts = yield* StaffAlerts;
  const opened = yield* alerts
    .openImage(Number(rest.slice(1)))
    .pipe(Effect.provideService(CurrentUser, user.value), Effect.result);
  if (opened._tag === "Failure") return notFound;
  const { contentType, data } = opened.success;
  return HttpServerResponse.uint8Array(data, {
    status: 200,
    contentType,
    headers: {
      // The type is decided here, never guessed from the bytes; and a file can't run script.
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      // A picture never changes, and who may see it is settled when its alert is sent.
      "cache-control": "private, max-age=86400",
    },
  });
});

/** Whether `url` is one `alertImageRoutes` answers. */
export const isAlertImageRoute = (url: URL): boolean =>
  url.pathname.startsWith(`${STAFF_ALERT_IMAGES_PATH}/`);
