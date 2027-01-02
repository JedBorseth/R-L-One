import {
  encodeSaidYes,
  type ReferenceCodeKind,
  RlOneRpcs,
  SAID_YES_HEADER,
  SAVE_KEY_HEADER,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import { type Rpc, RpcClient, type RpcGroup, RpcSerialization } from "effect/rpc";
import { askIsThatRight } from "@/lib/is-that-right";
import {
  liveChangedAt,
  noteLiveChange,
  pokeLiveQueries,
  registerLiveQuery,
} from "@/lib/live-queries";
import { noteCall, watchEnter } from "@/lib/long-form";
import {
  holdForSave,
  holdPageForSave,
  noteLookup,
  stopSave,
  watchPresses,
} from "@/lib/pressed-button";
import { saveAnswered, saveKeyFor } from "@/lib/save-keys";
import { isSentAgain } from "@/lib/sends-again";
import {
  clearCachedSessionUser,
  handleForbidden,
  handleUnauthorizedSession,
} from "@/lib/session-cache";
import { watchThrownSaves } from "@/lib/thrown-save";
import { watchSave } from "@/lib/unheard-refusal";

/**
 * How long unmounted query results stay in the browser registry so returning
 * to a recently viewed screen renders immediately while refreshing in the
 * background (stale-while-revalidate).
 */
const DEFAULT_QUERY_TTL = "5 minutes" as const;

/**
 * How long a result counts as fresh: mounting a screen again within this time shows the
 * cached result without asking the server, unless the database has changed since
 * (`lib/live-queries.ts`).
 */
const DEFAULT_STALE_MS = 30_000;

/** Setup tables and code lists change rarely, so screens reuse them for longer. */
const REFERENCE_STALE_MS = 5 * 60_000;
const referenceTags: ReadonlySet<string> = new Set([
  "listReferenceCodes",
  "listNumberSequences",
  "listFlutes",
  "listStyles",
  "listMachines",
  "listMaterials",
  "listCalendarDays",
  "getQuotingSetup",
  "latestFxRate",
  "getExchangeRates",
]);

/**
 * When the last write from this browser finished. A result fetched before it is stale
 * whatever its age: mutations refresh the queries they name with `reactivityKeys`, but a
 * write often changes other screens too (a despatch raises an invoice and moves stock), so
 * those refetch the next time they mount. Users always see their own changes.
 */
let lastWriteAt = 0;
/** The RPCs registered with `RlOneClient.mutation`: only these count as writes. */
const mutationTags = new Set<string>();
/** Those registered with `RlOneClient.lookup`: a button may wait for one before it saves. */
const lookupTags = new Set<string>();

/** Each query atom's RPC and call, so `prefetch` (`lib/atom-registry.tsx`) can check and quiet it. */
const queryCalls = new WeakMap<
  object,
  { readonly tag: string; readonly key: string | undefined }
>();
/** Calls a hover prefetch has started (see `quietly`): how many, and the page hovered on. */
const quietCalls = new Map<string, { count: number; readonly path: string }>();
const callKey = (tag: string, payload: unknown): string | undefined => {
  try {
    return `${tag}:${JSON.stringify(payload)}`;
  } catch {
    return undefined;
  }
};

/** The RPC a query atom made by `RlOneClient.query` calls. */
export const queryRpc = (atom: object): string | undefined => queryCalls.get(atom)?.tag;

/**
 * Marks the call behind a query atom as a background prefetch until the returned function
 * runs. An `Unauthorized` from it, while the user is still on the page they hovered on, only
 * forgets the cached user: hovering never opens the sign-in page, and following the link
 * then checks the session and redirects. Once they have moved on (they clicked, and the
 * page may be waiting on this very call) it redirects as usual.
 */
export const quietly = (atom: object): (() => void) => {
  const key = queryCalls.get(atom)?.key;
  if (key === undefined || typeof window === "undefined") return () => {};
  const entry = quietCalls.get(key) ?? { count: 0, path: window.location.pathname };
  entry.count += 1;
  quietCalls.set(key, entry);
  return () => {
    entry.count -= 1;
    if (entry.count <= 0 && quietCalls.get(key) === entry) quietCalls.delete(key);
  };
};

/**
 * What to do about a call refused because the session ended: when to send it again, once the
 * person has signed in over the page, or undefined to let it fail.
 */
const onUnauthorized = (quietOn: string | undefined, saving: boolean) => {
  if (quietOn === undefined || window.location.pathname !== quietOn) {
    return handleUnauthorizedSession(saving);
  }
  clearCachedSessionUser();
  return undefined;
};

/** How long after a save got no answer to look again: the server may still have been at it. */
const LOOK_AGAIN_MS = 4_000;
/** The refusals that say the record is no longer as the page shows it. */
const NOT_AS_SHOWN = ["InvalidState", "NotFound"];

/**
 * After a save that failed so that the page may be wrong, fetches what it shows again: no answer
 * came, so it may have been saved all the same, or somebody had changed the record already.
 */
const showTheTruth = (cause: Cause.Cause<unknown>) => {
  const silent = saysNothing(cause);
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (!silent && !NOT_AS_SHOWN.some((tag) => hasTag(error, tag))) return;
  noteLiveChange();
  if (silent) setTimeout(noteLiveChange, LOOK_AGAIN_MS);
};

/**
 * Holds the form a mutation saves until it is answered, and the page from being closed on it, and
 * notes its end as the last write.
 *
 * The save goes on when its screen is left, or the same button sends another: the server finishes
 * it all the same, and a refusal nobody waits for any more is said in a message (`watchSave`). Not
 * one its screen keeps and sends again itself (`sendsAgain`), which says all that and drops the last.
 */
const trackWrites = <A, E, R>(tag: string, call: Effect.Effect<A, E, R>, sent?: unknown) =>
  mutationTags.has(tag)
    ? Effect.suspend(() => {
        const answered = holdForSave(tag);
        const letLeave = holdPageForSave(tag);
        const done = () => {
          lastWriteAt = Date.now();
          answered();
          letLeave();
        };
        if (isSentAgain(sent)) return Effect.ensuring(call, Effect.sync(done));
        const heard = watchSave(tag, sent, saysNothing);
        const save = Effect.onExit(call, (exit) =>
          Effect.sync(() => {
            done();
            if (Exit.isFailure(exit)) showTheTruth(exit.cause);
            heard.answered(exit);
          }),
        );
        return Effect.flatMap(Effect.forkDetach(save, { startImmediately: true }), (going) =>
          Effect.onInterrupt(Fiber.join(going), () => Effect.sync(heard.left)),
        );
      })
    : call;

const hasTag = (error: unknown, tag: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  (error as { readonly _tag?: unknown })._tag === tag;

/**
 * Sends `save`, and when the server asks "Is that right?" (docs/surprising-numbers.md) asks the
 * person and sends it again with their yes. After a no it fails as the server refused it, with
 * nothing saved.
 */
const answering = (
  save: Effect.Effect<unknown, unknown, unknown>,
  saidYes: ReadonlyArray<string> = [],
): Effect.Effect<unknown, unknown, unknown> =>
  Effect.catch(
    saidYes.length === 0
      ? save
      : save.pipe(RpcClient.withHeaders({ [SAID_YES_HEADER]: encodeSaidYes(saidYes) })),
    (error) => {
      if (!hasTag(error, "NeedsConfirming")) return Effect.fail(error);
      const { question } = error as { readonly question: string };
      return Effect.promise(() => askIsThatRight(question)).pipe(
        Effect.andThen((yes) =>
          yes ? answering(save, [...saidYes, question]) : Effect.fail(error),
        ),
      );
    },
  );

if (typeof document !== "undefined") {
  watchPresses(document);
  watchEnter(window);
  watchThrownSaves(window);
}

const makeRlOneRpcClient = RpcClient.make(RlOneRpcs, { flatten: true }).pipe(
  Effect.map(
    (client) =>
      ((tag, payload, options) => {
        // Not past a date or number box left half typed, whichever button started it.
        const stopped = mutationTags.has(tag) ? stopSave(tag) : null;
        if (stopped !== null) return Effect.fail(stopped);
        const saveCall = mutationTags.has(tag) ? callKey(tag, payload) : undefined;
        const saveKey = saveKeyFor(tag, saveCall);
        const sent = client(tag, payload, options) as Effect.Effect<unknown, unknown, unknown>;
        const result =
          saveKey === undefined
            ? sent
            : sent.pipe(
                RpcClient.withHeaders({ [SAVE_KEY_HEADER]: saveKey }),
                Effect.tap(() => Effect.sync(() => saveAnswered(saveCall))),
              );
        const quietOn =
          quietCalls.size > 0 ? quietCalls.get(callKey(tag, payload) ?? "")?.path : undefined;
        // The server did nothing with a call it refused, so sending it again saves it once.
        const sendOnceSignedIn = result.pipe(
          Effect.catch((error) => {
            if (!hasTag(error, "Unauthorized")) return Effect.fail(error);
            const back = onUnauthorized(quietOn, mutationTags.has(tag));
            return back === undefined
              ? Effect.fail(error)
              : Effect.andThen(
                  Effect.promise(() => back),
                  result,
                );
          }),
        );
        const call = answering(sendOnceSignedIn).pipe(
          Effect.tapError((error) =>
            hasTag(error, "Forbidden") ? Effect.sync(handleForbidden) : Effect.void,
          ),
        );
        // A button greyed out meanwhile may be waiting for this one (`pressSave`).
        const noted = Effect.suspend(() => Effect.ensuring(call, Effect.sync(noteCall())));
        if (!lookupTags.has(tag)) return trackWrites(tag, noted, payload);
        return Effect.suspend(() => Effect.ensuring(noted, Effect.sync(noteLookup(tag))));
      }) as typeof client,
  ),
);

/** When `result` was fetched; undefined before its first success. */
const fetchedAt = (result: AsyncResult.AsyncResult<unknown, unknown>): number | undefined => {
  if (result._tag === "Success") return result.timestamp;
  if (result._tag === "Failure") return Option.getOrUndefined(result.previousSuccess)?.timestamp;
  return undefined;
};

const isStale = (result: AsyncResult.AsyncResult<unknown, unknown>, staleMs: number) => {
  if (result.waiting) return false;
  const at = fetchedAt(result);
  if (at === undefined) return result._tag !== "Initial";
  return at < lastWriteAt || Date.now() - at >= staleMs;
};

/**
 * A fetch failed in a way that says nothing about the record: the server could not be reached
 * or broke, or the session ended. A refetch nobody asked for then keeps what the screen shows,
 * and `keepCaughtUp` (`lib/catch-up.ts`) tries again. An error the RPC declares (the record is
 * gone, access was taken away) is an answer, and is shown.
 */
export const saysNothing = (cause: Cause.Cause<unknown>): boolean => {
  const error = Cause.findErrorOption(cause);
  return (
    Option.isNone(error) ||
    hasTag(error.value, "RpcClientError") ||
    hasTag(error.value, "Unauthorized")
  );
};

/** How long after such a failure to try again. */
const LIVE_RETRY_MS = 15_000;
/** The least time between two live refetches of a query. */
const MIN_LIVE_GAP_MS = 1_000;

/**
 * Stale-while-revalidate over a retained query atom, like `Atom.swr`, but also stale after
 * any write (see `lastWriteAt`). Mounting shows the cached result at once and refetches in
 * the background when it is stale.
 *
 * While mounted it is also live (`lib/live-queries.ts`): when the database changes it is
 * fetched again without showing as `waiting`, at most every tenth of its stale time (3 seconds;
 * 30 for setup tables) and never spending more than a fifth of the time fetching, so a slow
 * report is not run over and over. An answer equal to the one shown changes nothing, so no
 * screen renders again (`keepingValue`).
 */
const revalidating = <A extends Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>(
  source: A,
  staleMs: number,
): A =>
  Atom.transform(
    source,
    (get) => {
      const current = get.once(source);
      let shown: AsyncResult.AsyncResult<unknown, unknown> = current;
      let startedAt = fetchedAt(current) ?? 0;
      let notBefore = 0;
      /** Set while a live refetch is running; ends the quiet it asked for. */
      let unquiet: (() => void) | undefined;

      const live = {
        due: false,
        readyAt: () =>
          get.once(source).waiting
            ? Number.POSITIVE_INFINITY
            : Math.max(notBefore, startedAt + Math.max(MIN_LIVE_GAP_MS, staleMs / 10)),
        refresh: () => {
          startedAt = Date.now();
          unquiet = quietly(source);
          get.refresh(source);
        },
      };

      get.subscribe(source, (value) => {
        if (value.waiting) {
          if (unquiet === undefined) {
            shown = value;
            get.setSelf(value);
          }
          return;
        }
        if (unquiet !== undefined) {
          unquiet();
          unquiet = undefined;
          const now = Date.now();
          notBefore = now + (now - startedAt) * 4;
          if (
            value._tag === "Failure" &&
            saysNothing(value.cause) &&
            AsyncResult.isSuccess(shown)
          ) {
            live.due = true;
            notBefore = now + LIVE_RETRY_MS;
            pokeLiveQueries();
            return;
          }
        }
        shown = keepingValue(shown, value);
        get.setSelf(shown);
        // Changes that arrived while it was being fetched.
        if (live.due) pokeLiveQueries();
      });

      const at = fetchedAt(current);
      if (isStale(current, staleMs)) {
        let active = true;
        get.addFinalizer(() => {
          active = false;
        });
        setTimeout(() => {
          if (active && isStale(get.once(source), staleMs)) get.refresh(source);
        }, 0);
      } else if (at !== undefined && at < liveChangedAt()) {
        live.due = true;
      }
      get.addFinalizer(registerLiveQuery(live));
      get.addFinalizer(() => unquiet?.());
      return current;
    },
    { initialValueTarget: source },
  ) as unknown as A;

/**
 * What to show once `next` has come. An answer equal to the one shown is the very same result,
 * so no reader renders again; its `timestamp` then stays that of the first equal answer, and
 * the query's real age is on the source atom (`isStale`).
 *
 * It is a new result, holding the value already shown, when it also ends a wait or an error, or
 * when it is the first since a write from this browser: a screen may be holding its buttons
 * until it shows an answer newer than its own write (the shop floor's `locked`).
 */
const keepingValue = (
  shown: AsyncResult.AsyncResult<unknown, unknown>,
  next: AsyncResult.AsyncResult<unknown, unknown>,
) => {
  if (next._tag !== "Success") return next;
  const previous = AsyncResult.value(shown);
  if (Option.isNone(previous) || !Equal.equals(previous.value, next.value)) return next;
  return AsyncResult.isSuccess(shown) &&
    shown.waiting === next.waiting &&
    shown.timestamp >= lastWriteAt
    ? shown
    : AsyncResult.success(previous.value, { timestamp: next.timestamp, waiting: next.waiting });
};

/** One wrapper per retained query atom and stale time, so equal queries share an atom. */
const wrappers = new WeakMap<object, Map<number, unknown>>();
const revalidatingOnce = <A extends Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>(
  source: A,
  staleMs: number,
): A => {
  let byStaleTime = wrappers.get(source);
  if (!byStaleTime) {
    byStaleTime = new Map();
    wrappers.set(source, byStaleTime);
  }
  const existing = byStaleTime.get(staleMs) as A | undefined;
  if (existing) return existing;
  const wrapper = revalidating(source, staleMs);
  byStaleTime.set(staleMs, wrapper);
  return wrapper;
};

/**
 * How long the client waits for more calls to send with the first. A screen asks for all
 * its queries while it renders, which can take a few milliseconds when React yields to the
 * browser, so they go to the server as one request: it checks the session once and runs
 * them side by side, instead of once per query.
 */
const BATCH_WINDOW = "8 millis";
/** The most calls sent in one request. */
const BATCH_MAX = 32;

/**
 * Batched calls go as newline-delimited JSON, which the backend answers a line at a time
 * as each call finishes (`apps/server/src/worker.ts`), so a slow report sent with quick
 * lookups never holds them up. An answer line may be as large as a whole report.
 */
const batchedSerialization = Layer.succeed(RpcSerialization.RpcSerialization)(
  RpcSerialization.makeNdjson({ maxBufferSize: 512 * 1024 * 1024 }),
);

const RlOneClientBase = AtomRpc.Service<RlOneClient>()("RlOneClient", {
  group: RlOneRpcs,
  protocol: RpcClient.layerProtocolHttp({
    url: "/rpc",
    batch: { window: BATCH_WINDOW, maxSize: BATCH_MAX },
  }).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(batchedSerialization)),
  makeEffect: makeRlOneRpcClient,
});

/**
 * The client for `transient` queries (the ⌘K search): each call goes at once, on its own,
 * so nothing waits for a batch and a call nobody reads any more aborts its own request.
 */
class RlOneTransientClient extends AtomRpc.Service<RlOneTransientClient>()("RlOneTransientClient", {
  group: RlOneRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: "/rpc" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(RpcSerialization.layerJson),
  ),
  makeEffect: makeRlOneRpcClient,
}) {}

