import { LoaderCircleIcon, SaveIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDirtyDialog } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { celebrate } from "@/lib/confetti";

/*
 * "Save" in the ⌘K menu: a joke. It saves nothing, at great length, one Save or Update button
 * at a time, and asks "Discard changes?" if you try to leave early.
 */

interface Step {
  readonly title: string;
  readonly body: string;
  /** How far along the bar says it is. It doesn't only go up. */
  readonly progress: number;
  /** Every one of them moves on; the first is the default. */
  readonly buttons: ReadonlyArray<string>;
  /** Something to do before the buttons work. */
  readonly gate?: "agree" | "format" | "type-save";
  /** Times the button must be pressed. */
  readonly presses?: number;
  /** Pretends to work for a moment first. */
  readonly slow?: true;
}

const steps: ReadonlyArray<Step> = [
  {
    title: "Save",
    body: "You may have unsaved changes. Save them?",
    progress: 0,
    buttons: ["Save"],
  },
  {
    title: "Update first?",
    body: "Before saving, RL One needs to update what it is about to save.",
    progress: 6,
    buttons: ["Update"],
  },
  {
    title: "Updated",
    body: "Your changes are now up to date. They still need saving.",
    progress: 13,
    buttons: ["Save changes"],
    slow: true,
  },
  {
    title: "Terms of save",
    body: "Please read and accept the following.",
    progress: 19,
    buttons: ["Save"],
    gate: "agree",
  },
  {
    title: "Save as",
    body: "How saved would you like it?",
    progress: 27,
    buttons: ["Save"],
    gate: "format",
  },
  {
    title: "Are you sure?",
    body: "A save can't be unsaved. Only updated.",
    progress: 38,
    buttons: ["Yes, save", "Update instead"],
  },
  {
    title: "Almost there",
    body: "Saving got to 99%. Press Update to nudge it the rest of the way.",
    progress: 99,
    buttons: ["Update"],
    slow: true,
  },
  {
    title: "Conflict",
    body: "Someone else saved at the same time. It was you, a moment ago. Which save do you keep?",
    progress: 61,
    buttons: ["Keep my save", "Keep my other save"],
  },
  {
    title: "Confirm by typing",
    body: "To make sure it's really you, type SAVE.",
    progress: 68,
    buttons: ["Save"],
    gate: "type-save",
  },
  {
    title: "Your save was updated",
    body: "Would you like to save the update?",
    progress: 74,
    buttons: ["Save update"],
    slow: true,
  },
  {
    title: "Your update was saved",
    body: "Would you like to update the save?",
    progress: 79,
    buttons: ["Update save"],
  },
  {
    title: "Approval needed",
    body: "Saves that take more than ten clicks need a manager's approval. Luckily, you can approve it yourself.",
    progress: 84,
    buttons: ["Approve my save"],
  },
  {
    title: "Press Save three times",
    body: "To be sure.",
    progress: 90,
    buttons: ["Save"],
    presses: 3,
  },
  {
    title: "Last one",
    body: "This is the final save.",
    progress: 97,
    buttons: ["Save"],
    slow: true,
  },
  {
    title: "Last one, really",
    body: "That was the second-to-last save.",
    progress: 99.9,
    buttons: ["Save"],
  },
];

const formats = ["Saved", "Very saved", "Updated (legacy)"] as const;

/** The pages of one run; it starts again each time the dialog opens. */
function SaveMarathonBody() {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [index, setIndex] = useState(0);
  const [clicks, setClicks] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [format, setFormat] = useState("");
  const [typed, setTyped] = useState("");
  const [pressed, setPressed] = useState(0);
  const [busy, setBusy] = useState(false);

  const step = steps[index];
  const done = step === undefined;
  useDirtyDialog(!done);

  const next = () => {
    setAgreed(false);
    setFormat("");
    setTyped("");
    setPressed(0);
    setBusy(false);
    if (index + 1 === steps.length) void celebrate("confetti");
    setIndex(index + 1);
  };

  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(next, 700);
    return () => window.clearTimeout(timer);
  });

  // Each page starts on the thing to do next, so Enter alone gets most of the way.
  useEffect(() => {
    form.current
      ?.querySelector<HTMLElement>(
        "input, [role=checkbox], [role=radio], button[type=submit]:not(:disabled)",
      )
      ?.focus();
  }, [index]);

  if (done) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Saved</DialogTitle>
          <DialogDescription>
            Saved in {clicks} clicks. Nothing had changed, so nothing was saved.
          </DialogDescription>
        </DialogHeader>
        <Bar progress={100} />
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setClicks(0);
              setIndex(0);
            }}
          >
            Save again
          </Button>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </>
    );
  }

  const ready =
    !busy &&
    (step.gate === "agree"
      ? agreed
      : step.gate === "format"
        ? format !== ""
        : step.gate === "type-save"
          ? typed.trim().toUpperCase() === "SAVE"
          : true);
  const pressesLeft = (step.presses ?? 1) - pressed;

  return (
    <form
      ref={form}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setClicks(clicks + 1);
        if (pressesLeft > 1) setPressed(pressed + 1);
        else if (step.slow) setBusy(true);
        else next();
      }}
    >
      <DialogHeader>
        <DialogTitle>{step.title}</DialogTitle>
        <DialogDescription>{step.body}</DialogDescription>
      </DialogHeader>

      {step.gate === "agree" && (
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={`${id}-agree`}
            checked={agreed}
            onCheckedChange={(checked) => setAgreed(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor={`${id}-agree`} className="font-normal">
            I understand that pressing Save will save, and that pressing Update will update.
          </Label>
        </div>
      )}
      {step.gate === "format" && (
        <RadioGroup value={format} onValueChange={setFormat}>
          {formats.map((option) => (
            <div key={option} className="flex items-center gap-2.5">
              <RadioGroupItem id={`${id}-${option}`} value={option} />
              <Label htmlFor={`${id}-${option}`} className="font-normal">
                {option}
              </Label>
            </div>
          ))}
        </RadioGroup>
      )}
      {step.gate === "type-save" && (
        <Input
          aria-label="Type SAVE"
          placeholder="SAVE"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      )}

      <Bar progress={busy ? Math.min(step.progress + 1, 99.9) : step.progress} />

      <DialogFooter className="sm:items-center">
        <span className="text-muted-foreground mr-auto text-xs">
          {/* Always one more. */}
          Step {index + 1} of {index + 2}
        </span>
        {step.buttons.map((label, i) => (
          <Button
            key={label}
            type="submit"
            variant={i === 0 ? "default" : "outline"}
            disabled={!ready}
          >
            {busy && i === 0 ? (
              <>
                <LoaderCircleIcon className="animate-spin" />
                Saving…
              </>
            ) : (
              <>
                {i === 0 && <SaveIcon />}
                {step.presses ? `${label} (${pressesLeft})` : label}
              </>
            )}
          </Button>
        ))}
      </DialogFooter>
    </form>
  );
}

function Bar({ progress }: { readonly progress: number }) {
  return (
    <div className="grid gap-1">
      <div
        role="progressbar"
        aria-label="Saved"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        className="bg-muted h-2 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full transition-[width] duration-500"
          style={{ width: `${progress}%` }}
        />
      </div>
      <span className="text-muted-foreground text-right text-xs tabular-nums">{progress}%</span>
    </div>
  );
}

/** The long way to save nothing. Escape and × ask "Discard changes?" until it is done. */
export function SaveMarathon({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <SaveMarathonBody />
      </DialogContent>
    </Dialog>
  );
}
