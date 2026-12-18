import { useAtomRefresh } from "@effect/atom-react";
import { type CheckWarning, canUploadAttachments, type JobCheckFacts } from "@rl-one/domain";
import { CameraIcon, CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { uploadAttachmentFile } from "@/rpc/attachments";
import { jobCheckFactsQuery } from "@/rpc/close-out";

/**
 * The last-off check of a finished job: whoever checked the last box off the machine (print,
 * scores, glue, bundle count) puts their initials; a sample job or a new item also keeps a photo
 * of it in the job's Documents. Used when booking the job's last to stock and when reconciling.
 */
export function LastOffCheck({
  facts,
  initials,
  onInitials,
  idPrefix,
}: {
  readonly facts: JobCheckFacts;
  readonly initials: string;
  readonly onInitials: (initials: string) => void;
  readonly idPrefix: string;
}) {
  const { can } = useAccess();
  const refresh = useAtomRefresh(jobCheckFactsQuery(facts.woNo));
  const file = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const wantsPhoto = facts.sample || facts.newItem;
  const canUpload = canUploadAttachments("job", can);

  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    setUploading(true);
    const extension = chosen.name.includes(".") ? chosen.name.split(".").pop() : "jpg";
    const result = await uploadAttachmentFile(
      {
        kind: "job",
        key: String(facts.woNo),
        fileName: `Last-off job ${facts.woNo}.${extension}`,
        note: "Photo of the last-off",
      },
      chosen,
    );
    setUploading(false);
    if (file.current) file.current.value = "";
    if (result.ok) {
      toast.success("Photo kept in the job's Documents");
      refresh();
    } else toast.error("Couldn't keep the photo", { description: result.message });
  };

  return (
    <div className="grid gap-3 rounded-lg border px-3 py-3" data-testid="last-off-check">
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-last-off`}>Last-off checked by</FieldLabel>
        <Input
          id={`${idPrefix}-last-off`}
          className="w-32 uppercase"
          maxLength={10}
          autoComplete="off"
          placeholder="Initials"
          value={initials}
          onChange={(e) => onInitials(e.target.value)}
        />
        <FieldDescription>
          Print, scores, glue and bundle count on the last box off the machine.
        </FieldDescription>
      </Field>
      {wantsPhoto && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {facts.photoOnFile ? (
            <span className="text-success-ink inline-flex items-center gap-1.5">
              <CheckIcon className="size-4" />
              Photo kept in the job's Documents
            </span>
          ) : (
            <span className="text-muted-foreground">
              {facts.sample ? "A sample job" : "A new item"}: keep a photo of the last-off.
            </span>
          )}
          {canUpload && (
            <>
              <input
                ref={file}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                aria-label="Photo of the last-off"
                onChange={(e) => void upload(e.target.files?.[0])}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={uploading}
                onClick={() => file.current?.click()}
              >
                <CameraIcon />
                {facts.photoOnFile ? "Add another photo" : "Add photo"}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Warnings to say why for, with the reason they need. */
export function CheckWarnings({
  warnings,
  reason,
  onReason,
  id,
  placeholder,
}: {
  readonly warnings: ReadonlyArray<CheckWarning>;
  readonly reason: string;
  readonly onReason: (reason: string) => void;
  readonly id: string;
  readonly placeholder: string;
}) {
  if (warnings.length === 0) return null;
  return (
    <div className="grid gap-2">
      <ul
        role="status"
        aria-label="Checks"
        className="bg-warning-soft text-warning-ink grid gap-1.5 rounded-lg px-3 py-2 text-sm"
      >
        {warnings.map((w) => (
          <li key={`${w.kind}:${w.message}`} className="flex items-start gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            {w.message}
          </li>
        ))}
      </ul>
      <Field>
        <FieldLabel htmlFor={id}>Reason</FieldLabel>
        <Input
          id={id}
          placeholder={placeholder}
          value={reason}
          onChange={(e) => onReason(e.target.value)}
        />
        <FieldDescription>Kept on the job's History. Or put it right and save.</FieldDescription>
      </Field>
    </div>
  );
}
