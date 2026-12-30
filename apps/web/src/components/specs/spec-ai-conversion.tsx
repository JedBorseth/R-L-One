import { useAtomSet } from "@effect/atom-react";
import type { SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { AiConversionNotice } from "@/components/app/ai-conversion";
import { OpenOriginalQuote } from "@/components/app/original-quote";
import { useAccess } from "@/lib/access";
import { markSpecAiReviewedMutation, specsKey } from "@/rpc/specs";

/** Where an item AI read from a file came from, and Mark checked, which approving it waits for. */
export function SpecAiConversion({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const mark = useAtomSet(markSpecAiReviewedMutation, { mode: "promiseExit" });
  return (
    <AiConversionNotice
      conversion={spec.aiConversion}
      what="item"
      original={
        spec.aiConversion && (
          <OpenOriginalQuote kind="spec" recordKey={spec.specNo} conversion={spec.aiConversion} />
        )
      }
      canCheck={canCall("markSpecAiReviewed")}
      onCheck={async () => {
        const exit = await mark({ payload: { specNo: spec.specNo }, reactivityKeys: [specsKey] });
        if (Exit.isSuccess(exit)) toast.success(`Item ${spec.specNo} is checked`);
        return exit;
      }}
    />
  );
}
