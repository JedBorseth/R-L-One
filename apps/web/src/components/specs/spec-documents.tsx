import { useAtomSet } from "@effect/atom-react";
import type { SpecDocument } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { text } from "@/lib/format";
import {
  addSpecDocumentMutation,
  removeSpecDocumentMutation,
  specDocumentsKey,
  specDocumentsQuery,
  updateSpecDocumentMutation,
} from "@/rpc/specs";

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
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Edit document ${d.reference}`}
            onClick={() => onEdit(d)}
          >
            <PencilIcon />
          </Button>
        )}
        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Remove document ${d.reference}`}
            onClick={() => onRemove(d)}
          >
            <Trash2Icon />
          </Button>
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
  const remove = useAtomSet(removeSpecDocumentMutation, { mode: "promiseExit" });
  const onRemove = async (doc: SpecDocument) => {
    const exit = await remove({ payload: { id: doc.id }, reactivityKeys: [specDocumentsKey] });
    const message = describeExit(exit);
    if (message) toast.error(message);
    else toast.success(`Removed ${doc.reference}`);
  };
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
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          {editing !== null && (
            <DocumentForm
              specNo={specNo}
              document={editing === "new" ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <QueryView atom={specDocumentsQuery(specNo)}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={documentColumns(
              canEdit ? setEditing : undefined,
              canRemove ? (d) => void onRemove(d) : undefined,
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
  const add = useAtomSet(addSpecDocumentMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateSpecDocumentMutation, { mode: "promiseExit" });
  const [reference, setReference] = useState(document?.reference ?? "");
  const [url, setUrl] = useState(document?.url ?? "");
  const [notes, setNotes] = useState(document?.notes ?? "");
  const [onJobSheet, setOnJobSheet] = useState(document?.remindOnJobSheet ?? false);
  const [onAck, setOnAck] = useState(document?.remindOnAcknowledgement ?? false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (reference.trim() === "") {
      setError("Give the document a reference.");
      return;
    }
    setSaving(true);
    const fields = {
      reference: reference.trim(),
      url: url.trim(),
      notes,
      remindOnJobSheet: onJobSheet,
      remindOnAcknowledgement: onAck,
    };
    const exit =
      document === null
        ? await add({ payload: { specNo, ...fields }, reactivityKeys: [specDocumentsKey] })
        : await update({
            payload: { id: document.id, ...fields },
            reactivityKeys: [specDocumentsKey],
          });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(document === null ? "Document added" : "Document saved");
      onDone();
    } else setError(describeExit(exit));
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{document === null ? "Add document" : "Edit document"}</DialogTitle>
        <DialogDescription>
          A link to where the document is kept: a web address or a file-share path.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="doc-reference">Reference</FieldLabel>
        <Input
          id="doc-reference"
          value={reference}
          maxLength={60}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="doc-url">Link</FieldLabel>
        <Input
          id="doc-url"
          value={url}
          placeholder="https://… or \\server\share\…"
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="doc-notes">Notes</FieldLabel>
        <Textarea id="doc-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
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
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {document === null ? "Add document" : "Save document"}
        </Button>
      </DialogFooter>
    </form>
  );
}
