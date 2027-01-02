import type * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";

/** `useSave`'s `say` for a save whose refusal is a toast; `otherwise` is for one with no reason. */
export const toastRefusal = (otherwise: string) => (exit: Exit.Exit<unknown, unknown>) => {
  toast.error(describeExit(exit) ?? otherwise);
  return null;
};
