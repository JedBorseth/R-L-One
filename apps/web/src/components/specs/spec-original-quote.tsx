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
 * An imported item's original quote (Trello card 115): the docket, letter and CAD it was read
 * from, copied from the old quotes on the shared drive by `pnpm import:quote-files`
 * (docs/quote-import.md). Only staff who see prices and contacts see them
 * (`canViewOriginalQuotes`): the old spreadsheets can show costs and margins.
 */

/** The file to open first: the one the item was read from, else the newest original quote file. */
export const originalQuoteFile = (
  files: ReadonlyArray<Attachment>,
  sourceFile: string,
): Attachment | undefined => {
  const originals = files.filter((f) => f.originalQuote);
  return originals.find((f) => f.sourcePath === sourceFile) ?? originals[0];
};

/**
 * "Open original quote" on an imported item's AI notice: opens a PDF in a new tab and
 * downloads a spreadsheet, to open beside the item. Says so when none is attached yet.
 */
export function OpenOriginalQuote({
  specNo,
  conversion,
}: {
  readonly specNo: string;
  readonly conversion: AiConversion;
}) {
  const { can } = useAccess();
  if (!canViewOriginalQuotes(can)) return null;
  return <OpenOriginalQuoteButton specNo={specNo} sourceFile={conversion.sourceFile} />;
}

function OpenOriginalQuoteButton({
  specNo,
  sourceFile,
}: {
  readonly specNo: string;
  readonly sourceFile: string;
}) {
  const atom = useMemo(() => attachmentsQuery("spec", specNo), [specNo]);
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

/** The Original quote panel on an imported item's Documents tab. */
export function SpecOriginalQuoteFiles({
  specNo,
  conversion,
}: {
  readonly specNo: string;
  readonly conversion: AiConversion | null;
}) {
  if (conversion === null) return null;
  return (
    <RecordFiles
      kind="spec"
      recordKey={specNo}
      originalQuote
      title="Original quote"
      description="The docket, letter and drawings this item was read from, copied from the old quotes. Hidden from the shop floor: they can show costs and margins."
    />
  );
}
