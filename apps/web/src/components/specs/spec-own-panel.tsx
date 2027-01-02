import { PencilIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";

/** A panel of what the item holds at every version: `form` is in its place while it is typed over. */
export function OwnPanel({
  title,
  description,
  edit,
  onEdit,
  form,
  children,
}: {
  readonly title: string;
  readonly description: string;
  /** What its button is called. */
  readonly edit: string;
  /** Left out when the user may not change it. */
  readonly onEdit: (() => void) | false;
  readonly form: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Panel
      title={title}
      description={description}
      action={
        onEdit &&
        !form && (
          <Button size="sm" variant="ghost" onClick={onEdit} aria-label={edit}>
            <PencilIcon />
            Edit
          </Button>
        )
      }
    >
      {form || children}
    </Panel>
  );
}

export function OwnPanelButtons({
  busy,
  onCancel,
}: {
  readonly busy: boolean;
  readonly onCancel: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      <Button type="submit" size="sm" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

/** What nobody has filled in yet. */
export const NotSet = () => <span className="text-muted-foreground">Not set</span>;