type Rpcs = RpcGroup.Rpcs<typeof RlOneRpcs>;
/** What the RPC `Tag` is asked. */
export type Payload<Tag extends Rpc.Tag<Rpcs>> = Rpc.PayloadConstructor<Rpc.ExtractTag<Rpcs, Tag>>;

/** `RlOneClient.query`'s options: AtomRpc's, and `transient`. */
interface QueryOptions extends NonNullable<Parameters<typeof RlOneClientBase.query>[2]> {
  readonly transient?: boolean | undefined;
}

/**
 * Reactive RPC client: `.query()` / `.mutation()` return atoms. Calls made within a few
 * milliseconds of each other go to the server in one request (`BATCH_WINDOW`).
 *
 * `RlOneClient.query(tag, payload, options)` can be called during render: atoms
 * are cached by a structurally equal key, so the same filters give the same
 * atom. By default, queries retain their last value for 5 minutes across route
 * transitions. Mounted again, they show it at once and refetch in the background when
 * it is older than 30 seconds (5 minutes for setup tables) or older than the last write
 * made in this browser. While mounted they also refetch when anybody changes the database.
 * Pass `staleTime` to choose another freshness.
 *
 * Pass `transient: true` for a query that is only worth anything while it is on screen, such
 * as the ⌘K search for what is being typed. It is not kept, revalidated or refetched when the
 * database changes (`timeToLive` and `staleTime` are ignored): once nothing reads it, it is
 * dropped, and a call still in flight is interrupted, which aborts its fetch. Reading the same
 * query again asks the server again. It is never batched (`RlOneTransientClient`).
 */
