import { vi } from "vitest";

/** A call to `/rpc`, as it goes over the wire. */
export interface RpcCall {
  readonly id: string;
  readonly tag: string;
  readonly payload: Record<string, unknown>;
}

/**
 * Stands in for the server behind `/rpc`: every call is answered with the exit `exitOf` gives it,
 * as JSON. `reached` is given all a request carries first, and may throw as a dead connection
 * does. Undo with `vi.unstubAllGlobals()`.
 */
export const stubRpc = (
  exitOf: (call: RpcCall) => unknown,
  reached: (messages: ReadonlyArray<unknown>) => void = () => {},
) => {
  vi.stubGlobal("location", new URL("https://zz.example/"));
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const lines = (await new Response(init.body).text()).split("\n");
    const messages = lines.filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
    reached(messages);
    const exits = messages
      .filter((message) => message._tag === "Request")
      .map((call: RpcCall) =>
        JSON.stringify({ _tag: "Exit", requestId: call.id, exit: exitOf(call) }),
      );
    return new Response(`${exits.join("\n")}\n`, {
      headers: { "content-type": "application/ndjson" },
    });
  });
};

/** What the server answers a call it could serve. */
export const succeeds = (value: unknown) => ({ _tag: "Success", value });

/** Stands in for the browser's `document` and `window`; `show` hides and shows the tab. */
export const stubBrowser = () => {
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const window = Object.assign(new EventTarget(), { location: new URL("https://zz.example/") });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  return {
    window,
    show: (visible: boolean) => {
      document.visibilityState = visible ? "visible" : "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
};
