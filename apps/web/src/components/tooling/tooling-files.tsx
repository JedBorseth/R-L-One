import { useAtomValue } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PaperclipIcon } from "lucide-react";
import { RecordFiles } from "@/components/app/record-files";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { toolingListAtom } from "@/rpc/tooling";
import { kindName, toolTitle } from "./kind-name";

export const filesDescription = (tool: Pick<Tooling, "kind">) =>
  tool.kind === "die"
    ? "CAD drawings (DXF, DWG, ArtiosCAD, CFF2), PDFs and photos of this die"
    : "Artwork, proofs (PDF) and photos of this plate set";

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

/** On an item's page: the files of the die and plate its current version names (Trello card 85). */
export function SpecToolingFiles({ specNo }: { readonly specNo: string }) {
  const seesTooling = useAccess().canCall("listTooling");
  const tools = useAtomValue(queryIf(seesTooling, () => toolingListAtom({ specNo })));
  return AsyncResult.getOrElse(tools, () => null)?.map((tool) => (
    <RecordFiles
      key={tool.id}
      kind="tooling"
      recordKey={String(tool.id)}
      title={`${toolTitle(tool)} files`}
      description={`${filesDescription(tool)}, kept with the ${kindName(tool.kind)} on the ${tool.kind === "die" ? "Dies" : "Printing plates"} screen`}
    />
  ));
}
