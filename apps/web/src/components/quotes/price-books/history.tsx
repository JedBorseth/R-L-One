import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceBook, PriceBookVersion } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyMessage } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { priceBookHistoryAtom, priceBookKeys, restorePriceBookAtom } from "@/rpc/price-books";

const SaveDialog = openedLater(() => import("./dialogs").then((m) => m.SaveDialog));

/** Earlier versions of a book, newest first, each restorable by staff who may change the book. */
export function HistoryPanel({
  book,
  onRestored,
  readOnly,
}: {
  readonly book: PriceBook;
  readonly onRestored: (book: PriceBook) => void;
  readonly readOnly: boolean;
}) {
  const result = useAtomValue(priceBookHistoryAtom(book.code));
  const restore = useAtomSet(restorePriceBookAtom, { mode: "promiseExit" });
  const [pick, setPick] = useState<PriceBookVersion | null>(null);
  const [saving, setSaving] = useState(false);
  const columns: ReadonlyArray<Column<PriceBookVersion>> = [
    {
      header: "Version",
      cell: (v) => `#${v.id}`,
      sort: (v) => v.id,
      priority: 3,
    },
    {
      header: "Replaced",
      cell: (v) => dateTime(v.createdAt),
      sort: (v) => v.createdAt,
    },
    {
      header: "Reason",
      cell: (v) => <OneLine fill>{v.reason || "Updated"}</OneLine>,
      sort: (v) => v.reason,
      className: fillColumn,
    },
    {
      header: "Prices effective",
      cell: (v) => formatDate(v.effectiveDate),
      sort: (v) => v.effectiveDate,
    },
    {
      header: "Grades",
      cell: (v) => v.body.grades.length,
      sort: (v) => v.body.grades.length,
      numeric: true,
      priority: 2,
    },
    {
      header: "Adders",
      cell: (v) => v.body.adders.length,
      sort: (v) => v.body.adders.length,
      numeric: true,
      priority: 2,
    },
    ...(readOnly
      ? []
      : [
          {
            header: "",
            cell: (v: PriceBookVersion) => (
              <Button variant="outline" size="sm" onClick={() => setPick(v)}>
                Restore
              </Button>
            ),
            className: "text-right",
          },
        ]),
  ];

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
            <DataTable rows={versions} columns={columns} rowKey={(v) => v.id} />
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
