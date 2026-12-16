import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { resourceName } from "./names.ts";

/**
 * The R2 bucket that keeps file content: attachments on records and proofs of delivery
 * (docs/attachments.md). Private: no public or custom domain, so files are only read through
 * the backend, which checks who is asking. `alchemy dev` emulates it locally.
 *
 * Near the database (Ohio, `DatabasePlacement`), where the backend runs. Staging's and
 * production's buckets are kept if the stack is ever destroyed, and Alchemy will not empty
 * them; a pull request's preview bucket holds only test files, so it is emptied and deleted
 * with the preview.
 */
export const Files = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const kept = stage === "prod" || stage === "staging";
  return yield* Cloudflare.R2.Bucket("Files", {
    name: yield* resourceName("files"),
    locationHint: "enam",
    forceDestroy: !kept,
  }).pipe(Alchemy.RemovalPolicy.retain(kept));
});
