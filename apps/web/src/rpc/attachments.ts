import {
  type Attachment,
  AttachmentJson,
  type AttachmentKind,
  AttachmentUploadErrorJson,
  attachmentUploadUrl,
  type UploadAttachmentParams,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { describeError } from "@/lib/errors";
import { handleUnauthorizedSession } from "@/lib/session-cache";
import { RlOneClient } from "@/rpc-client";

/** Files on records (docs/attachments.md): the Files panel on each record page. */
export const attachmentsKey = "attachments";

/** A record's files, newest first, without their content. */
export const attachmentsQuery = (kind: AttachmentKind, key: string) =>
  RlOneClient.query("listAttachments", { kind, key }, { reactivityKeys: [attachmentsKey] });

export const updateAttachmentMutation = RlOneClient.mutation("updateAttachment");
export const deleteAttachmentMutation = RlOneClient.mutation("deleteAttachment");
export const copyAttachmentsMutation = RlOneClient.mutation("copyAttachments");

const decodeAttachment = Schema.decodeUnknownOption(AttachmentJson);
const decodeError = Schema.decodeUnknownOption(AttachmentUploadErrorJson);

/** What became of an upload: the saved file, or why it wasn't saved. */
export type UploadResult =
  | { readonly ok: true; readonly attachment: Attachment }
  | { readonly ok: false; readonly message: string };

/**
 * Uploads `file` to a record. File content doesn't go through RPC: it is streamed to
 * `/files/attachments` (`attachmentUploadUrl`), which the website forwards to the backend.
 * `onProgress` hears the share sent so far, from 0 to 1.
 */
export const uploadAttachmentFile = (
  params: UploadAttachmentParams,
  file: Blob,
  onProgress?: (sent: number) => void,
): Promise<UploadResult> =>
  new Promise((resolve) => {
    // XMLHttpRequest, not fetch: only it reports upload progress, which a big file needs.
    const request = new XMLHttpRequest();
    request.open("POST", attachmentUploadUrl(params));
    request.setRequestHeader("content-type", "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    request.onload = () => {
      if (request.status === 201) {
        const attachment = decodeAttachment(request.response);
        if (attachment._tag === "Some") return resolve({ ok: true, attachment: attachment.value });
      }
      const error = decodeError(request.response);
      if (request.status === 401) {
        const back = handleUnauthorizedSession(true);
        if (back) return resolve(back.then(() => uploadAttachmentFile(params, file, onProgress)));
      }
      resolve({
        ok: false,
        message: describeError(error._tag === "Some" ? error.value : undefined),
      });
    };
    request.onerror = () =>
      resolve({ ok: false, message: describeError({ _tag: "RpcClientError" }) });
    request.send(file);
  });
