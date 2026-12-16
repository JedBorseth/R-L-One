import { env } from "cloudflare:workers";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { mcpResource, withAuth } from "./auth.ts";
import { WRITE_SCOPE } from "./auth-options.ts";

/**
 * The Connect Claude page: the URL to add as a custom connector, and whether to offer it.
 * Staging doesn't, so nobody connects Claude to it by mistake; production and local dev do.
 */
export const getConnectClaude = createServerFn({ method: "GET" }).handler(async () => ({
  available: env.STAGE !== "staging",
  connectorUrl: mcpResource(getRequest()),
}));

/** What the consent page shows about the app asking to connect. */
export type ConsentRequest =
  | {
      readonly ok: true;
      /** The name the app registered itself with: anyone can register, so it proves nothing. */
      readonly clientName: string | null;
      /** Where approving sends the browser back to, e.g. `claude.ai` or `localhost:33418`. */
      readonly redirectHost: string | null;
      /** Whether it asked to make changes (`WRITE_SCOPE`), which the person may decline. */
      readonly asksToWrite: boolean;
      /** What it asked for less `WRITE_SCOPE`: the scope Allow grants when changes are declined. */
      readonly readOnlyScope: string;
    }
  /** No query, a forged or altered one, or one past its ten minutes. */
  | { readonly ok: false; readonly reason: "invalid" | "expired" | "unknown-client" };

const hostOf = (uri: string | null) => {
  if (!uri) return null;
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
};

/**
 * Checks the signed query Better Auth sent to `/oauth/consent` and looks up the app it is
 * for. The consent page passes `window.location.search` as it is: the signature covers the
 * exact parameters, so it must not go through the router's search parsing.
 */
export const getConsentRequest = createServerFn({ method: "GET" })
  .validator((query: string): string => (typeof query === "string" ? query : ""))
  .handler(async ({ data: query }): Promise<ConsentRequest> => {
    const params = new URLSearchParams(query);
    const clientId = params.get("client_id");
    if (!clientId || !params.get("sig")) return { ok: false, reason: "invalid" };
    if (!(await verifyOAuthQueryParams(query, env.BETTER_AUTH_SECRET))) {
      const exp = Number(params.get("exp"));
      return {
        ok: false,
        reason: Number.isFinite(exp) && exp * 1000 < Date.now() ? "expired" : "invalid",
      };
    }
    const client = await withAuth(async (_auth, pool) => {
      const { rows } = await pool.query<{ name: string | null; disabled: boolean | null }>(
        "SELECT name, disabled FROM auth_oauth_client WHERE client_id = $1",
        [clientId],
      );
      return rows[0];
    });
    if (!client || client.disabled) return { ok: false, reason: "unknown-client" };
    const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
    return {
      ok: true,
      clientName: client.name?.trim() || null,
      redirectHost: hostOf(params.get("redirect_uri")),
      asksToWrite: scopes.includes(WRITE_SCOPE),
      readOnlyScope: scopes.filter((s) => s !== WRITE_SCOPE).join(" "),
    };
  });
