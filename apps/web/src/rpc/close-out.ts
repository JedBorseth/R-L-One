import { attachmentsKey } from "@/rpc/attachments";
import { productionKey } from "@/rpc/production";
import { RlOneClient } from "@/rpc-client";

/**
 * Close-out checks (`CloseOut.ts` in the domain): what booking a job's last to stock is checked
 * against, and reconciling a job. A photo added to the job's Documents changes what is checked.
 */
export const jobCheckFactsQuery = (woNo: number) =>
  RlOneClient.query("jobCheckFacts", { woNo }, { reactivityKeys: [productionKey, attachmentsKey] });

/** A job's reconciliations, newest first. */
export const jobCloseOutsQuery = (woNo: number) =>
  RlOneClient.query("listJobCloseOuts", { woNo }, { reactivityKeys: [productionKey] });

export const closeOutJobAtom = RlOneClient.mutation("closeOutJob");
