import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";
import type { RlOneRpcs } from "@rl-one/domain";
import { pageAs, type Role } from "./auth.ts";
import { postRpc } from "./post-rpc.ts";
import { testCode } from "./test-codes.ts";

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

type Truck = Partial<Parameters<Rpc["saveTruck"]>[0]>;

/** Playwright's `test`, which can also ask for what is below. */
export const test = base.extend<{
  /** Staff RPCs as the signed-in user. */
  rpc: Rpc;
  /** A page signed in as somebody with exactly these roles, closed when the test ends. */
  pageAs: (roles: ReadonlyArray<Role>) => Promise<Page>;
  /** A truck of the test's own, out of use again when it ends. */
  newTruck: (truck?: Truck) => Promise<{ truckCode: string; truckName: string }>;
  /** One with a usual driver of its own. */
  newTruckAndDriver: (truck?: Truck) => Promise<{
    truckCode: string;
    truckName: string;
    driverCode: string;
    driverName: string;
  }>;
}>({
  rpc: async ({ request }, use) => use(rpcOf(request)),
  pageAs: async ({ browser }, use) => {
    const opened: Array<Page> = [];
    await use(async (roles) => {
      const page = await pageAs(browser, roles);
      opened.push(page);
      return page;
    });
    for (const page of opened) await page.context().close();
  },
  newTruck: async ({ rpc }, use) => {
    const made: Array<string> = [];
    await use(async (truck = {}) => {
      const code = testCode();
      const name = `ZZ Truck ${code}`;
      await rpc.saveTruck({ code, name, floorSpots: 10, maxWeightLb: 10_000, ...truck });
      made.push(code);
      return { truckCode: code, truckName: name };
    });
    for (const code of made) await rpc.setTruckActive({ code, active: false });
  },
  newTruckAndDriver: async ({ rpc, newTruck }, use) =>
    use(async (truck = {}) => {
      const driverCode = testCode();
      const driverName = `ZZ Driver ${driverCode}`;
      await rpc.saveDriver({ code: driverCode, name: driverName });
      return {
        ...(await newTruck({ ...truck, usualDriverCode: driverCode })),
        driverCode,
        driverName,
      };
    }),
});
