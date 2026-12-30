import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Link2Icon, Loader2Icon, PaperclipIcon, UnlinkIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { RecordFiles } from "@/components/app/record-files";
import { condensedTable } from "@/components/data-table/condensed";
import { ServerError } from "@/components/estimating/dialog-parts";
import { HistoryButton } from "@/components/history/history-sheet";
import { SpecLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { linkToolingSpecAtom, toolingKey, toolingListAtom } from "@/rpc/tooling";
import { kindName } from "./tooling-dialogs";

/** What the Files panel of a die or plate keeps. */
const filesDescription = (tool: Pick<Tooling, "kind">) =>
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
 * A die's or plate's files and items (Trello card 85): its CAD drawings, PDFs and photos, which
 * staff upload, open and delete here, and the items that name it, with a box to name it on
 * another item or take it off one.
 */
export function ToolingFilesDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[720px]">
        {tool && <FilesBody tool={tool} />}
      </DialogContent>
    </Dialog>
  );
}

function FilesBody({ tool }: { readonly tool: Tooling }) {
  const name = kindName(tool.kind);
  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          {tool.kind === "die" ? "Die" : "Plate"} {tool.number}
        </DialogTitle>
        <DialogDescription>
          {tool.description || `The files kept with this ${name} and the items that use it.`}
        </DialogDescription>
      </DialogHeader>
      <RecordFiles
        kind="tooling"
        recordKey={String(tool.id)}
        description={filesDescription(tool)}
      />
      <ToolingItems tool={tool} />
      <div>
        <HistoryButton
          kind="tooling"
          recordKey={tool.id}
          title={`${tool.kind === "die" ? "Die" : "Plate"} ${tool.number}`}
        />
      </div>
    </div>
  );
}

/** The items naming a tool, with link and unlink for the register's editors. */
function ToolingItems({ tool }: { readonly tool: Tooling }) {
  const canLink = useAccess().canCall("linkToolingSpec");
  const link = useAtomSet(linkToolingSpecAtom, { mode: "promiseExit" });
  const [specNo, setSpecNo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = tool.kind === "die" ? "die reference" : "print reference";

  const run = async (target: string, linked: boolean) => {
    setBusy(target);
    setError(null);
    const exit = await link({
      payload: { id: tool.id, specNo: target, linked },
      reactivityKeys: [toolingKey],
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      toast.success(
        linked ? `${tool.number} named on ${target}` : `${tool.number} taken off ${target}`,
      );
      if (linked) setSpecNo("");
    } else {
      setError(describeExit(exit, { NotFound: () => `There is no item ${target}` }));
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const target = specNo.trim().toUpperCase();
    if (target === "") return setError("Enter the item number");
    void run(target, true);
  };

  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Items">
      <div>
        <h3 className="text-sm font-medium">Items that use it</h3>
        <p className="text-muted-foreground text-xs">
          An item uses this {kindName(tool.kind)} when its {ref} is {tool.number}. The item's page
          shows these files too.
        </p>
      </div>
      {tool.specs.length === 0 ? (
        <p className="text-muted-foreground text-sm">No items name it yet.</p>
      ) : (
        <table className={cn("w-full text-sm", condensedTable)}>
          <thead>
            <tr className="text-muted-foreground text-xs">
              <th className="py-1 text-left font-medium">Item</th>
              <th className="py-1 text-left font-medium">Customer</th>
              <th className="py-1 text-left font-medium">Style</th>
              <th className="py-1 text-left font-medium">Board</th>
              {canLink && <th className="py-1" />}
            </tr>
          </thead>
          <tbody>
            {tool.specs.map((s) => (
              <tr key={s.specNo}>
                <td className="py-1">
                  <SpecLink specNo={s.specNo} />
                </td>
                <td className="py-1">{s.customerName || s.customerCode}</td>
                <td className="py-1">{s.styleNo ?? "—"}</td>
                <td className="py-1">{s.grade ?? "—"}</td>
                {canLink && (
                  <td className="py-1 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      aria-label={`Take ${tool.number} off ${s.specNo}`}
                      onClick={() => void run(s.specNo, false)}
                    >
                      {busy === s.specNo ? (
                        <Loader2Icon className="animate-spin" />
                      ) : (
                        <UnlinkIcon />
                      )}
                      Unlink
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canLink && tool.condition !== "retired" && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <Field className="w-48">
            <FieldLabel htmlFor={`link-item-${tool.id}`}>Link an item</FieldLabel>
            <Input
              id={`link-item-${tool.id}`}
              placeholder="Item number"
              autoComplete="off"
              value={specNo}
              onChange={(e) => setSpecNo(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={busy !== null}>
            {busy !== null && busy === specNo.trim().toUpperCase() ? (
              <Loader2Icon className="animate-spin" />
            ) : (
              <Link2Icon />
            )}
            Link item
          </Button>
          <FieldDescription className="basis-full">
            Sets the item's {ref} to {tool.number} on its current version.
          </FieldDescription>
        </form>
      )}
      <ServerError message={error} />
    </section>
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
