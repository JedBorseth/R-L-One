import { type ReactNode, useId, useState } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** A dialog that asks why before it does something. `onSave` gives what went wrong, or null. */
export function ReasonDialog({
  title,
  description,
  label,
  placeholder,
  missing,
  action,
  maxLength = 500,
  open,
  onOpenChange,
  onSave,
}: {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly label: string;
  readonly placeholder?: string;
  /** What to say when the reason is left blank. */
  readonly missing: string;
  /** The button that saves. */
  readonly action: string;
  readonly maxLength?: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (reason: string) => Promise<string | null>;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReason("");
    setError(null);
    onOpenChange(false);
  };
  const run = async () => {
    if (reason.trim() === "") return setError(missing);
    setBusy(true);
    const failed = await onSave(reason.trim());
    setBusy(false);
    if (failed) return setError(failed);
    close();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHead title={title}>{description}</DialogHead>
        <div className="grid gap-2">
          <Label htmlFor={id}>{label}</Label>
          <Textarea
            id={id}
            rows={2}
            maxLength={maxLength}
            placeholder={placeholder}
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
        </div>
        <Refusal message={error} plain />
        <DialogButtons onCancel={close} locked={busy} save={action} busy={busy} onSave={run} />
      </DialogContent>
    </Dialog>
  );
}
