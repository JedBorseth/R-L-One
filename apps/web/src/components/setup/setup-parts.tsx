import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { qty, text } from "@/lib/format";

/** What the Setup screens share: their lists, the dialogs on a row, and their boxes. */

/**
 * A text box with its name above, and `children` under it. `className` goes to the two together,
 * everything else to the box; `onValue` is given what it holds.
 */
export function LabelledInput({
  label,
  id,
  tight,
  className,
  inputClass,
  onValue,
  children,
  ...input
}: {
  readonly label: ReactNode;
  readonly id: string;
  readonly tight?: boolean;
  readonly inputClass?: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange">) {
  return (
    <Labelled label={label} id={id} tight={tight ?? false} className={className}>
      <Input id={id} className={inputClass} onChange={(e) => onValue(e.target.value)} {...input} />
      {children}
    </Labelled>
  );
}

/** A column of `value`, which it is sorted by as well, as `show` puts it: text when left out. */
export const column = <T, V extends ReturnType<NonNullable<Column<T>["sort"]>>>(
  header: string,
  value: (row: T) => V,
  show: (value: V) => ReactNode = (shown) => text(shown as string | null | undefined),
  more: Partial<Column<T>> = {},
): Column<T> => ({ header, cell: (row) => show(value(row)), sort: value, ...more });

/** A column of numbers, a dash for none. */
export const figures = <T,>(
  header: string,
  value: (row: T) => number | null,
  show: (value: number) => ReactNode = qty,
  more: Partial<Column<T>> = {},
) => column(header, value, (n) => (n === null ? "—" : show(n)), { numeric: true, ...more });

export const mono = (code: string) => <span className="font-mono">{code}</span>;
export const oneLine = (words: string | null) => <OneLine>{words}</OneLine>;

export const statusColumn: Column<{ readonly active: boolean }> = {
  header: "Status",
  cell: (row) => <StatusBadge status={row.active ? "live" : "inactive"} />,
  sort: (row) => (row.active ? 0 : 1),
};

export const supplierColumn: Column<{
  readonly supplierCode: string;
  readonly supplierName: string;
}> = {
  header: "Supplier",
  cell: (row) => (
    <OneLine text={row.supplierName}>
      <SupplierLink code={row.supplierCode}>{row.supplierName}</SupplierLink>
    </OneLine>
  ),
  sort: (row) => row.supplierName,
};

/** The last column, for who may change the rows. */
export const lastColumn = <T,>(
  may: boolean,
  cell: (row: T) => ReactNode,
  more: Partial<Column<T>> = {},
): ReadonlyArray<Column<T>> => (may ? [{ header: "", cell, ...more }] : []);

export const buttonsColumn = <T,>(may: boolean, cell: (row: T) => ReactNode) =>
  lastColumn<T>(may, (row) => <div className="flex justify-end gap-2">{cell(row)}</div>);

/** The button of a row that opens it to change, named for the row (`of`). */
export const EditButton = ({
  of,
  onClick,
}: {
  readonly of: string;
  readonly onClick: () => void;
}) => (
  <Button variant="outline" size="sm" aria-label={`Edit ${of}`} onClick={onClick}>
    Edit
  </Button>
);

export const AddButton = ({
  children,
  ...button
}: Pick<ComponentProps<typeof Button>, "variant" | "onClick" | "children">) => (
  <Button size="sm" className="h-8" {...button}>
    <PlusIcon />
    {children}
  </Button>
);

/** Which row a page's dialog is open on: `row` is null for a new one. */
export function useRowDialog<T>() {
  const [on, setOn] = useState<{ readonly row: T | null } | null>(null);
  const close = () => setOn(null);
  return {
    on,
    close,
    add: () => setOn({ row: null }),
    edit: (row: T) => setOn({ row }),
    /** For a dialog that is told when it is open. */
    open: on !== null,
    row: on?.row ?? null,
    onOpenChange: (open: boolean) => !open && close(),
  };
}

/** A list straight from its query; a row opens when there is an `onEdit`. */
export function ListOf<T, E>({
  atom,
  onEdit,
  ...table
}: {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, E>>;
  readonly onEdit: ((row: T) => void) | false;
} & Pick<ComponentProps<typeof DataTable<T>>, "columns" | "rowKey" | "empty">) {
  return (
    <QueryView atom={atom}>
      {(rows) => <DataTable rows={rows} onRowClick={onEdit || undefined} {...table} />}
    </QueryView>
  );
}

/** What a `ConfirmButton` or `ConfirmDialog` runs, which says so (`done`) once it is done. */
export function useConfirmed<Payload, A, E>(
  atom: Atom.AtomResultFn<
    { readonly payload: Payload; readonly reactivityKeys?: ReadonlyArray<unknown> | undefined },
    A,
    E
  >,
  keys: ReadonlyArray<unknown>,
) {
  const run = useAtomSet(atom, { mode: "promiseExit" });
  return async (payload: Payload, done: string, then?: () => void) => {
    const exit = await run({ payload, reactivityKeys: keys });
    if (Exit.isSuccess(exit)) {
      toast.success(done);
      then?.();
    }
    return exit;
  };
}

/** A small dialog's form: its heading, boxes, why the save was refused, and the button that saves. */
export function SmallForm({
  title,
  about,
  save,
  label,
  onSubmit,
  children,
}: {
  readonly title: string;
  readonly about: ReactNode;
  readonly save: { readonly busy: boolean; readonly error: string | null };
  readonly label: string;
  readonly onSubmit: () => unknown;
  readonly children: ReactNode;
}) {
  return (
    <form noValidate className="grid gap-4" onSubmit={submits(onSubmit)}>
      <DialogHead title={title}>{about}</DialogHead>
      {children}
      <Refusal message={save.error} />
      <DialogFooter>
        <Button type="submit" disabled={save.busy}>
          {save.busy && <Loader2Icon className="animate-spin" />}
          {label}
        </Button>
      </DialogFooter>
    </form>
  );
}
