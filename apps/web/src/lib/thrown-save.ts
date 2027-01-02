import * as Schema from "effect/Schema";
import { toast } from "sonner";
import { describeError } from "@/lib/errors";

/**
 * Why a form's own code could not make the save it was to send, from what it threw: a value its
 * contract doesn't take, past what the form checks itself. Null for anything else that goes wrong.
 */
export const whyThrown = (thrown: unknown): string | null =>
  Schema.isSchemaError(thrown) ? describeError(thrown) : null;

/**
 * Says so. Nothing was sent, no screen hears of it (a form's submit is not waited for), and the button
 * looked dead: pressed again and again, with the window still there and no word why.
 */
export const watchThrownSaves = (page: Window) => {
  const say = (thrown: unknown) => {
    const why = whyThrown(thrown);
    if (why !== null) toast.error("Not saved", { id: "thrown-save", description: why });
  };
  page.addEventListener("unhandledrejection", (event) => say(event.reason));
  page.addEventListener("error", (event) => say(event.error));
};
