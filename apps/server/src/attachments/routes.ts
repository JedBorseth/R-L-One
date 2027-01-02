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
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { StoredFile } from "../files/FileStorage.ts";
import { callerVia } from "../history/session.ts";
import { invalid } from "../shared/refusals.ts";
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

const answer = (body: unknown, status: number) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

const refuse = (error: AttachmentUploadError) => answer(encodeError(error), STATUS[error._tag]);

/** Readable by every browser whatever letters `fileName` has. */
const disposition = (type: "inline" | "attachment", fileName: string) => {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

const upload = Effect.fn("AttachmentRoutes.upload")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const params = decodeParams(Object.fromEntries(url.searchParams));
  if (Option.isNone(params)) {
    return refuse(invalid("Say which record the file is for"));
  }
  const size = Number(request.headers["content-length"] ?? Number.NaN);
  if (!Number.isSafeInteger(size) || size < 0) {
    return refuse(invalid("The upload did not say how big the file is"));
  }
  const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
  const store = yield* AttachmentStore;
  const via = callerVia(request.headers[CALLER_HEADER]);
  const body = web.body ?? new Uint8Array();
  return yield* store.upload({ ...params.value, size, body, via }).pipe(
    Effect.match({
      onFailure: refuse,
      onSuccess: (saved) => answer(encodeAttachment(saved), 201),
    }),
  );
});

/** Shown in place when it is a PDF or picture, unless `save`; else saved. */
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

const download = Effect.fn("AttachmentRoutes.download")(function* (id: number, url: URL) {
  const store = yield* AttachmentStore;
  return yield* store.open(id).pipe(
    Effect.match({
      onFailure: refuse,
      onSuccess: ({ file, content }) =>
        fileResponse(file, content, {
          save: url.searchParams.has("download"),
          // A file's content never changes, but who may see it can.
          cacheControl: "private, no-cache",
        }),
    }),
  );
});

/**
 * File content over plain HTTP (docs/attachments.md), streamed to and from storage rather than held
 * in memory inside an RPC message: `POST /files/attachments?kind=&key=&fileName=&note=` with the
 * file as the body, `GET /files/attachments/<id>`, and `?download` to save rather than open it. The
 * website's proxy sends the signed-in user, as it does for `/rpc`.
 */
export const attachmentRoutes = Effect.fn("AttachmentRoutes")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const user = decodeStaffUser(request.headers[STAFF_USER_HEADER]);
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

export const isAttachmentRoute = (url: URL): boolean =>
  url.pathname === ATTACHMENT_FILES_PATH || url.pathname.startsWith(`${ATTACHMENT_FILES_PATH}/`);
