import type { StocktakeDetail } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepCaughtUp } from "../src/lib/catch-up.ts";
import { noteLiveTrouble } from "../src/lib/live-queries.ts";
import { floorMachineQuery, runningTimersAtom } from "../src/rpc/floor.ts";
import { stocktakeAtom } from "../src/rpc/stocktakes.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** What the server answers each call with, as JSON. */
const answers: Record<string, unknown> = {
  floorMachine: {
    machineCode: "ZZM1",
    machineDescription: "ZZ machine",
    machines: [{ code: "ZZM1", description: "ZZ machine" }],
    today: "2026-12-24",
    timer: null,
    timedJob: null,
    timers: [],
    timedJobs: [],
    jobs: [],
    upcoming: [],
    output: {
      goodQty: 0,
      scrapQty: 0,
      setupHours: 0,
      runHours: 0,
      downHours: 0,
      jobs: 0,
      finished: 0,
    },
    notices: [],
  },
  runningTimers: [],
  getStocktake: {
    id: 1,
    description: "ZZ count",
    scope: "all",
    locationCode: null,
    customerCode: null,
    status: "counting",
    frozenAt: "2026-12-24T16:00:00.000Z",
    createdBy: null,
    postedAt: null,
    postedBy: null,
    lineCount: 0,
    countedLines: 0,
    varianceLines: 0,
    varianceValue: 0,
    bookValue: 0,
    countedValue: 0,
    counters: 0,
    sheets: 0,
    linesPerSheet: null,
    lines: [],
  },
};

const notFound = {
  _tag: "Failure",
  cause: [{ _tag: "Fail", error: { _tag: "NotFound", entity: "Stocktake", key: "1" } }],
};

/** The browser and the server behind `/rpc`, driven by the test. */
const stubWorld = () => {
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const window = Object.assign(new EventTarget(), { location: new URL("http://localhost/") });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("location", window.location);
  const world = {
    /** When each call reached for the server. */
    calls: [] as Array<number>,
    server: "up" as "up" | "down" | "says not found",
    stocktakeStatus: "counting",
    show: (visible: boolean) => {
      document.visibilityState = visible ? "visible" : "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    },
    window,
  };
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const lines = (await new Response(init.body).text()).trim().split("\n");
    for (const _ of lines) world.calls.push(Date.now());
    if (world.server === "down") throw new TypeError("Failed to fetch");
    const exits = lines.map((line) => {
      const { id, tag } = JSON.parse(line) as { readonly id: string; readonly tag: string };
      const value =
        tag === "getStocktake"
          ? { ...(answers.getStocktake as object), status: world.stocktakeStatus }
          : answers[tag];
      const exit = world.server === "says not found" ? notFound : { _tag: "Success", value };
      return `${JSON.stringify({ _tag: "Exit", requestId: id, exit })}\n`;
    });
    return new Response(exits.join(""), { headers: { "content-type": "application/ndjson" } });
  });
  return world;
};

const isCounting = (stocktake: StocktakeDetail) => stocktake.status === "counting";

/** Opens one of the three screens, as each uses the hook, and waits for its first answer. */
const open = async (screen: "floor" | "timers" | "stocktake") => {
  const registry = AtomRegistry.make();
  const start = <A, E>(
    atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
    options?: Parameters<typeof keepCaughtUp<A, E>>[2],
  ) => {
    const stop = keepCaughtUp(registry, atom, options);
    const result = (): AsyncResult.AsyncResult<unknown, unknown> => registry.get(atom);
    return { result, stop };
  };
  const opened =
    screen === "floor"
      ? start(floorMachineQuery("ZZM1"), { tellOffline: true })
      : screen === "timers"
        ? start(runningTimersAtom)
        : start(stocktakeAtom(1), { while: isCounting });
  await vi.advanceTimersByTimeAsync(SECOND);
  return {
    result: opened.result,
    close: () => {
      opened.stop();
      registry.dispose();
    },
  };
};

const screens = ["floor", "timers", "stocktake"] as const;

