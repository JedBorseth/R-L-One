import { CALLER_HEADER, STAFF_USER_HEADER } from "@rl-one/domain";
import { RpcSerialization } from "effect/rpc";

/**
 * Headers only the website's own code may set: who is calling (`Authentication.ts`). They are
 * read from the HTTP request, which the website's proxies (`apps/web/src/server/backend.ts`)
 * and its MCP endpoint build; a call written into a request's body can never carry them.
 */
const WEBSITE_ONLY_HEADERS: ReadonlySet<string> = new Set([STAFF_USER_HEADER, CALLER_HEADER]);

/** What a caller is told when a call fails unexpectedly; the details stay in the logs. */
export const UNEXPECTED_ERROR = "Something went wrong on the server.";

const hiddenDefect = { name: "Error", message: UNEXPECTED_ERROR } as const;

type Message = { readonly [key: string]: unknown };

const isMessage = (value: unknown): value is Message =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isWebsiteOnly = (header: unknown) =>
  Array.isArray(header) &&
  typeof header[0] === "string" &&
  WEBSITE_ONLY_HEADERS.has(header[0].toLowerCase());

/** A call from the wire, without any website-only header it carries in the body. */
const withoutWebsiteHeaders = (message: unknown): unknown =>
  isMessage(message) && message._tag === "Request" && Array.isArray(message.headers)
    ? { ...message, headers: message.headers.filter((header) => !isWebsiteOnly(header)) }
    : message;

/**
 * The backend's RPC serialization: `base` with two guards at the wire, so they hold for every
 * call whatever its handler or middleware does.
 *
 * - Calls: website-only headers in a call's body are dropped (`WEBSITE_ONLY_HEADERS`).
 * - Answers: an unexpected failure (a defect: a database error, a bug) reaches the caller as
 *   `UNEXPECTED_ERROR`, never its message, which can name tables, columns and constraints.
 *   The details are logged here, with the RPC's name, for the Worker's logs.
 */
export const guardedSerialization = (
  base: RpcSerialization.RpcSerialization["Service"],
): RpcSerialization.RpcSerialization["Service"] =>
  RpcSerialization.RpcSerialization.of({
    ...base,
    makeUnsafe: (options) => {
      const parser = base.makeUnsafe(options);
      /** Each call's RPC, by request id, for the log. One parser serves one HTTP request. */
      const tags = new Map<string, string>();

      const hide = (requestId: unknown, defect: unknown) => {
        const tag = tags.get(String(requestId)) ?? "unknown";
        console.error(`RPC ${tag} failed unexpectedly:`, JSON.stringify(defect));
        return hiddenDefect;
      };

      const scrub = (response: unknown): unknown => {
        if (!isMessage(response)) return response;
        if (response._tag === "Defect")
          return { ...response, defect: hide(undefined, response.defect) };
        const exit = response.exit;
        if (response._tag !== "Exit" || !isMessage(exit) || !Array.isArray(exit.cause)) {
          return response;
        }
        if (!exit.cause.some((reason) => isMessage(reason) && reason._tag === "Die")) {
          return response;
        }
        const cause = exit.cause.map((reason) =>
          isMessage(reason) && reason._tag === "Die"
            ? { ...reason, defect: hide(response.requestId, reason.defect) }
            : reason,
        );
        return { ...response, exit: { ...exit, cause } };
      };

      return {
        decode: (data) =>
          parser.decode(data).map((message) => {
            if (
              isMessage(message) &&
              message._tag === "Request" &&
              typeof message.tag === "string"
            ) {
              tags.set(String(message.id), message.tag);
            }
            return withoutWebsiteHeaders(message);
          }),
        encode: (response) =>
          parser.encode(Array.isArray(response) ? response.map(scrub) : scrub(response)),
      };
    },
  });

const json = guardedSerialization(RpcSerialization.json);
const ndjson = guardedSerialization(RpcSerialization.ndjson);

/**
 * How an RPC request's calls and answers are written, by its `Content-Type`. The staff screens
 * send several calls in one request (`apps/web/src/rpc-client.ts`) as newline-delimited JSON,
 * and each answer is streamed back as soon as it is ready, so a slow report never holds up the
 * quick calls sent with it. Everything else (the MCP endpoint, tests) sends plain JSON and gets
 * every answer at once. Both are guarded (`guardedSerialization`).
 */
export const serializationFor = (
  contentType: string | undefined,
): RpcSerialization.RpcSerialization["Service"] =>
  (contentType ?? "").startsWith(RpcSerialization.ndjson.contentType) ? ndjson : json;
