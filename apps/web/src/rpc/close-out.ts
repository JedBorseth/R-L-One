import { attachmentsKey } from "@/rpc/attachments";
import { productionKey } from "@/rpc/production";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Close-out checks (domain CloseOut.ts). A photo added to the job's Documents changes them. */
export const jobCheckFactsQuery = (woNo: number) =>
  queriesOf(productionKey, attachmentsKey)("jobCheckFacts", { woNo });

export const jobCloseOutsQuery = (woNo: number) =>
  queriesOf(productionKey)("listJobCloseOuts", { woNo });

export const closeOutJobAtom = RlOneClient.mutation("closeOutJob");
