import type { ReactNode } from "react";
import { DialogHead } from "@/components/dialog-parts";
import { Dialog, DialogContent } from "@/components/ui/dialog";

/** A dialog whose words stay while it closes; what asks is drawn by the caller only while open. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  about,
  className = "sm:max-w-md",
  children,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly about: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={className}>
        <DialogHead title={title}>{about}</DialogHead>
        {children}
      </DialogContent>
    </Dialog>
  );
}
