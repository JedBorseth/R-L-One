import {
  CurrentUser,
  QUICKBOOKS_CALLBACK_PATH,
  STAFF_USER_HEADER,
  StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { QuickBooksRepo } from "./QuickBooksRepo.ts";

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));

/** Setup > QuickBooks, with what happened for it to say. */
const SETUP_PAGE = "/setup/quickbooks";
const back = (outcome: { connected: true } | { error: string }) => {
  const params = new URLSearchParams(
    "error" in outcome ? { error: outcome.error } : { connected: "1" },
  );
  return HttpServerResponse.redirect(`${SETUP_PAGE}?${params}`, {
    headers: { "cache-control": "no-store" },
  });
};

/**
 * Where Intuit sends the admin back after they approve (or cancel) on its page:
 * `GET /quickbooks/callback?code=&state=&realmId=`, or `?error=` when they said no. The
 * website forwards it with the signed-in user, as it does `/rpc`; only an admin
 * (`users.manage`), the one who pressed Connect, can finish it. It always ends back on Setup >
 * QuickBooks, which says whether it worked.
 */
export const quickBooksRoutes = Effect.fn("QuickBooksRoutes")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  if (request.method !== "GET") return HttpServerResponse.text("Not found", { status: 404 });
  const raw = request.headers[STAFF_USER_HEADER];
  const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
  if (Option.isNone(user)) return back({ error: "Sign in to RL One, then press Connect again." });
  if (!user.value.can("users.manage")) {
    return back({ error: "Only an admin can connect QuickBooks." });
  }

  const param = (name: string) => url.searchParams.get(name)?.trim() ?? "";
  if (param("error") !== "") {
    return back({
      error:
        param("error") === "access_denied"
          ? "QuickBooks wasn't connected: the approval was cancelled on Intuit's page."
          : `QuickBooks wasn't connected: Intuit said "${param("error")}".`,
    });
  }
  const callback = { code: param("code"), state: param("state"), realmId: param("realmId") };
  if (callback.code === "" || callback.state === "" || callback.realmId === "") {
    return back({ error: "Intuit's answer was incomplete. Press Connect again." });
  }
  const repo = yield* QuickBooksRepo;
  return yield* repo.complete(callback).pipe(
    Effect.provideService(CurrentUser, user.value),
    Effect.match({
      onFailure: (error) => back({ error: error.message }),
      onSuccess: () => back({ connected: true }),
    }),
  );
});

/** Whether `url` is one `quickBooksRoutes` answers. */
export const isQuickBooksRoute = (url: URL): boolean => url.pathname === QUICKBOOKS_CALLBACK_PATH;
