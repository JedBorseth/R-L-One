import type * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";

/** What `useSave` says for a button with no place to show a refusal: a toast, under `title`. */
export const inToast = (title?: string) => (exit: Exit.Exit<unknown, unknown>) => {
  const why = describeExit(exit);
  if (title === undefined) toast.error(why);
  else toast.error(title, { description: why });
  return null;
};
