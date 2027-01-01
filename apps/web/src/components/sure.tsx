import { TriangleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { areaOf, watchEdits } from "@/components/refusal";
import { Button } from "@/components/ui/button";

/**
 * "Is that right?", for a number that could be right but is probably a slip: the save stops, the
 * question shows with the figures, and only its own button goes on. Asked again when the number
 * is changed to another surprising one, so pressing Save twice never answers it. It goes as soon
 * as its form is edited, as a `Refusal` does: it was about what was there before.
 *
 * In the submit: `if (!sure.ask(question)) return;`, and `sure.notice` above the buttons. Where
 * the boxes are not in the notice's own form, `sure.drop()` when one is edited.
 */
export function useSure() {
  // Each asking is one of its own, so the same question asked again shows again.
  const [asked, setAsked] = useState<{ readonly question: string } | null>(null);
  const answered = useRef<string | null>(null);
  const drop = () => setAsked(null);
  return {
    /** Whether to go on: nothing to ask, or this very question was answered. */
    ask: (next: string | null): boolean => {
      const goOn = next === null || next === answered.current;
      setAsked(goOn ? null : { question: next });
      return goOn;
    },
    drop,
    notice:
      asked === null ? null : (
        <Question
          asked={asked}
          onYes={() => {
            answered.current = asked.question;
          }}
        />
      ),
  };
}

function Question({
  asked,
  onYes,
}: {
  readonly asked: { readonly question: string };
  /** Before the form is sent again. */
  readonly onYes: () => void;
}) {
  const note = useRef<HTMLDivElement>(null);
  // Kept here, as a `Refusal` keeps it. The edit is heard before React hears it: were the form
  // drawn again now, its boxes would go back to what they held and the edit would be lost.
  const [edited, setEdited] = useState<typeof asked | null>(null);
  useLayoutEffect(() => {
    if (note.current === null) return;
    return watchEdits(
      areaOf(note.current),
      () => setEdited(asked),
      () => {},
    );
  }, [asked]);
  if (edited === asked) return null;
  return (
    <div
      ref={note}
      role="alert"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="size-4 shrink-0" />
      <p className="min-w-0 flex-1 basis-48">
        {asked.question} <span className="font-medium">Is that right?</span>
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={(e) => {
          onYes();
          e.currentTarget.form?.requestSubmit();
        }}
      >
        Yes, save it
      </Button>
    </div>
  );
}
