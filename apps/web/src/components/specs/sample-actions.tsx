import type { SpecSample } from "@rl-one/domain";
import { type ReactNode, useState } from "react";
import type { Column } from "@/components/data-table";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { sampleReplyColumns } from "./sample-columns";

const EditSampleDialog = openedLater(() =>
  import("./sample-dialogs").then((m) => m.EditSampleDialog),
);
const SampleReplyDialog = openedLater(() =>
  import("./sample-dialogs").then((m) => m.SampleReplyDialog),
);
const SendSampleDialog = openedLater(() =>
  import("./send-sample-dialog").then((m) => m.SendSampleDialog),
);

/**
 * What can be done to the samples in a list: the dialogs, to put beside the table, and the
 * table's last columns (sent, replied and the buttons), for the rows it shows. Each button
 * only for users who may use it.
 */
export function useSampleActions(): {
  readonly dialogs: ReactNode;
  readonly columns: (rows: ReadonlyArray<SpecSample>) => ReadonlyArray<Column<SpecSample>>;
} {
  const [replying, setReplying] = useState<SpecSample | null>(null);
  const [editing, setEditing] = useState<SpecSample | null>(null);
  const [sending, setSending] = useState<SpecSample | null>(null);
  const { canCall } = useAccess();
  return {
    dialogs: (
      <>
        <SampleReplyDialog sample={replying} onOpenChange={(open) => !open && setReplying(null)} />
        <EditSampleDialog sample={editing} onOpenChange={(open) => !open && setEditing(null)} />
        <SendSampleDialog sample={sending} onOpenChange={(open) => !open && setSending(null)} />
      </>
    ),
    columns: (rows) =>
      sampleReplyColumns(rows, {
        onEdit: canCall("updateSpecSample") ? setEditing : undefined,
        onReply: canCall("replySpecSample") ? setReplying : undefined,
        onSend: canCall("sendSpecSample") ? setSending : undefined,
        canMake: canCall("makeSpecSample"),
      }),
  };
}