describe.each(screens)("the %s screen left open", (name) => {
  let world: ReturnType<typeof stubWorld>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T18:00:00Z")); // mid-morning at the plant
    world = stubWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** The calls made while `run` runs. */
  const callsDuring = async (run: () => unknown) => {
    const before = world.calls.length;
    await run();
    await vi.advanceTimersByTimeAsync(SECOND);
    return world.calls.length - before;
  };
  const pass = (ms: number) => () => vi.advanceTimersByTimeAsync(ms);

  it("asks nothing in an idle hour", async () => {
    const screen = await open(name);
    expect(AsyncResult.isSuccess(screen.result())).toBe(true);
    expect(world.calls).toHaveLength(1);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    screen.close();
  });

  it("tries every 15 seconds while the server is down, and stops once it answers", async () => {
    const screen = await open(name);
    world.server = "down";
    expect(await callsDuring(() => world.show(true))).toBe(1);
    expect(AsyncResult.isFailure(screen.result())).toBe(true);
    // It keeps what it showed, for the screens that go on showing it.
    expect(AsyncResult.value(screen.result())._tag).toBe("Some");
    expect(await callsDuring(pass(HOUR - SECOND))).toBe(240);
    world.server = "up";
    expect(await callsDuring(pass(15 * SECOND))).toBe(1);
    expect(AsyncResult.isSuccess(screen.result())).toBe(true);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    screen.close();
  });

  it("tries again when it could not be opened at all", async () => {
    world.server = "down";
    const screen = await open(name);
    expect(AsyncResult.isFailure(screen.result())).toBe(true);
    world.server = "up";
    expect(await callsDuring(pass(15 * SECOND))).toBe(1);
    expect(AsyncResult.isSuccess(screen.result())).toBe(true);
    screen.close();
  });

  it("asks once when the plant's day changes, whatever the device's time zone", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(new Date().getTimezoneOffset()).toBe(-540);
    // 11 at night in Tokyo, 7 in the morning at the plant. In July, as the plant's winter
    // offset depends on how new the machine's time zone data is.
    vi.setSystemTime(new Date("2026-07-15T14:00:00Z"));
    const screen = await open(name);
    // Tokyo's midnight, and the plant's whole day up to its own.
    expect(await callsDuring(pass(17 * HOUR - 2 * SECOND))).toBe(0);
    expect(new Date().toISOString()).toBe("2026-07-16T07:00:00.000Z");
    // The device's clock may be a little fast: not before the server's day has changed too.
    expect(await callsDuring(pass(MINUTE))).toBe(0);
    expect(await callsDuring(pass(5 * MINUTE))).toBe(1);
    expect(await callsDuring(pass(12 * HOUR))).toBe(0);
    screen.close();
  });

  it("asks nothing while hidden, and once when shown", async () => {
    const screen = await open(name);
    world.show(false);
    // Overnight, past midnight, with a coming and going connection.
    expect(await callsDuring(pass(20 * HOUR))).toBe(0);
    expect(await callsDuring(() => void world.window.dispatchEvent(new Event("offline")))).toBe(0);
    expect(await callsDuring(() => void world.window.dispatchEvent(new Event("online")))).toBe(0);
    expect(await callsDuring(() => world.show(true))).toBe(1);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    screen.close();
  });

  it("stops trying while hidden, and starts again when shown", async () => {
    const screen = await open(name);
    world.server = "down";
    await callsDuring(() => world.show(true));
    world.show(false);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    expect(await callsDuring(() => world.show(true))).toBe(1);
    expect(await callsDuring(pass(MINUTE))).toBe(4);
    screen.close();
  });

  it("asks as soon as the browser is back online", async () => {
    const screen = await open(name);
    world.server = "down";
    const asked = await callsDuring(() => void world.window.dispatchEvent(new Event("offline")));
    // Only the floor says it can't reach the server beside what it has.
    expect(asked).toBe(name === "floor" ? 1 : 0);
    expect(AsyncResult.isFailure(screen.result())).toBe(name === "floor");
    world.server = "up";
    expect(await callsDuring(() => void world.window.dispatchEvent(new Event("online")))).toBe(1);
    expect(AsyncResult.isSuccess(screen.result())).toBe(true);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    screen.close();
  });

  it("asks when live updates find the server down, if it says so on the screen", async () => {
    const screen = await open(name);
    const tells = name === "floor";
    // A blip: the server answers this one.
    expect(await callsDuring(noteLiveTrouble)).toBe(tells ? 1 : 0);
    expect(await callsDuring(pass(HOUR))).toBe(0);
    world.server = "down";
    expect(await callsDuring(noteLiveTrouble)).toBe(tells ? 1 : 0);
    expect(AsyncResult.isFailure(screen.result())).toBe(tells);
    expect(await callsDuring(pass(MINUTE - SECOND))).toBe(tells ? 4 : 0);
    world.server = "up";
    await callsDuring(pass(15 * SECOND));
    expect(AsyncResult.isSuccess(screen.result())).toBe(true);
    world.show(false);
    expect(await callsDuring(noteLiveTrouble)).toBe(0);
    screen.close();
  });

  it.each(["pointerdown", "keydown"])(
    "asks at the first %s after a long idle spell",
    async (type) => {
      // A barcode scanner's listener got there first and lets nothing past it (`lib/scans.ts`).
      world.window.addEventListener(type, (event) => event.stopPropagation(), { capture: true });
      const touch = () => void world.window.dispatchEvent(new Event(type));
      const screen = await open(name);
      expect(await callsDuring(touch)).toBe(0);
      for (let i = 0; i < 12; i++) {
        expect(await callsDuring(pass(5 * MINUTE))).toBe(0);
        expect(await callsDuring(touch)).toBe(0);
      }
      await callsDuring(pass(10 * MINUTE));
      expect(await callsDuring(touch)).toBe(1);
      expect(await callsDuring(touch)).toBe(0);
      screen.close();
    },
  );

  it("does nothing more once closed", async () => {
    const screen = await open(name);
    world.server = "down";
    await callsDuring(() => world.show(true));
    screen.close();
    const after = async () => {
      world.show(true);
      world.window.dispatchEvent(new Event("online"));
      noteLiveTrouble();
      await vi.advanceTimersByTimeAsync(24 * HOUR);
    };
    expect(await callsDuring(after)).toBe(0);
  });
});

describe("a stocktake", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T18:00:00Z")); // no midnight in the hours that pass
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is left alone once posted", async () => {
    const world = stubWorld();
    world.stocktakeStatus = "posted";
    const screen = await open("stocktake");
    expect(world.calls).toHaveLength(1);
    world.show(true);
    world.window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(world.calls).toHaveLength(1);
    screen.close();
  });

  it("that does not exist is an answer, not a failure to retry", async () => {
    const world = stubWorld();
    world.server = "says not found";
    const screen = await open("stocktake");
    expect(AsyncResult.isFailure(screen.result())).toBe(true);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(world.calls).toHaveLength(1);
    screen.close();
  });
});
