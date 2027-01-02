import { toast } from "sonner";
import { describeExit } from "@/lib/errors";
import { type Save, useSave } from "@/lib/use-save";
import { quoteWorkflowKeys } from "@/rpc/quote-workflow";

type Atom<Payload, A, E> = Parameters<typeof useSave<Payload, A, E>>[0];

/** `useSave` for what is done to a quote: a refusal is a toast, `couldNot` with the reason under it. */
export const useQuoteSave = <Payload, A, E>(
  atom: Atom<Payload, A, E>,
  quoteNo: number,
  couldNot: string,
  keys: ReadonlyArray<unknown> = quoteWorkflowKeys(quoteNo),
): Save<Payload, A> =>
  useSave(atom, keys, (exit) => {
    toast.error(couldNot, { description: describeExit(exit) ?? undefined });
    return null;
  });

/** A note as it is sent: trimmed, and left out when nothing is written. */
export const noted = (text: string) => (text.trim() === "" ? {} : { note: text.trim() });
