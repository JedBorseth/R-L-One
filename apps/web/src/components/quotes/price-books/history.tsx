import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceBook, PriceBookVersion } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { priceBookHistoryAtom, priceBookKeys, restorePriceBookAtom } from "@/rpc/price-books";
import { SaveDialog } from "./dialogs";

const when = (d: Date) => d.toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });

/** Earlier versions of a book, newest first, each restorable. */
export function HistoryPanel({
  book,
  onRestored,
}: {
  readonly book: PriceBook;
  readonly onRestored: (book: PriceBook) => void;
}) {
  const result = useAtomValue(priceBookHistoryAtom(book.code));
  const restore = useAtomSet(restorePriceBookAtom, { mode: "promiseExit" });
  const [pick, setPick] = useState<PriceBookVersion | null>(null);
  const [saving, setSaving] = useState(false);

  return (
    <>
      {AsyncResult.builder(result)
        .onInitial(() => (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ))
        .onFailure(() => <EmptyMessage title="The history could not be loaded." />)
        .onSuccess((versions) =>
          versions.length === 0 ? (
            <EmptyMessage
              icon={HistoryIcon}
              title="No earlier versions"
              description="Each save keeps the version it replaces here, so it can be restored."
            />
          ) : (
            <ul className="divide-y">
              {versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{v.reason || "Updated"}</p>
                    <p className="text-muted-foreground text-xs">
                      Replaced {when(v.createdAt)} · prices effective {formatDate(v.effectiveDate)}{" "}
                      · {v.body.grades.length} grades, {v.body.adders.length} adders · #{v.id}
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPick(v)}>
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          ),
        )
        .render()}
      <SaveDialog
        open={pick !== null}
        onOpenChange={(o) => {
          if (!o) setPick(null);
        }}
        title={`Restore version #${pick?.id ?? ""}?`}
        description={`${book.name} goes back to the prices effective ${pick ? formatDate(pick.effectiveDate) : ""}. The current version is kept in the history, so this can be undone.`}
        defaultReason="Restore"
        withReason={false}
        confirm="Restore this version"
        saving={saving}
        onSave={async () => {
          if (!pick) return;
          setSaving(true);
          const exit = await restore({
            payload: { code: book.code, versionId: pick.id },
            reactivityKeys: priceBookKeys(book.code),
          });
          setSaving(false);
          if (Exit.isSuccess(exit)) {
            toast.success(`Restored version #${pick.id} of ${book.name}`);
            setPick(null);
            onRestored(exit.value);
          } else toast.error(describeExit(exit) ?? "The version could not be restored. Try again.");
        }}
      />
    </>
  );
}
