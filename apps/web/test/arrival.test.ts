import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type ScreenView, watchScreens } from "../src/lib/arrival.ts";

/** Something clicked: inside elements matching `selectors`. */
class Clicked extends EventTarget {
  readonly selectors: ReadonlyArray<string>;
  constructor(selectors: ReadonlyArray<string>) {
    super();
    this.selectors = selectors;
  }
  closest(selector: string) {
    return this.selectors.includes(selector) ? this : null;
  }
}

const setUp = async () => {
  const root = createRootRoute();
  const route = (path: string) => createRoute({ getParentRoute: () => root, path });
  const router = createRouter({
    routeTree: root.addChildren([route("/"), route("/orders"), route("/orders/$orderNo")]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    isServer: false,
  });
  await router.load();
  const views: Array<ScreenView> = [];
  const listeners = new Map<string, (event: Event) => void>();
  const page = {
    addEventListener: (type: string, listener: (event: Event) => void) =>
      void listeners.set(type, listener),
    removeEventListener: (type: string) => void listeners.delete(type),
  } as unknown as Document;
  const stop = watchScreens(router, page, (view) => void views.push(view));
  const click = (...selectors: ReadonlyArray<string>) =>
    listeners.get("click")?.({ target: new Clicked(selectors) } as unknown as Event);
  const enter = (...selectors: ReadonlyArray<string>) =>
    listeners.get("keydown")?.({
      key: "Enter",
      target: new Clicked(selectors),
    } as unknown as Event);
  // Loads what the history moves to, as the app's router component does.
  let loading: Promise<void> = Promise.resolve();
  router.history.subscribe(() => {
    loading = router.load();
  });
  const settled = () => loading;
  const go = async (to: string, search = {}) => {
    await router.navigate({ to, search: search as never });
    await settled();
  };
  return { router, views, click, enter, go, settled, stop };
};

describe("screens opened", () => {
  // The router's browser half, which reports each navigation once it has settled.
  beforeAll(() => void vi.stubGlobal("window", {}));
  afterAll(() => void vi.unstubAllGlobals());

  it("counts each screen once, as the route it is, with how it was reached", async () => {
    const { views, click, enter, go } = await setUp();
    click("a[href]", "[data-sidebar=sidebar]");
    await go("/orders");
    click("a[href]");
    await go("/orders/101");
    enter("[cmdk-root]");
    await go("/orders/102");
    click();
    await go("/orders");

    expect(views).toEqual([
      { routeId: "/", pathname: "/", via: "load" },
      { routeId: "/orders", pathname: "/orders", via: "sidebar" },
      { routeId: "/orders/$orderNo", pathname: "/orders/101", via: "link" },
      { routeId: "/orders/$orderNo", pathname: "/orders/102", via: "search" },
      { routeId: "/orders", pathname: "/orders", via: "action" },
    ]);
  });

  it("tells going back from following a link", async () => {
    const { router, views, click, go, settled } = await setUp();
    click("a[href]");
    await go("/orders");
    router.history.back();
    await settled();
    expect(views.at(-1)).toEqual({ routeId: "/", pathname: "/", via: "back" });
  });

  it("doesn't count a filter on the same screen, or anything once stopped", async () => {
    const { views, go, stop } = await setUp();
    await go("/orders");
    await go("/orders", { status: "open" });
    expect(views).toHaveLength(2);
    stop();
    await go("/orders/101");
    expect(views).toHaveLength(2);
  });
});
