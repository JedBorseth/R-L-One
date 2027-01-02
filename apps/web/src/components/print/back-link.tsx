import { createLink } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The link above a page's title, back to the record or list it is from. */
export const BackLink = createLink(({ className, children, ...link }: ComponentProps<"a">) => (
  <a
    className={cn(
      "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm",
      className,
    )}
    {...link}
  >
    <ArrowLeftIcon className="size-3.5" />
    {children}
  </a>
));
