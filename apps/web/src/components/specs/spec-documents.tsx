import type { SpecDocument } from "@rl-one/domain";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useSavingDialog } from "@/components/confirm";
import { useChange } from "@/components/customers/record-dialogs";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { fillColumn, OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { text } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  addSpecDocumentMutation,
  removeSpecDocumentMutation,
  specDocumentsKey,
  specDocumentsQuery,
  updateSpecDocumentMutation,
} from "@/rpc/specs";

function RowButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button variant="ghost" size="icon" className="size-7" aria-label={label} onClick={onClick}>
      {children}
    </Button>
  );
}

const documentColumns = (
  onEdit: ((doc: SpecDocument) => void) | undefined,
  onRemove: ((doc: SpecDocument) => void) | undefined,
): ReadonlyArray<Column<SpecDocument>> => [
  {
    header: "Reference",
    cell: (d) =>
      /^https?:\/\//.test(d.url) ? (
        <a href={d.url} target="_blank" rel="noreferrer" className="underline">
          {d.reference}
        </a>
      ) : (
        d.reference
      ),
    sort: (d) => d.reference,
  },
  {
    header: "Location",
    cell: (d) => (
      <span data-whole="" className="block max-w-xs truncate" title={d.url || undefined}>
        {text(d.url)}
      </span>
    ),
    sort: (d) => d.url,
    priority: 2,
  },
  { header: "Notes", cell: (d) => <OneLine fill>{d.notes}</OneLine>, className: fillColumn },
  {
    header: "Reminds on",
    cell: (d) =>
      [d.remindOnJobSheet && "job sheet", d.remindOnAcknowledgement && "acknowledgement"]
        .filter(Boolean)
        .join(", ") || "—",
    priority: 1,
  },
  {
    header: "",
    cell: (d) => (
      <div className="flex justify-end gap-1">
        {onEdit && (
          <RowButton label={`Edit document ${d.reference}`} onClick={() => onEdit(d)}>
            <PencilIcon />
          </RowButton>
        )}
        {onRemove && (
          <RowButton label={`Remove document ${d.reference}`} onClick={() => onRemove(d)}>
            <Trash2Icon />
          </RowButton>
        )}
      </div>
    ),
  },
];

/**
 * The spec's documents: artwork, drawings and customer instructions kept elsewhere, each a
 * reference and a link. Those marked to remind on the job sheet are listed on it.
 */
export function SpecDocuments({ specNo }: { readonly specNo: string }) {
  const { canCall } = useAccess();
  const canEdit = canCall("updateSpecDocument");
  const canRemove = canCall("removeSpecDocument");
  const [editing, setEditing] = useState<SpecDocument | "new" | null>(null);
  const remove = useChange(removeSpecDocumentMutation, [specDocumentsKey]);
  return (
    <Panel
      title="Documents"
      description="Artwork, drawings and instructions kept with the spec"
      action={
        canCall("addSpecDocument") ? (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setEditing("new")}>
            <PlusIcon />
            Add document
          </Button>
        ) : undefined
      }
    >
      <DialogFor on={editing} onClose={() => setEditing(null)} className="sm:max-w-lg">
        {(doc) => (
          <DocumentForm
            specNo={specNo}
            document={doc === "new" ? null : doc}
            onDone={() => setEditing(null)}
          />
        )}
      </DialogFor>
      <QueryView atom={specDocumentsQuery(specNo)}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={documentColumns(
              canEdit ? setEditing : undefined,
              canRemove ? (d) => void remove({ id: d.id }, `Removed ${d.reference}`) : undefined,
            )}
            rowKey={(d) => d.id}
            onRowClick={canEdit ? setEditing : undefined}
            empty="No documents."
          />
        )}
      </QueryView>
    </Panel>
  );
}

function DocumentForm({
  specNo,
  document,
  onDone,
}: {
  readonly specNo: string;
  readonly document: SpecDocument | null;
  readonly onDone: () => void;
}) {
  const add = useSave(addSpecDocumentMutation, [specDocumentsKey]);
  const update = useSave(updateSpecDocumentMutation, [specDocumentsKey]);
  const { busy, error, refuse } = document === null ? add : update;
  const [reference, setReference] = useState(document?.reference ?? "");
  const [url, setUrl] = useState(document?.url ?? "");
  const [notes, setNotes] = useState(document?.notes ?? "");
  const [onJobSheet, setOnJobSheet] = useState(document?.remindOnJobSheet ?? false);
  const [onAck, setOnAck] = useState(document?.remindOnAcknowledgement ?? false);
  useSavingDialog(busy);

  const submit = async () => {
    if (reference.trim() === "") return refuse("Give the document a reference.");
    const fields = {
      reference: reference.trim(),
      url: url.trim(),
      notes,
      remindOnJobSheet: onJobSheet,
      remindOnAcknowledgement: onAck,
    };
    const saved = await (document === null
      ? add.run({ specNo, ...fields })
      : update.run({ id: document.id, ...fields }));
    if (!saved) return;
    toast.success(document === null ? "Document added" : "Document saved");
    onDone();
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-4">
      <DialogHead title={document === null ? "Add document" : "Edit document"}>
        A link to where the document is kept: a web address or a file-share path.
      </DialogHead>
      <InputField
        id="doc-reference"
        label="Reference"
        value={reference}
        maxLength={60}
        onValue={setReference}
      />
      <InputField
        id="doc-url"
        label="Link"
        value={url}
        placeholder="https://… or \\server\share\…"
        onValue={setUrl}
      />
      <FieldBox id="doc-notes" label="Notes">
        <Textarea id="doc-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </FieldBox>
      <Field orientation="horizontal">
        <Checkbox
          id="doc-job-sheet"
          checked={onJobSheet}
          onCheckedChange={(c) => setOnJobSheet(c === true)}
        />
        <FieldLabel htmlFor="doc-job-sheet">Remind on job sheet</FieldLabel>
      </Field>
      <Field orientation="horizontal">
        <Checkbox id="doc-ack" checked={onAck} onCheckedChange={(c) => setOnAck(c === true)} />
        <FieldLabel htmlFor="doc-ack">Remind on acknowledgement</FieldLabel>
      </Field>
      <Refusal message={error} />
      <DialogButtons
        onCancel={onDone}
        save={document === null ? "Add document" : "Save document"}
        disabled={busy}
      />
    </form>
  );
}
