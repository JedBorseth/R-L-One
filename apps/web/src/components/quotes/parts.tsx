import type { Quote } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useId } from "react";
import { Choice } from "@/components/choice";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** What the quote page's dialogs and bars share. */

const tones = {
  info: "bg-info-soft text-info-ink",
  warning: "bg-warning-soft text-warning-ink",
  critical: "bg-critical-soft text-critical-ink",
  success: "bg-success-soft text-success-ink",
  quiet: "bg-muted text-muted-foreground",
};

/** Something to know before going on, in a coloured box; `note` names it for a screen reader. */
export function Callout({
  tone = "warning",
  as: Tag = "p",
  note,
  className,
  ...box
}: {
  readonly tone?: keyof typeof tones;
  readonly as?: "p" | "div";
  readonly note?: string;
} & ComponentProps<"div">) {
  return (
    <Tag
      {...(note === undefined ? {} : { role: "note", "aria-label": note })}
      className={cn(tones[tone], "rounded-md px-3 py-2 text-sm", className)}
      {...(box as ComponentProps<"p">)}
    />
  );
}

/** The small line under a box: grey, or red when it says what is `wrong`. */
export const Hint = ({
  wrong = false,
  className,
  ...line
}: { readonly wrong?: boolean } & ComponentProps<"p">) => (
  <p
    className={cn(wrong ? "text-destructive" : "text-muted-foreground", "text-xs", className)}
    {...line}
  />
);

/** A field's name with what is worth saying beside it, in grey: "Note (optional)". */
export const Aside = ({
  label,
  children = "(optional)",
}: {
  readonly label: ReactNode;
  readonly children?: ReactNode;
}) => (
  <>
    {label} <span className="text-muted-foreground font-normal">{children}</span>
  </>
);

/** A link among words, in their colour. */
export const inkLink = "font-medium underline underline-offset-4";

type Words = Pick<ComponentProps<"a">, "className" | "children"> & {
  readonly onClick?: (() => void) | undefined;
};

export const ToQuote = ({ quoteNo, ...words }: Words & { readonly quoteNo: number }) => (
  <Link
    to="/quotes/$quoteNo"
    params={{ quoteNo: String(quoteNo) }}
    className={inkLink}
    {...words}
  />
);

export const ToItem = ({
  specNo,
  versionNo,
  ...words
}: Words & { readonly specNo: string; readonly versionNo?: number }) => (
  <Link
    to="/specs/$specNo"
    params={{ specNo }}
    search={versionNo === undefined ? {} : { v: versionNo }}
    className={inkLink}
    {...words}
  />
);

/** What a dialog about one quote is opened with; `onDone` is given the quote as it was saved. */
export interface QuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (quote: Quote) => void;
}

/** What the form in such a dialog is given. */
export interface QuoteFormProps extends Pick<QuoteDialogProps, "quote" | "onDone"> {
  readonly onCancel: () => void;
}

/** What was refused when several quotes were changed at once, a line each. */
export const Refusals = ({
  title,
  lines,
}: {
  readonly title: ReactNode;
  readonly lines: ReadonlyArray<string>;
}) =>
  lines.length > 0 && (
    <div role="alert" className="text-critical-ink text-sm">
      <p>{title}:</p>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );

/** A dialog round a form: one made by a function starts afresh each time the dialog opens. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  about,
  className = "sm:max-w-md",
  children,
}: Pick<QuoteDialogProps, "open" | "onOpenChange"> & {
  readonly title: string;
  readonly about: ReactNode;
  readonly className?: string;
  readonly children: ReactNode | ((close: () => void) => ReactNode);
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={className}>
        <DialogHead title={title}>{about}</DialogHead>
        {typeof children === "function" ? open && children(() => onOpenChange(false)) : children}
      </DialogContent>
    </Dialog>
  );
}

interface Box {
  readonly label: ReactNode;
  readonly tight?: boolean;
  readonly fieldClass?: string;
  /** What is said under the box. */
  readonly children?: ReactNode;
}

interface Typed extends Box {
  readonly onType: (text: string) => void;
}

/** A box to type a line in, with its name above. */
export function LineField({
  label,
  tight = false,
  fieldClass,
  onType,
  children,
  ...box
}: Typed & Omit<ComponentProps<typeof Input>, "onChange">) {
  const id = useId();
  return (
    <Labelled tight={tight} id={id} label={label} className={fieldClass}>
      <Input id={id} onChange={(e) => onType(e.target.value)} {...box} />
      {children}
    </Labelled>
  );
}

/** `LineField` for more than a line. */
export function NoteField({
  label,
  tight = false,
  fieldClass,
  onType,
  children,
  ...box
}: Typed & Omit<ComponentProps<typeof Textarea>, "onChange">) {
  const id = useId();
  return (
    <Labelled tight={tight} id={id} label={label} className={fieldClass}>
      <Textarea id={id} onChange={(e) => onType(e.target.value)} {...box} />
      {children}
    </Labelled>
  );
}

/** A choice, with its name above. */
export function PickField<T extends string>({
  label,
  tight = false,
  fieldClass,
  children,
  ...choice
}: Box & Omit<ComponentProps<typeof Choice<T>>, "id">) {
  const id = useId();
  return (
    <Labelled tight={tight} id={id} label={label} className={fieldClass}>
      <Choice id={id} className="w-full" {...choice} />
      {children}
    </Labelled>
  );
}

/** A small table of a quote's prices, a row for each quantity: its cells are `Num`. */
export function BreakTable({
  heads,
  left,
  className,
  children,
  ...table
}: {
  /** The columns' names; one that is false is left out. */
  readonly heads: ReadonlyArray<string | false | undefined>;
  /** The one that is not a number's. */
  readonly left?: string;
} & ComponentProps<"table">) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className={cn("w-full text-sm", condensedTable, className)} {...table}>
        <thead className="text-muted-foreground bg-muted/50 text-xs">
          <tr>
            {heads.map(
              (head) =>
                head && (
                  <th
                    key={head}
                    scope="col"
                    className={cn(
                      "px-3 py-2 font-medium",
                      head === left ? "text-left" : "text-right",
                    )}
                  >
                    {head}
                  </th>
                ),
            )}
          </tr>
        </thead>
        <tbody className="tabular-nums">{children}</tbody>
      </table>
    </div>
  );
}

export const Num = ({ className, ...cell }: ComponentProps<"td">) => (
  <td className={cn("px-3 py-1.5 text-right", className)} {...cell} />
);
