import { useAtomValue } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PaperclipIcon } from "lucide-react";
import { RecordFiles } from "@/components/app/record-files";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { toolingListAtom } from "@/rpc/tooling";
import { kindName } from "./kind-name";

/** What the Files panel of a die or plate keeps. */
export const filesDescription = (tool: Pick<Tooling, "kind">) =>
  tool.kind === "die"
    ? "CAD drawings (DXF, DWG, ArtiosCAD, CFF2), PDFs and photos of this die"
    : "Artwork, proofs (PDF) and photos of this plate set";

/** The Files button in a die's or plate's row: how many files it has, and opens them. */
export function ToolingFilesButton({
  tool,
  onOpen,
}: {
  readonly tool: Tooling;
  readonly onOpen: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Files for ${tool.number}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className={tool.fileCount === 0 ? "text-muted-foreground" : undefined}
    >
      <PaperclipIcon />
      {tool.fileCount}
    </Button>
  );
}

/**
 * On an item's page: the files of the die and plate its current version names, each with its
 * own Files panel, so the CAD and artwork are a click away from the item (Trello card 85).
 * Nothing shows when it names neither, or for staff who can't see the tooling register.
 */
export function SpecToolingFiles({ specNo }: { readonly specNo: string }) {
  const seesTooling = useAccess().canCall("listTooling");
  if (!seesTooling) return null;
  return <SpecToolingFilesList specNo={specNo} />;
}

function SpecToolingFilesList({ specNo }: { readonly specNo: string }) {
  const tools = AsyncResult.getOrElse(
    useAtomValue(toolingListAtom({ specNo })),
    () => [] as ReadonlyArray<Tooling>,
  );
  if (tools.length === 0) return null;
  return (
    <>
      {tools.map((tool) => (
        <RecordFiles
          key={tool.id}
          kind="tooling"
          recordKey={String(tool.id)}
          title={`${tool.kind === "die" ? "Die" : "Plate"} ${tool.number} files`}
          description={`${filesDescription(tool)}, kept with the ${kindName(tool.kind)} on the ${tool.kind === "die" ? "Dies" : "Printing plates"} screen`}
        />
      ))}
    </>
  );
}