export class RlOneClient extends RlOneClientBase {
  static override readonly query = <Tag extends Rpc.Tag<Rpcs>>(
    tag: Tag,
    payload: Payload<Tag>,
    { transient = false, ...options }: QueryOptions = {},
  ): AtomRpc.Query<Rpc.ExtractTag<Rpcs, Tag>> => {
    if (transient) {
      const { timeToLive: _ttl, staleTime: _stale, ...rest } = options;
      return RlOneTransientClient.query(tag, payload, rest);
    }
    const source = RlOneClientBase.query(tag, payload, {
      ...options,
      timeToLive: options.timeToLive ?? DEFAULT_QUERY_TTL,
      staleTime: undefined,
    });
    const staleMs =
      options.staleTime !== undefined
        ? Duration.toMillis(Duration.fromInputUnsafe(options.staleTime))
        : referenceTags.has(tag)
          ? REFERENCE_STALE_MS
          : DEFAULT_STALE_MS;
    const wrapper = revalidatingOnce(source, staleMs);
    if (!queryCalls.has(wrapper)) {
      const call = { tag, key: callKey(tag, payload) };
      queryCalls.set(wrapper, call);
      queryCalls.set(source, call);
    }
    return wrapper as typeof source;
  };

  /**
   * A write, run on demand. Every call marks every cached result stale (see `lastWriteAt`),
   * so use `lookup` for a read that runs on demand rather than as a live query.
   */
  static override readonly mutation: typeof RlOneClientBase.mutation = (tag) => {
    mutationTags.add(tag);
    return RlOneClientBase.mutation(tag);
  };

