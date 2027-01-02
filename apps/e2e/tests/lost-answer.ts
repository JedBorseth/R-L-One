import type { Page } from "@playwright/test";

/** The app's calls to the server, which the browser sends as `/rpc` or `/rpc/`. */
export const RPC = /\/rpc\/?(\?.*)?$/;

/** Lets the first call of `tag` reach the server and save, then drops its answer. */
export async function loseFirstAnswer(page: Page, tag: string) {
  let calls = 0;
  await page.route(RPC, async (route) => {
    if (!route.request().postData()?.includes(`"${tag}"`)) return route.continue();
    calls += 1;
    if (calls > 1) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  return () => calls;
}

/**
 * Keeps every call (of `tag`, and `about` this, if given) from the server until `release()`.
 * `calls()` is how many were made.
 */
export async function holdCalls(page: Page, tag?: string, about = "") {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route(RPC, async (route) => {
    const body = route.request().postData() ?? "";
    if (tag === undefined || (body.includes(`"${tag}"`) && body.includes(about))) {
      calls += 1;
      await held;
    }
    await route.fallback();
  });
  return { release: () => release(), calls: () => calls };
}
