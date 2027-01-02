import type { Attachment, AttachmentKind, RowId } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { useSave } from "@/lib/use-save";
import { attachmentsKey, copyAttachmentsMutation } from "@/rpc/attachments";
import { inToast } from "./in-toast";

/** Puts a file kept elsewhere on a record too: `name` is what that is called when it is done. */
export function useCopyFile(
  to: { readonly kind: AttachmentKind; readonly key: string; readonly poLineId?: RowId },
  name: string,
) {
  const copy = useSave(copyAttachmentsMutation, [attachmentsKey], inToast());
  const [adding, setAdding] = useState<number>();
  return {
    busy: copy.busy,
    /** The file being added is this one. */
    isAdding: (file: Attachment) => copy.busy && adding === file.id,
    add: async (file: Attachment) => {
      setAdding(file.id);
      if (await copy.run({ ...to, ids: [file.id] }))
        toast.success(`${file.fileName} added to ${name}`);
    },
  };
}
