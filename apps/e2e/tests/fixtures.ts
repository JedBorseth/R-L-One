import { type APIRequestContext, test as base, expect } from "@playwright/test";
import type { RlOneRpcs } from "@rl-one/domain";
import { postRpc } from "./post-rpc.ts";

export { expect };

type Contracts =
  (typeof RlOneRpcs)["requests"] extends ReadonlyMap<string, infer One> ? One : never;

/** What a test may send: a date as its text, any word for a choice, and a null or undefined the server may refuse. */
type Sent<T> = T extends Date | string
  ? string
  : T extends ReadonlyArray<infer One>
    ? ReadonlyArray<Sent<One> | null | undefined>
    : T extends object
      ? { readonly [Key in keyof T]: Sent<T[Key]> | null | undefined }
      : T;

/** What comes back: a date is its text, and what the contract leaves open (a quote's inputs) may be anything. */
type Answer<T> = unknown extends T
  ? // biome-ignore lint/suspicious/noExplicitAny: the test knows which quote it made
    any
  : T extends Date
    ? string
    : T extends object
      ? { -readonly [Key in keyof T]: Answer<T[Key]> }
      : T;

/** Every RPC, as a browser calls it: JSON in, and the JSON of its success value out. */
export type Rpc = {
  readonly [One in Contracts as One["_tag"]]: (
    payload: Sent<One["payloadSchema"]["Encoded"]>,
  ) => Promise<Answer<One["successSchema"]["Encoded"]>>;
};

/** Calls staff RPCs as whoever `request` is signed in as: `rpcOf(page.request).createCustomer({ … })`. */
export const rpcOf = (request: APIRequestContext) =>
  new Proxy({} as Rpc, {
    get:
      (_, tag: string) =>
      async (payload: unknown = null) => {
        const body = await (await postRpc(request, tag, payload)).text();
        const messages = JSON.parse(body) as Array<{
          _tag: string;
          exit?: { _tag: string; value?: unknown };
        }>;
        const exit = messages.find((m) => m._tag === "Exit")?.exit;
        if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
        return exit.value;
      },
  });

/** For a test that starts signed out; every other starts as the staff user of auth.ts. */
export const SIGNED_OUT = { cookies: [], origins: [] };

/** Playwright's `test`, which can also ask for `rpc`: staff RPCs as the signed-in user. */
export const test = base.extend<{ rpc: Rpc }>({
  rpc: async ({ request }, use) => use(rpcOf(request)),
});
