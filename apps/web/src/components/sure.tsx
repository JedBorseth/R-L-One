import { TriangleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { areaOf, watchEdits } from "@/components/refusal";
import { Button } from "@/components/ui/button";

/**
 * "Is that right?", for a number that is probably a slip: the save stops, and only the question's
 * own button goes on, so pressing Save twice never answers it. It goes as soon as the form is
 * edited. In the submit: `if (!sure.ask(question)) return;`, with `sure.notice` above the buttons;
 * `sure.drop()` when a box outside the notice's form is edited.
 */
export function useSure() {
  // An object, so the same question asked again shows again.
  const [asked, setAsked] = useState<{ readonly question: string } | null>(null);
  const answered = useRef<string | null>(null);
  const drop = () => setAsked(null);
  return {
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
  readonly onYes: () => void;
}) {
  const note = useRef<HTMLDivElement>(null);
  // Kept here: the edit is heard before React hears it, and drawing the form again now would put
  // its boxes back to what they held.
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
