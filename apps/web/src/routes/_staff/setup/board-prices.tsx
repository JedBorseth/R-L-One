import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceBook } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LayersIcon, PlusIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { NeedsRole } from "@/components/app/needs-role";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import {
  BookEditor,
  type EditorTab,
  saveFailure,
} from "@/components/quotes/price-books/book-editor";
import { BookList } from "@/components/quotes/price-books/book-list";

import { toUpsert } from "@/components/quotes/price-books/draft";
import { PriceCheck } from "@/components/quotes/price-books/price-check";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { searchParams, string } from "@/lib/search-params";
import { priceBookKeys, priceBooksAtom, upsertPriceBookAtom } from "@/rpc/price-books";
import { quotingSetupAtom } from "@/rpc/quoting-setup";

const NewBookDialog = openedLater(() =>
  import("@/components/quotes/price-books/dialogs").then((m) => m.NewBookDialog),
);

const EDITOR_ID = "price-book-editor";

const boardPricesSearch = searchParams({ book: string, grade: string });

export const Route = createFileRoute("/_staff/setup/board-prices")({
  validateSearch: boardPricesSearch,
  component: BoardPricesPage,
});

/** Staff with `costs.view` see the books; changing them needs `upsertPriceBook` (setup.edit). */
function BoardPricesPage() {
  const [creating, setCreating] = useState(false);
  const canEdit = useAccess().canCall("upsertPriceBook");
  return (
    <Page>
      <PageHeader
        eyebrow="Setup"
        title="Board prices"
        description="Each supplier's list is kept as its base grid plus adders. Quotes build every grade, liner and upgrade combination from these."
        actions={
          <>
            <AreaHistoryButton area="boardPrices" title="Board prices" label="All changes" />
            {canEdit ? (
              <Button onClick={() => setCreating(true)}>
                <PlusIcon />
                New book
              </Button>
            ) : (
              <NeedsRole what="Changing board prices" permission="rates.edit" />
            )}
          </>
        }
      />
      <ClientOnly fallback={<Loading />}>
        <BoardPrices creating={creating} onCreating={setCreating} />
      </ClientOnly>
    </Page>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-48 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

function BoardPrices({
  creating,
  onCreating,
}: {
  readonly creating: boolean;
  readonly onCreating: (open: boolean) => void;
}) {
  const result = useAtomValue(priceBooksAtom);
  const setup = useAtomValue(quotingSetupAtom);
  const fx = AsyncResult.isSuccess(setup) ? setup.value.settings.fxUSDCAD : 1.38;
  const [today] = useState(todayIso);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [tab, setTab] = useState<EditorTab>("grid");
  const upsert = useAtomSet(upsertPriceBookAtom, { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  // The editor sits under a long list of books: bring it into view when one is picked.
  const select = (code: string) =>
    navigate({ search: { book: code }, replace: true }).then(() =>
      document.getElementById(EDITOR_ID)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );

  return AsyncResult.builder(result)
    .onInitial(() => <Loading />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          title="The price books could not be loaded."
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((books) => (
      <Books
        books={books}
        selected={search.book ?? null}
        grade={search.grade}
        onSelect={select}
        today={today}
        fx={fx}
        tab={tab}
        onTab={setTab}
        newBook={
          <NewBookDialog
            open={creating}
            onOpenChange={onCreating}
            books={books}
            today={today}
            saving={saving}
            onCreate={async (draft) => {
              setSaving(true);
              const exit = await upsert({
                payload: toUpsert(draft, "Created"),
                reactivityKeys: priceBookKeys(draft.code),
              });
              setSaving(false);
              if (Exit.isSuccess(exit)) {
                toast.success(`Created ${exit.value.name}`);
                onCreating(false);
                select(exit.value.code);
              } else toast.error(saveFailure(exit.cause));
            }}
          />
        }
      />
    ))
    .render();
}

function Books({
  books,
  selected,
  grade,
  onSelect,
  today,
  fx,
  tab,
  onTab,
  newBook,
}: {
  readonly books: ReadonlyArray<PriceBook>;
  readonly selected: string | null;
  /** The grade a quote's price line linked to: its row is marked and scrolled to. */
  readonly grade: string | undefined;
  readonly onSelect: (code: string) => void;
  readonly today: string;
  readonly fx: number;
  readonly tab: EditorTab;
  readonly onTab: (tab: EditorTab) => void;
  readonly newBook: React.ReactNode;
}) {
  const active = useMemo(() => books.filter((b) => b.active), [books]);
  const canEdit = useAccess().canCall("upsertPriceBook");
  const book = books.find((b) => b.code === selected) ?? books[0];
  // Reached by a link that names a book: the editor is under the list of books.
  const [linked] = useState(selected !== null && grade === undefined);
  useEffect(() => {
    if (linked) document.getElementById(EDITOR_ID)?.scrollIntoView({ block: "start" });
  }, [linked]);
  return (
    <>
      {newBook}
      {books.length === 0 ? (
        <Panel>
          <EmptyMessage
            icon={LayersIcon}
            title="No price books yet"
            description="Create one for each supplier's price list."
          />
        </Panel>
      ) : (
        <>
          <PriceCheck books={active} today={today} />
          <Panel title="Price books">
            <BookList
              books={books}
              selected={book?.code ?? null}
              onSelect={onSelect}
              today={today}
            />
          </Panel>
          {book && (
            <div id={EDITOR_ID} className="scroll-mt-4">
              <BookEditor
                key={book.code}
                book={book}
                books={books}
                today={today}
                fx={fx}
                tab={tab}
                onTab={onTab}
                readOnly={!canEdit}
                {...(book.code === selected && grade ? { markedGrade: grade } : {})}
              />
            </div>
          )}
        </>
      )}
    </>
  );
}
