import type { AttachmentKind } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/** Files on records (docs/attachments.md): the Files panel on each record page. */
export const attachmentsKey = "attachments";

/** A record's files, newest first, without their content. */
export const attachmentsQuery = (kind: AttachmentKind, key: string) =>
  RlOneClient.query("listAttachments", { kind, key }, { reactivityKeys: [attachmentsKey] });

/** One file with its content, fetched when someone opens or downloads it. */
export const getAttachmentLookup = RlOneClient.lookup("getAttachment");

export const uploadAttachmentMutation = RlOneClient.mutation("uploadAttachment");
export const updateAttachmentMutation = RlOneClient.mutation("updateAttachment");
export const deleteAttachmentMutation = RlOneClient.mutation("deleteAttachment");
