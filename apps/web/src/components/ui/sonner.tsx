import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Toaster as Sonner, type ToasterProps, toast } from "sonner";
import { useTheme } from "@/lib/theme";
import { BOX_STOPPED, type StoppedBy } from "@/lib/unread-number";

/** One message at a time, however often the button is pressed. */
const sayWhatStopped = (event: Event) => {
  const { box, why } = (event as CustomEvent<StoppedBy>).detail;
  // At the top: the button it stopped is at the foot of most forms, and pressed again next.
  toast.error(`Check ${box} first`, {
    id: BOX_STOPPED,
    description: why,
    position: "top-center",
  });
};

const Toaster = ({ ...props }: ToasterProps) => {
  const { preference: theme } = useTheme();
  useEffect(() => {
    document.addEventListener(BOX_STOPPED, sayWhatStopped);
    return () => document.removeEventListener(BOX_STOPPED, sayWhatStopped);
  }, []);

  return (
    <Sonner
      theme={theme}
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
