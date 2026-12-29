import { useAtomSet } from "@effect/atom-react";
import type { SpecDetail, SpecVersionSummary } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import { ArrowLeftRightIcon } from "lucide-react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { PartLink } from "@/components/links";
import { useAccess } from "@/lib/access";
import { qty } from "@/lib/format";
import { moveSpecVersionStockMutation, specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";

/**
 * The version an item's version replaces (the one before it), when it holds free stock:
 * what approving the new version offers to move across.
 */
export const stockToCarry = (spec: SpecDetail): SpecVersionSummary | null => {
  const before = spec.versions
    .filter((v) => v.versionNo < spec.versionNo)
    .sort((a, b) => b.versionNo - a.versionNo)[0];
  return before && before.freeStock > 0 ? before : null;
};

/**
 * Finished stock of the item: what is on hand of the version shown, and of its other
 * versions (the old system's stock and previous versions' stock on Maintain Specifications).
 * An approved version can take the free stock of another: stock made to an old version that
 * is good as the new one.
 */
export function SpecStock({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const move = useAtomSet(moveSpecVersionStockMutation, { mode: "promiseExit" });
  const shown = spec.versions.find((v) => v.versionNo === spec.versionNo);
  const others = spec.versions
    .filter((v) => v.versionNo !== spec.versionNo && v.stock > 0)
    .sort((a, b) => b.versionNo - a.versionNo);
  const stock = shown?.stock ?? 0;
  const free = shown?.freeStock ?? 0;
  const held = Math.round((stock - free) * 100) / 100;
  const thisNo = itemNumber(spec.specNo, spec.versionNo);
  const takesStock = spec.status === "approved" || spec.status === "live";
  const canMove = canCall("moveSpecVersionStock") && !spec.archived;
  const waiting = canMove && !takesStock && others.some((v) => v.freeStock > 0);

  return (
    <Panel title="Stock" description="Finished goods on hand">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm">
          <span className="text-xl font-semibold tabular" data-testid="item-stock">
            {qty(stock)}
          </span>{" "}
          <span className="text-muted-foreground">of {thisNo}</span>
        </p>
        {shown?.partId != null && canCall("getPart") && (
          <span className="text-xs">
            <PartLink partId={shown.partId}>Pallets and history</PartLink>
          </span>
        )}
      </div>
      {held > 0 && (
        <p className="text-muted-foreground mt-0.5 text-xs tabular">
          {qty(free)} free · {qty(held)} held for jobs
        </p>
      )}
      {others.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t pt-3">
          {others.map((v) => {
            const no = itemNumber(spec.specNo, v.versionNo);
            return (
              <li key={v.versionNo} className="flex items-center gap-3 text-sm">
                <Code>{no}</Code>
                <span className="min-w-0 flex-1 tabular">
                  {qty(v.stock)}
                  {v.freeStock < v.stock && (
                    <span className="text-muted-foreground text-xs">
                      {" "}
                      · {qty(v.freeStock)} free
                    </span>
                  )}
                </span>
                {canMove && takesStock && v.freeStock > 0 && (
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    destructive={false}
                    aria-label={`Move the stock of ${no} to ${thisNo}`}
                    title={`Move ${qty(v.freeStock)} from ${no} to ${thisNo}?`}
                    description={`The free stock of ${no} becomes stock of ${thisNo}, where it is. Stock held for a job stays on ${no}.`}
                    confirmLabel="Move stock"
                    onConfirm={async () => {
                      const exit = await move({
                        payload: {
                          specNo: spec.specNo,
                          fromVersionNo: v.versionNo,
                          toVersionNo: spec.versionNo,
                        },
                        reactivityKeys: [specsKey, stockKey],
                      });
                      if (Exit.isSuccess(exit)) {
                        toast.success(`${qty(v.freeStock)} moved from ${no} to ${thisNo}`);
                      }
                      return exit;
                    }}
                  >
                    <ArrowLeftRightIcon />
                    Move here
                  </ConfirmButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {waiting && (
        <p className="text-muted-foreground mt-2 text-xs">
          Stock can move to {thisNo} once it is approved.
        </p>
      )}
    </Panel>
  );
}