  /**
   * A read run on demand, such as looking up a scanned job or paging through specs from a
   * handler. It is used like a `mutation` atom (`useAtomSet(atom, { mode: "promiseExit" })`),
   * but calling it leaves the cached screens fresh.
   */
  static readonly lookup: typeof RlOneClientBase.mutation = (tag) => {
    lookupTags.add(tag);
    return RlOneClientBase.mutation(tag);
  };
}

/** The write tracking behind the cache, for unit tests. */
export const writeTrackingForTests = { trackWrites, isStale } as const;

/** The live, revalidating wrapper round a query atom, for unit tests. */
export const revalidatingForTests = revalidating;

/**
 * Reactivity keys: a query registered under a key refetches when a mutation passes the same
 * key. One per area keeps it simple; refetching a few extra lists is cheap.
 */
export const keys = {
  customers: "customers",
  referenceCodes: "referenceCodes",
} as const;

/** `RlOneClient.query` for the queries of a file that all refetch on the same keys. */
export const queriesOf =
  (...reactivityKeys: ReadonlyArray<string>) =>
  <Tag extends Rpc.Tag<Rpcs>>(
    tag: Tag,
    ...[payload, options]: undefined extends Payload<Tag>
      ? [payload?: Payload<Tag>, options?: QueryOptions]
      : [payload: Payload<Tag>, options?: QueryOptions]
  ) =>
    RlOneClient.query(tag, payload as Payload<Tag>, { reactivityKeys, ...options });

/** The codes of one code table. */
export const codesQuery = (kind: ReferenceCodeKind) =>
  RlOneClient.query("listReferenceCodes", { kind });

/** The same, refetched when a code is changed on Setup > Codes. */
export const editedCodesQuery = (kind: ReferenceCodeKind) =>
  RlOneClient.query("listReferenceCodes", { kind }, { reactivityKeys: [keys.referenceCodes] });

type Filled<T> = { [K in keyof T]?: Exclude<T[K], undefined | null | ""> };

/** An RPC's filters, any of which may be undefined: for `filled`. */
export type Filters<Tag extends Rpc.Tag<Rpcs>> = {
  readonly [Field in keyof Payload<Tag>]?: Payload<Tag>[Field] | undefined;
};

/** The filters that were given: leaves out each that is undefined, null, "" or 0, not `false`. */
export const filled = <T extends object>(filters: T): Filled<T> =>
  Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value === false || Boolean(value)),
  ) as Filled<T>;
