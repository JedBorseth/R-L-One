import type { Page } from "@playwright/test";

/** Lets the first call of `tag` reach the server and save, then drops its answer. */
export async function loseFirstAnswer(page: Page, tag: string) {
  let calls = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (!route.request().postData()?.includes(`"${tag}"`)) return route.continue();
    calls += 1;
    if (calls > 1) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  return () => calls;
}

/** Keeps every call (of `tag`, if named) from the server until `release()`. `calls()` is how many were made. */
export async function holdCalls(page: Page, tag?: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (tag === undefined || route.request().postData()?.includes(`"${tag}"`)) {
      calls += 1;
      await held;
    }
    await route.continue();
  });
  return { release: () => release(), calls: () => calls };
}
