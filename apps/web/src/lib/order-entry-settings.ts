import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { orderEntrySettingsAtom } from "@/rpc/setup";

/**
 * Whether a new order's jobs are ticked to go to Board decisions before anyone changes it
 * (Setup › Document numbers, Order entry). False until it has loaded.
 */
export function useSendForBoardDecision(): boolean {
  const defaults = useAtomValue(orderEntrySettingsAtom);
  return AsyncResult.isSuccess(defaults) && defaults.value.sendForBoardDecision;
}
