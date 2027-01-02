import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { Toaster as Sonner, type ToasterProps, toast } from "sonner";
import { stillToSay } from "@/lib/is-that-right";
import { useTheme } from "@/lib/theme";
import { isTouchScreen, onTouchScreen } from "@/lib/touch-mark";
import { BOX_STOPPED, type StoppedBy, stoppedText, whenPutRight } from "@/lib/unread-number";

/** What was last said about a box, in one line. */
let said: string | null = null;
let stopLooking = () => {};

/** One at a time, however often the button is pressed, until the box is right. */
const sayWhatStopped = (event: Event) => {
  const stopped = (event as CustomEvent<StoppedBy>).detail;
  said = stoppedText(stopped);
  stopLooking();
  stopLooking = whenPutRight(stopped.at, () => toast.dismiss(BOX_STOPPED));
  sayError(`Check ${stopped.box} first`, {
    id: BOX_STOPPED,
    description: stopped.why,
    position: isTouchScreen() ? "top-left" : stopped.place,
  });
};

/**
 * A screen whose save was stopped at a box (`lib/pressed-button.ts`) says so as for any failure.
 * The box has said it already, so the screen's own is left out, as is what somebody went back from
 * (`lib/is-that-right.ts`).
 */
const sayError = toast.error;
const saysItAgain = (text: unknown) =>
  said !== null && typeof text === "string" && text.includes(said);
toast.error = (message, data) => {
  if (saysItAgain(message) || saysItAgain(data?.description)) return BOX_STOPPED;
  const left = stillToSay(message, data?.description);
  if (left === null) return BOX_STOPPED;
  return sayError(left.message, data && { ...data, description: left.description });
};

/**
 * On a touch screen messages come up over the screen's name: what is pressed there is at the
 * bottom, down the side and at the top right.
 */
const Toaster = ({ position = "bottom-right", ...props }: ToasterProps) => {
  const touch = useSyncExternalStore(onTouchScreen, isTouchScreen, () => false);
  const { preference: theme } = useTheme();
  useEffect(() => {
    document.addEventListener(BOX_STOPPED, sayWhatStopped);
    return () => document.removeEventListener(BOX_STOPPED, sayWhatStopped);
  }, []);

  return (
    <Sonner
      theme={theme}
      position={touch ? "top-left" : position}
      {...(touch && { offset: { top: 12, left: 88 }, mobileOffset: 8 })}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
