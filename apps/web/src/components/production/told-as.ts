import type * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";

/** `useSave`'s `say` for a refusal that is a toast: `failed`, then why. */
export const toldAs =
  (failed: string, describe: (exit: Exit.Exit<unknown, unknown>) => string | null = describeExit) =>
  (exit: Exit.Exit<unknown, unknown>) => {
    toast.error(failed, { description: describe(exit) });
    return null;
  };
