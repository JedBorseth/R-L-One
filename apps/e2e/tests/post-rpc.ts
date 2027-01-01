import type { APIRequestContext, APIResponse } from "@playwright/test";

/**
 * Posts one staff RPC with the context's cookies, and says yes when the server asks "Is that
 * right?" (docs/surprising-numbers.md): a test that sets up a late order means its past date.
 */
export async function postRpc(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<APIResponse> {
  const saidYes: Array<string> = [];
  for (;;) {
    const response = await request.post("/rpc", {
      headers: {
        "content-type": "application/json",
        "x-rl-one-said-yes": encodeURIComponent(JSON.stringify(saidYes)),
      },
      data: { _tag: "Request", id: "1", tag, payload, headers: [] },
    });
    const question = /"NeedsConfirming","question":("(?:[^"\\]|\\.)*")/.exec(await response.text());
    const asked = question === null ? null : (JSON.parse(question[1]!) as string);
    if (asked === null || saidYes.includes(asked)) return response;
    saidYes.push(asked);
  }
}
