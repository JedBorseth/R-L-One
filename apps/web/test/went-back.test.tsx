import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { beforeEach, describe, expect, it } from "vitest";
import { Refusal } from "@/components/refusal";
import "@/components/ui/sonner";
import { describeError } from "@/lib/errors";
import { askIsThatRight, getQuestion, onQuestion } from "@/lib/is-that-right";

const question = (n: number) =>
  `${n} blanks a sheet is more than the layout fits, 4: the job would run short of sheets.`;
/** What every screen says of a save the server asked about. */
const notSaved = (text: string) => describeError({ _tag: "NeedsConfirming", question: text });
const toasts = () => toast.getToasts().length;

describe("a save somebody went back from", () => {
  beforeEach(() => {
    toast.dismiss();
  });

  it("is not said to have failed, in a message or on the form", async () => {
    const stop = onQuestion(() => {});
    const asked = askIsThatRight(question(40));
    getQuestion()?.answer(false);
    expect(await asked).toBe(false);
    stop();

    toast.error("Couldn't save the quote", { description: notSaved(question(40)) });
    toast.error(notSaved(question(40)));
    expect(toasts()).toBe(0);
    expect(renderToStaticMarkup(<Refusal message={`Line 1: ${notSaved(question(40))}`} />)).toBe(
      "",
    );
  });

  it("is still said when nobody could be asked, or something else went wrong", async () => {
    expect(await askIsThatRight(question(50))).toBe(false);
    toast.error("Couldn't save the quote", { description: notSaved(question(50)) });
    expect(toasts()).toBe(1);
    expect(renderToStaticMarkup(<Refusal message={notSaved(question(50))} />)).toContain(
      "50 blanks",
    );
    expect(renderToStaticMarkup(<Refusal message="The quote was sent." />)).toContain("was sent");
  });
});
