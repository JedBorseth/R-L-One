import type { SpecDetail } from "@rl-one/domain";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { openedLater } from "@/lib/preloadable";

const SpecEditDialog = openedLater(() =>
  import("./spec-edit-dialog").then((m) => m.SpecEditDialog),
);

/** "Edit" on an item, which opens its design. */
export function SpecEditButton({
  spec,
  label,
}: {
  readonly spec: SpecDetail;
  /** The button's name for screen readers, where a page has more than one. */
  readonly label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-label={label}>
        <PencilIcon />
        Edit
      </Button>
      <SpecEditDialog spec={spec} open={open} onOpenChange={setOpen} />
    </>
  );
}
