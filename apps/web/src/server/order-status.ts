import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { refuseOtherSites } from "./backend.ts";
import { countOrderStatusView, readOrderStatus } from "./order-status-backend.ts";

/**
 * The customer's order-status page, read and counted for the browser (docs/auth.md, "Customer
 * pages"). Both are posts, so the token goes in the body and never in another address.
 */

const tokenOf = (token: string): string => (typeof token === "string" ? token : "");

const backend = (request: Request): Promise<Response> => env.BACKEND.fetch(request);

/**
 * How long the HTML waits for the order. After that the page goes out saying it couldn't be
 * loaded, and the browser asks once more, for as long as it takes.
 */
const HTML_WAITS = "4 seconds";
const BROWSER_WAITS = "2 minutes";

/** What the page shows: read while its HTML is rendered, or again by the browser. */
export const getOrderStatusPage = createServerFn({ method: "POST" })
  .validator(tokenOf)
  .handler(({ data: token }) => {
    const request = getRequest();
    refuseOtherSites(request);
    return readOrderStatus(backend, token, request.method === "POST" ? BROWSER_WAITS : HTML_WAITS);
  });

/** The browser shows the page: count a view of the link. */
export const countOrderStatusPageView = createServerFn({ method: "POST" })
  .validator(tokenOf)
  .handler(async ({ data: token }) => {
    refuseOtherSites(getRequest());
    await countOrderStatusView(backend, token);
  });
