import type * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit, type ErrorOverrides } from "@/lib/errors";

/** What `useSave` says for a button with no place to show a refusal: a toast, under `title`. */
export const inToast =
  (title?: string, words?: ErrorOverrides) => (exit: Exit.Exit<unknown, unknown>) => {
    const why = describeExit(exit, words);
    if (title === undefined) toast.error(why);
    else toast.error(title, { description: why });
    return null;
  };
