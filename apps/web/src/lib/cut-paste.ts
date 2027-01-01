import type { ClipboardEvent } from "react";
import { toast } from "sonner";

/** How many characters of `pasted` a box of at most `max` has no room for. */
export const cutOff = (
  box: { readonly value: string; readonly from: number; readonly to: number },
  pasted: string,
  max: number,
): number => Math.max(0, box.value.length - (box.to - box.from) + pasted.length - max);

/** A box with a limit drops the end of a long paste without a word: this says so. */
export const sayCut = (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
  const box = event.currentTarget;
  if (box.maxLength < 0) return;
  const pasted = event.clipboardData.getData("text");
  const from = box.selectionStart ?? box.value.length;
  const cut = cutOff(
    { value: box.value, from, to: box.selectionEnd ?? from },
    pasted,
    box.maxLength,
  );
  if (cut === 0) return;
  toast.warning(`Only ${box.maxLength} characters fit here`, {
    description: `The last ${cut} of what you pasted ${cut === 1 ? "was" : "were"} left out.`,
    position: "top-center",
  });
};
