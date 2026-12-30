import {
  ATTACHMENT_FILES_PATH,
  AttachmentJson,
  type AttachmentUploadError,
  AttachmentUploadErrorJson,
  attachmentPreview,
  CALLER_HEADER,
  CurrentUser,
  STAFF_USER_HEADER,
  StaffUser,
  Unauthorized,
  UploadAttachmentParams,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { StoredFile } from "../files/FileStorage.ts";
import { callerVia } from "../history/session.ts";
import { AttachmentStore } from "./AttachmentStore.ts";

const decodeStaffUser = Schema.decodeUnknownOption(Schema.fromJsonString(StaffUser));
const decodeParams = Schema.decodeUnknownOption(UploadAttachmentParams);
const encodeAttachment = Schema.encodeSync(AttachmentJson);
const encodeError = Schema.encodeSync(AttachmentUploadErrorJson);

const STATUS: { readonly [Tag in AttachmentUploadError["_tag"]]: number } = {
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  ValidationFailed: 400,
};

/** A refusal, as JSON the browser decodes with `AttachmentUploadError`. */
const refuse = (error: AttachmentUploadError) =>
  HttpServerResponse.jsonUnsafe(encodeError(error), {
    status: STATUS[error._tag],
    headers: { "cache-control": "no-store" },
  });

/** `Content-Disposition` for `fileName`, readable by every browser whatever its letters. */
const disposition = (type: "inline" | "attachment", fileName: string) => {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

/** Saves the request's body as a new file on the record its query names. */
const upload = Effect.fn("AttachmentRoutes.upload")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const params = decodeParams(Object.fromEntries(url.searchParams));
  if (Option.isNone(params)) {
    return refuse(new ValidationFailed({ message: "Say which record the file is for" }));
  }
  const size = Number(request.headers["content-length"] ?? Number.NaN);
  if (!Number.isSafeInteger(size) || size < 0) {
    return refuse(new ValidationFailed({ message: "The upload did not say how big the file is" }));
  }
  const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
  const store = yield* AttachmentStore;
  const via = callerVia(request.headers[CALLER_HEADER]);
  const body = web.body ?? new Uint8Array();
  return yield* store.upload({ ...params.value, size, body, via }).pipe(
    Effect.match({
      onFailure: refuse,
      onSuccess: (saved) =>
        HttpServerResponse.jsonUnsafe(encodeAttachment(saved), {
          status: 201,
          headers: { "cache-control": "no-store" },
        }),
    }),
  );
});

/** `file` as an answer: shown in place when it is a PDF or picture, unless `save`, else saved. */
export const fileResponse = (
  file: { readonly fileName: string; readonly contentType: string },
  content: StoredFile,
  options: { readonly save: boolean; readonly cacheControl: string },
) => {
  const inline = attachmentPreview(file.contentType) !== null && !options.save;
  return HttpServerResponse.raw(content.body, {
    status: 200,
    contentType: inline ? file.contentType : "application/octet-stream",
    contentLength: content.size,
    headers: {
      "content-disposition": disposition(inline ? "inline" : "attachment", file.fileName),
      // The type is decided here, never guessed from the bytes; and a file can't run script.
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "cache-control": options.cacheControl,
    },
  });
};

/** Sends file `id`: in place when it is a PDF or picture the browser may show, else saved. */
const download = Effect.fn("AttachmentRoutes.download")(function* (id: number, url: URL) {
  const store = yield* AttachmentStore;
  const opened = yield* store.open(id).pipe(Effect.result);
  if (opened._tag === "Failure") return refuse(opened.failure);
  const { file, content } = opened.success;
  return fileResponse(file, content, {
    save: url.searchParams.has("download"),
    // A file's content never changes, but who may see it can.
    cacheControl: "private, no-cache",
  });
});

/**
 * File content over plain HTTP (docs/attachments.md), beside the RPC endpoint: a file is
 * streamed to and from storage rather than held in memory inside an RPC message.
 *
 * - `POST /files/attachments?kind=&key=&fileName=&note=` with the file as the body.
 * - `GET /files/attachments/<id>`, and `?download` to save rather than open it.
 *
 * The website's proxy forwards these with the signed-in user in `x-rl-one-user`, as it does
 * `/rpc`, and `AttachmentStore` checks the record kind's permissions.
 */
export const attachmentRoutes = Effect.fn("AttachmentRoutes")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const raw = request.headers[STAFF_USER_HEADER];
  const user = raw === undefined ? Option.none<StaffUser>() : decodeStaffUser(raw);
  if (Option.isNone(user)) return refuse(new Unauthorized());

  const rest = url.pathname.slice(ATTACHMENT_FILES_PATH.length);
  const response =
    rest === "" && request.method === "POST"
      ? upload(request, url)
      : /^\/[1-9][0-9]{0,8}$/.test(rest) && request.method === "GET"
        ? download(Number(rest.slice(1)), url)
        : Effect.succeed(HttpServerResponse.text("Not found", { status: 404 }));
  return yield* Effect.provideService(response, CurrentUser, user.value);
});

/** Whether `url` is one `attachmentRoutes` answers. */
export const isAttachmentRoute = (url: URL): boolean =>
  url.pathname === ATTACHMENT_FILES_PATH || url.pathname.startsWith(`${ATTACHMENT_FILES_PATH}/`);
