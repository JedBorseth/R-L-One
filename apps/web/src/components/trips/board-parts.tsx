import { MoreHorizontalIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** A small button under a delivery's card. */
export function CardAction(props: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground h-6 gap-1 px-1.5 text-[11px] has-[>svg]:px-1.5"
      {...props}
    />
  );
}

/** A small button at the foot of a lane. */
export function LaneAction(props: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground h-7 justify-start px-2 text-xs"
      {...props}
    />
  );
}

/** The ⋯ of a card, or of a trip, seen once it is pointed at. */
export function MenuButton({ label, trip }: { readonly label: string; readonly trip?: boolean }) {
  return (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 data-[state=open]:opacity-100 absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded opacity-0 shadow-sm outline-none focus-visible:opacity-100 focus-visible:ring-[3px]",
          trip ? "group-hover/trip:opacity-100" : "group-hover/card:opacity-100",
        )}
      >
        <MoreHorizontalIcon className="size-3.5" />
      </button>
    </DropdownMenuTrigger>
  );
}

/** One choice of a `RadioGroup`; `children` are boxes that go with it, on its line. */
export function RadioRow({
  id,
  value,
  label,
  children,
}: {
  readonly id: string;
  readonly value: string;
  readonly label: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      className={cn("flex", children !== undefined && "flex-wrap", "items-center gap-2 text-sm")}
    >
      <RadioGroupItem id={id} value={value} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
      {children}
    </div>
  );
}
