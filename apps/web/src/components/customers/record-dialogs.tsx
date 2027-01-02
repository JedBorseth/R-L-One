import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import type { LucideIcon } from "lucide-react";
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { describeExit } from "@/lib/errors";
import { useSave } from "@/lib/use-save";

/** The small button that opens a dialog from a page's or panel's head. */
export const openButton = (Icon: LucideIcon, text: string) => (
  <Button variant="outline" size="sm" className="h-8">
    <Icon />
    {text}
  </Button>
);

/**
 * A dialog and the button that opens it, which takes the focus back when it closes. What is in it
 * is made new each time it opens; the head stays as it fades out. It opens itself unless it is
 * given `open`.
 */
export function FormDialog({
  trigger,
  title,
  hint,
  open: given,
  onOpenChange,
  children,
  ...content
}: {
  readonly trigger?: ReactNode;
  readonly title: ReactNode;
  readonly hint?: ReactNode;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly children: (close: () => void) => ReactNode;
} & Omit<ComponentProps<typeof DialogContent>, "title" | "children">) {
  const [own, setOwn] = useState(false);
  const open = given ?? own;
  const setOpen = onOpenChange ?? setOwn;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent {...content}>
        <DialogHead title={title}>{hint}</DialogHead>
        {open && children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  );
}

/** One row of a menu: its picture, its words, what it does and, for a deletion, that it is one. */
export type MenuRow = readonly [LucideIcon, string, () => unknown, "destructive"?];

/** The "…" on a row or card, and what can be done to it. */
export function RowMenu({
  label,
  title,
  modal = false,
  className,
  rows,
}: {
  readonly label: string;
  readonly title?: string;
  readonly modal?: boolean;
  readonly className?: string;
  readonly rows: ReadonlyArray<MenuRow | false>;
}) {
  return (
    <DropdownMenu modal={modal}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7" aria-label={label} title={title}>
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={className}>
        {rows.map((row) => {
          if (!row) return null;
          const [Icon, text, run, variant = "default"] = row;
          return (
            <DropdownMenuItem key={text} variant={variant} onSelect={() => void run()}>
              <Icon />
              {text}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A change made straight from a menu or button, whose answer is a message: `done`, or why not. */
export function useChange<Payload, A, E>(
  atom: Parameters<typeof useSave<Payload, A, E>>[0],
  keys: ReadonlyArray<unknown>,
  say: (exit: Exit.Exit<unknown, unknown>) => string | null = describeExit,
) {
  const set = useAtomSet(atom, { mode: "promiseExit" }) as (call: {
    readonly payload: Payload;
    readonly reactivityKeys: ReadonlyArray<unknown>;
  }) => Promise<Exit.Exit<A, E>>;
  return async (payload: Payload, done?: string) => {
    const exit = await set({ payload, reactivityKeys: keys });
    if (Exit.isFailure(exit)) toast.error(say(exit));
    else if (done) toast.success(done);
  };
}

interface Deletion {
  /** What the question names. */
  readonly name: string;
  readonly hint: string;
  /** What the message says went. */
  readonly done: string;
  readonly id: number;
  readonly save: Parameters<typeof useSave<{ readonly id: number }, unknown, unknown>>;
}

/** Edit and Delete on a row, with `more` between them, and the dialog each opens. */
export function EditOrDelete({
  edit,
  more = false,
  remove,
  children,
  ...menu
}: {
  readonly edit: { readonly title: string; readonly hint: string; readonly className: string };
  readonly more?: MenuRow | false;
  readonly remove: Deletion;
  /** The form "Edit" opens. */
  readonly children: (close: () => void) => ReactNode;
} & Omit<ComponentProps<typeof RowMenu>, "rows">) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const opens = (which: "edit" | "delete") => ({
    open: dialog === which,
    onOpenChange: (open: boolean) => setDialog(open ? which : null),
  });
  return (
    <>
      <RowMenu
        {...menu}
        rows={[
          [PencilIcon, "Edit", () => setDialog("edit")],
          more,
          [Trash2Icon, "Delete", () => setDialog("delete"), "destructive"],
        ]}
      />
      <FormDialog {...edit} {...opens("edit")}>
        {children}
      </FormDialog>
      <FormDialog
        {...opens("delete")}
        className="sm:max-w-sm"
        title={<>Delete {remove.name}?</>}
        hint={remove.hint}
      >
        {(close) => <DeleteFields {...remove} onDone={close} />}
      </FormDialog>
    </>
  );
}

function DeleteFields({ id, save, done, onDone }: Deletion & { readonly onDone: () => void }) {
  const { run, busy, error } = useSave(...save);
  const remove = async () => {
    if (!(await run({ id }))) return;
    toast.success(`${done} deleted`);
    onDone();
  };
  return (
    <div className="grid gap-5">
      <Refusal message={error} plain />
      <DialogButtons onCancel={onDone} save="Delete" destructive disabled={busy} onSave={remove} />
    </div>
  );
}
