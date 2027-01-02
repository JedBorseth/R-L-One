import {
  CALLER_HEADER,
  encodeSaidYes,
  RlOneRpcs,
  SAID_YES_HEADER,
  STAFF_USER_HEADER,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";

/**
 * The private backend worker, as `fetch`: `env.BACKEND.fetch` on Workers, an in-process
 * `RpcServer` in tests.
 */
export type BackendFetch = (request: Request) => Promise<Response>;

/** The backend has no URL of its own; the service binding ignores the host. */
export const BACKEND = "https://backend.internal";

/**
 * A request to the backend as the member of staff in `userHeader` (the JSON the `/rpc` proxy
 * sends in `x-rl-one-user`), through Claude.
 */
export const claudeRequest = (
  userHeader: string,
  input: RequestInfo | URL,
  init?: RequestInit,
): Request => {
  const headers = new Headers(init?.headers);
  headers.set(STAFF_USER_HEADER, userHeader);
  headers.set(CALLER_HEADER, "claude");
  return new Request(input, { ...init, headers });
};

type AnyCall = (payload: unknown) => Effect.Effect<unknown, unknown>;

/**
 * Calls the RPC `name` on the backend as the member of staff in `userHeader`, the way the
 * browser does: same contract and serialization, so the backend's `Authentication` middleware
 * checks permissions and handlers redact prices, costs and contact details as for the web app.
 *
 * Succeeds with the call's `Exit`: its decoded success, or its failure (a tagged error from
 * the contract, `Forbidden`, or a transport error).
 */
export const callBackend = (
  backend: BackendFetch,
  userHeader: string,
  name: string,
  payload: unknown,
  /** The questions the person said yes to (docs/surprising-numbers.md). */
  saidYesTo: ReadonlyArray<string> = [],
): Effect.Effect<Exit.Exit<unknown, unknown>> =>
  Effect.gen(function* () {
    const client = (yield* RpcClient.make(RlOneRpcs)) as unknown as Record<string, AnyCall>;
    return yield* client[name]!(payload);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      RpcClient.layerProtocolHttp({ url: `${BACKEND}/rpc` }).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(RpcSerialization.layerJson),
      ),
    ),
    // Who is calling goes on the HTTP request, the one place the backend reads it from.
    Effect.provideService(FetchHttpClient.Fetch, ((input, init) => {
      const headers = new Headers(init?.headers);
      if (saidYesTo.length > 0) headers.set(SAID_YES_HEADER, encodeSaidYes(saidYesTo));
      return backend(claudeRequest(userHeader, input, { ...init, headers }));
    }) as typeof globalThis.fetch),
    Effect.exit,
  );
