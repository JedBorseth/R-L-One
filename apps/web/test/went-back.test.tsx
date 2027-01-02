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

  it("leaves out only the question when the message has other news", async () => {
    const stop = onQuestion(() => {});
    const asked = askIsThatRight(question(60));
    getQuestion()?.answer(false);
    await asked;
    stop();
    const no = notSaved(question(60));
    const shown = () =>
      toast.getToasts().map((t) => ("title" in t ? [t.title, t.description] : []));
    const refused = (message: string) => renderToStaticMarkup(<Refusal message={message} />);

    // Goods received, then their board not issued.
    toast.error("Received, but not issued to job 7", {
      description: `${no} Issue it from the job.`,
    });
    expect(shown()).toEqual([["Received, but not issued to job 7", "Issue it from the job."]]);
    toast.dismiss();
    toast.error("Return 7 recorded, but no job was raised", { description: no });
    expect(shown()).toEqual([["Return 7 recorded, but no job was raised", undefined]]);
    toast.dismiss();
    // A list of what failed keeps the others.
    toast.error("Couldn't save every line", {
      description: `Line 1: ${no}\nLine 2: It is closed.`,
    });
    expect(shown()).toEqual([["Couldn't save every line", "Line 2: It is closed."]]);

    expect(refused(`${no} The boards marked issued went to the job.`)).toContain(
      "<span>The boards marked issued went to the job.</span>",
    );
    expect(refused(`Saved line 1, but not line 2. ${no}`)).toContain(
      "<span>Saved line 1, but not line 2.</span>",
    );
    expect(refused(`Couldn't save line 1: ${no}`)).toBe("");
    expect(refused(`The quote was not converted. ${no}`)).toBe("");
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
