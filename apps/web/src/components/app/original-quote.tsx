import { useAtomValue } from "@effect/atom-react";
import {
  type AiConversion,
  type Attachment,
  attachmentPreview,
  attachmentUrl,
  canViewOriginalQuotes,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FileSpreadsheetIcon } from "lucide-react";
import { useMemo } from "react";
import { RecordFiles } from "@/components/app/record-files";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { attachmentsQuery } from "@/rpc/attachments";

/**
 * The original of a quote read from the old quotes, and of the item it became (Trello card
 * 115): the docket, letter and CAD it was read from, copied from the old quotes on the shared drive by `pnpm import:quote-files`
 * (docs/quote-import.md). Only staff who see prices and contacts see them
 * (`canViewOriginalQuotes`): the old spreadsheets can show costs and margins.
 */

/** A quote (its key) or an item (its number), as its files are kept under. */
interface KeptOn {
  readonly kind: "quote" | "spec";
  readonly recordKey: string;
}

/** The file to open first: the one the record was read from, else the newest original quote file. */
export const originalQuoteFile = (
  files: ReadonlyArray<Attachment>,
  sourceFile: string,
): Attachment | undefined => {
  const originals = files.filter((f) => f.originalQuote);
  return originals.find((f) => f.sourcePath === sourceFile) ?? originals[0];
};

/**
 * "Open original quote" on the AI notice: opens a PDF in a new tab and downloads a
 * spreadsheet, to open beside the record. Says so when none is attached yet.
 */
export function OpenOriginalQuote({
  kind,
  recordKey,
  conversion,
}: KeptOn & { readonly conversion: AiConversion }) {
  const { can } = useAccess();
  if (!canViewOriginalQuotes(can)) return null;
  return (
    <OpenOriginalQuoteButton kind={kind} recordKey={recordKey} sourceFile={conversion.sourceFile} />
  );
}

function OpenOriginalQuoteButton({
  kind,
  recordKey,
  sourceFile,
}: KeptOn & { readonly sourceFile: string }) {
  const atom = useMemo(() => attachmentsQuery(kind, recordKey), [kind, recordKey]);
  const result = useAtomValue(atom);
  if (!AsyncResult.isSuccess(result)) return null;
  const file = originalQuoteFile(result.value, sourceFile);
  if (!file) {
    return (
      <p className="text-xs opacity-90">
        Its original quote isn't attached yet: add it under Original quote on the Documents tab.
      </p>
    );
  }
  const opens = attachmentPreview(file.contentType) !== null;
  return (
    <Button asChild size="sm" variant="outline" className="shrink-0 self-start">
      <a
        href={attachmentUrl(file.id, { download: !opens })}
        {...(opens ? { target: "_blank", rel: "noreferrer" } : { download: file.fileName })}
        title={file.fileName}
      >
        <FileSpreadsheetIcon />
        Open original quote
      </a>
    </Button>
  );
}

/** The Original quote panel on the Documents tab. */
export function OriginalQuoteFiles({
  kind,
  recordKey,
  conversion,
}: KeptOn & { readonly conversion: AiConversion | null }) {
  if (conversion === null) {
    return kind === "spec" ? <QuoteDocuments recordKey={recordKey} /> : null;
  }
  return (
    <RecordFiles
      kind={kind}
      recordKey={recordKey}
      originalQuote
      title="Original quote"
      description={`The docket, letter and drawings this ${kind === "spec" ? "item" : "quote"} was read from, copied from the old quotes. Hidden from the shop floor: they can show costs and margins.`}
    />
  );
}

/**
 * The documents that came with the quote an item was converted from (the customer's PO, a
 * letter): shown once there are any, to staff who see prices and contacts.
 */
function QuoteDocuments({ recordKey }: { readonly recordKey: string }) {
  const { can } = useAccess();
  return canViewOriginalQuotes(can) ? <QuoteDocumentsPanel recordKey={recordKey} /> : null;
}

function QuoteDocumentsPanel({ recordKey }: { readonly recordKey: string }) {
  const result = useAtomValue(attachmentsQuery("spec", recordKey));
  if (!AsyncResult.isSuccess(result) || !result.value.some((f) => f.originalQuote)) return null;
  return (
    <RecordFiles
      kind="spec"
      recordKey={recordKey}
      originalQuote
      title="Quote documents"
      description="What was on the quote besides drawings and artwork: the customer's PO, letters. Hidden from the shop floor, as they can show prices."
    />
  );
}
