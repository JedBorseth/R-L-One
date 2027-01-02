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

export const openButton = (Icon: LucideIcon, text: string) => (
  <Button variant="outline" size="sm" className="h-8">
    <Icon />
    {text}
  </Button>
);

/**
 * What is in it is made new each time it opens; the head stays as it fades out. It opens itself
 * unless it is given `open`.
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
  /** Left out when what is in it names itself. */
  readonly title?: ReactNode;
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
        {title !== undefined && <DialogHead title={title}>{hint}</DialogHead>}
        {open && children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  );
}

export type MenuRow = readonly [LucideIcon, string, () => unknown, "destructive"?];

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

/** The answer is a message: `done`, or why not. */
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

/** Several dialogs of which one is open at a time. */
export function useDialogs<Name extends string>() {
  const [shown, show] = useState<Name | null>(null);
  const opens = (name: Name) => ({
    open: shown === name,
    onOpenChange: (open: boolean) => show(open ? name : null),
  });
  return { show, opens };
}

interface Deletion {
  readonly name: string;
  readonly hint: string;
  readonly done: string;
  readonly id: number;
  /** Nothing around its parts, and Delete keeps the focus while it saves. */
  readonly bare?: boolean;
  readonly save: Parameters<typeof useSave<{ readonly id: number }, unknown, unknown>>;
}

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
  readonly children: (close: () => void) => ReactNode;
} & Omit<ComponentProps<typeof RowMenu>, "rows">) {
  const { show, opens } = useDialogs<"edit" | "delete">();
  return (
    <>
      <RowMenu
        {...menu}
        rows={[
          [PencilIcon, "Edit", () => show("edit")],
          more,
          [Trash2Icon, "Delete", () => show("delete"), "destructive"],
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

function DeleteFields({
  id,
  save,
  done,
  bare,
  onDone,
}: Deletion & { readonly onDone: () => void }) {
  const { run, busy, error } = useSave(...save);
  const remove = async () => {
    if (!(await run({ id }))) return;
    toast.success(`${done} deleted`);
    onDone();
  };
  const parts = (
    <>
      <Refusal message={error} plain />
      <DialogButtons
        onCancel={onDone}
        save="Delete"
        destructive
        disabled={busy && !bare}
        onSave={remove}
      />
    </>
  );
  return bare ? parts : <div className="grid gap-5">{parts}</div>;
}
