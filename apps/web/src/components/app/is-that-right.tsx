import { useRef, useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getQuestion, onQuestion } from "@/lib/is-that-right";

/**
 * Asks about a number that is probably a slip, over whatever was being saved
 * (`lib/is-that-right.ts`). Yes saves it as typed; no leaves the form as it was, to put right.
 */
export function IsThatRight() {
  const question = useSyncExternalStore(onQuestion, getQuestion, () => undefined);
  // What it asked stays readable while it closes.
  const last = useRef("");
  if (question !== undefined) last.current = question.text;
  return (
    <AlertDialog
      open={question !== undefined}
      onOpenChange={(open) => !open && question?.answer(false)}
    >
      <AlertDialogContent className="sm:max-w-[460px]">
        <AlertDialogHeader>
          <AlertDialogTitle>Is that right?</AlertDialogTitle>
          <AlertDialogDescription>{last.current}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back and change it</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              question?.answer(true);
            }}
          >
            Yes, save it
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
