import type { BackendFetch } from "./mcp/backend.ts";
import { PRIVATE_HEADERS } from "./private-headers.ts";

/**
 * The answer to `/s/file/<token>`: a file an email linked to because it was too big to attach
 * (docs/email.md, "Too big to attach"), or one neutral "not available" whatever the reason. The
 * backend is asked as nobody, and only a token's own shape is passed on.
 */
export const emailedFile = async (backend: BackendFetch, token: string): Promise<Response> => {
  const found = /^[A-Za-z0-9_-]{43}$/.test(token)
    ? await backend(new Request(`https://backend.internal/emailed-files/${token}`))
    : null;
  if (found === null || !found.ok) {
    await found?.body?.cancel();
    return new Response("This file is not available. Ask RL Packaging to send it again.", {
      status: 404,
      headers: { ...PRIVATE_HEADERS, "content-type": "text/plain; charset=utf-8" },
    });
  }
  const headers = new Headers(found.headers);
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) headers.set(name, value);
  return new Response(found.body, { headers });
};
