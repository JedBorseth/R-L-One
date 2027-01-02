import { useAtomSet } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { Link2Icon, Loader2Icon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordFiles } from "@/components/app/record-files";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { HistoryButton } from "@/components/history/history-sheet";
import { SpecLink } from "@/components/links";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { linkToolingSpecAtom, toolingKey } from "@/rpc/tooling";
import { kindName, toolTitle } from "./kind-name";
import { filesDescription } from "./tooling-files";
import type { ToolDialogProps } from "./tooling-repair-dialogs";

/**
 * A die's or plate's files and items (Trello card 85): its CAD drawings, PDFs and photos, which
 * staff upload, open and delete here, and the items that name it, with a box to name it on
 * another item or take it off one.
 */
export function ToolingFilesDialog({ tool: chosen, onClose }: ToolDialogProps<Tooling>) {
  return (
    <DialogFor
      on={chosen}
      onClose={onClose}
      className="max-h-[90vh] overflow-y-auto sm:max-w-[720px]"
    >
      {(tool) => (
        <div className="grid gap-5">
          <DialogHead title={toolTitle(tool)}>
            {tool.description ||
              `The files kept with this ${kindName(tool.kind)} and the items that use it.`}
          </DialogHead>
          <RecordFiles
            kind="tooling"
            recordKey={String(tool.id)}
            description={filesDescription(tool)}
          />
          <ToolingItems tool={tool} />
          <div>
            <HistoryButton kind="tooling" recordKey={tool.id} title={toolTitle(tool)} />
          </div>
        </div>
      )}
    </DialogFor>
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

  const target = specNo.trim().toUpperCase();
  const submit = () => (target === "" ? setError("Enter the item number") : run(target, true));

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
              {["Item", "Customer", "Style", "Board"].map((heading) => (
                <th key={heading} className="py-1 text-left font-medium">
                  {heading}
                </th>
              ))}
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
        <form onSubmit={submits(submit)} className="flex flex-wrap items-end gap-2">
          <InputField
            id={`link-item-${tool.id}`}
            label="Link an item"
            fieldClass="w-48"
            placeholder="Item number"
            autoComplete="off"
            value={specNo}
            onValue={setSpecNo}
          />
          <Button type="submit" variant="outline" disabled={busy !== null}>
            {busy !== null && busy === target ? (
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
      <Refusal message={error} />
    </section>
  );
}
