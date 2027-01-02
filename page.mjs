// What crawl.mjs and waves.mjs both need of a page.

/** Runs in the page before its own code: nothing prints or opens a window, and calls in flight are counted. */
export const atStart = () => {
  window.print = () => {}; window.open = () => null;
  const real = window.fetch; window.asking = 0;
  window.fetch = (...a) => { window.asking++; return real(...a).finally(() => setTimeout(() => window.asking--, 0)); };
};

/** In the page: how long its text is, or -1 while it loads, goes to another page or has controls React hasn't taken over. */
export const stillness = () => {
  const router = window.__TSR_ROUTER__?.state;
  if (!router || window.asking > 0 || router.isLoading || router.status === "pending") return -1;
  if (document.querySelector('[aria-busy="true"], [data-slot="skeleton"]')) return -1;
  for (const el of document.querySelectorAll("main button, main input, main a, [role=dialog] button")) if (!Object.keys(el).some((k) => k.startsWith("__react"))) return -1;
  return document.body.innerHTML.length;
};

/**
 * Gives each call to the server to `handle`, which sends it on and answers it. Only the calls: with Playwright's own
 * routing on, the browser caches nothing and compiles the whole app for every page.
 */
export async function holdCalls(context, page, url, handle) {
  const cdp = await context.newCDPSession(page);
  cdp.on("Fetch.requestPaused", async ({ requestId, networkId, request }) => {
    try {
      const raw = request.postData ?? (request.hasPostData ? (await cdp.send("Network.getRequestPostData", { requestId: networkId })).postData : "");
      await handle({
        raw,
        requests: raw.trim().startsWith("[") ? JSON.parse(raw) : raw.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
        send: async (cookie, body = raw) => { const a = await fetch(request.url, { method: request.method, headers: { ...request.headers, cookie }, body }); return { status: a.status, type: a.headers.get("content-type") ?? "application/ndjson", body: await a.text() }; },
        answer: (responseCode, type, body) => cdp.send("Fetch.fulfillRequest", { requestId, responseCode, responseHeaders: [{ name: "content-type", value: type }], body: Buffer.from(body).toString("base64") }),
      });
    } catch { await cdp.send("Fetch.failRequest", { requestId, errorReason: "Aborted" }).catch(() => {}); }
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: `${url}/rpc*` }] });
}
