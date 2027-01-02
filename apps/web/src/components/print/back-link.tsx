import { createLink, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { planningBack, planningBackLabel } from "@/lib/planning-back";
import { cn } from "@/lib/utils";

const BackAnchor = ({ className, children, ...link }: ComponentProps<"a">) => (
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
);

/** The link above a page's title, back to the record or list it is from. */
export const BackLink = createLink(BackAnchor);

/** Back to the planning view that opened a print page (its address, `back`), else `children`. */
export function PlanningBackLink({
  back,
  children,
}: {
  readonly back: string | undefined;
  readonly children: ReactNode;
}) {
  const planning = planningBack(back);
  const navigate = useNavigate();
  if (planning === null) return children;
  return (
    <BackAnchor
      href={planning}
      onClick={(e) => {
        e.preventDefault();
        void navigate({ href: planning });
      }}
    >
      {planningBackLabel(planning)}
    </BackAnchor>
  );
}
