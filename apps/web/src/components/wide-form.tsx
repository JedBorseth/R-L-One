import { type ComponentProps, type ReactNode, useId } from "react";
import { HelpTip } from "@/components/help-tip";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * The window a whole record is edited in (a customer, a supplier, an item): its fields in
 * titled groups, side by side in columns, so it shows with little or no scrolling. A form of a
 * few fields is an ordinary dialog.
 *
 * ```tsx
 * <WideFormContent>
 *   <WideFormHeader title="Edit ZZ Co">Account ZZ1</WideFormHeader>
 *   <form className={WIDE_FORM}>
 *     <WideFormBody>
 *       <FormColumn><FormSection title="Account" help={[["Status", "…"]]}>…</FormSection></FormColumn>
 *     </WideFormBody>
 *     <WideFormFooter error={error}>buttons</WideFormFooter>
 *   </form>
 * </WideFormContent>
 * ```
 */
export function WideFormContent({ className, ...props }: ComponentProps<typeof DialogContent>) {
  return (
    <DialogContent
      className={cn(
        "flex flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(90rem,calc(100%-2rem))]",
        className,
      )}
      {...props}
    />
  );
}

export function WideFormHeader({
  title,
  children,
}: {
  readonly title: ReactNode;
  /** What the record is, beside the title. */
  readonly children: ReactNode;
}) {
  return (
    <DialogHeader className="flex-row flex-wrap items-baseline gap-x-3 gap-y-1 border-b py-3 pr-12 pl-5 text-left">
      <DialogTitle className="text-base">{title}</DialogTitle>
      <DialogDescription>{children}</DialogDescription>
    </DialogHeader>
  );
}

/** The `<form>`: its body scrolls when it must, its footer stays. */
export const WIDE_FORM = "flex min-h-0 flex-1 flex-col";

/** The columns: three, two on a tablet, one on a phone. */
export function WideFormBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "grid min-h-0 flex-1 content-start gap-x-7 gap-y-5 overflow-y-auto px-5 pt-3 pb-4 md:grid-cols-2 xl:grid-cols-3",
        className,
      )}
      {...props}
    />
  );
}

/** The buttons, with what stopped the save beside them. */
export function WideFormFooter({
  error,
  children,
}: {
  readonly error?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <DialogFooter className="bg-muted/30 flex-row flex-wrap items-center justify-end border-t px-5 py-3">
      {error && <div className="mr-auto text-sm">{error}</div>}
      {children}
    </DialogFooter>
  );
}

/** Two fields to a row, on a phone too. */
export const PAIRS = "grid grid-cols-2 gap-x-3 gap-y-2.5 compact:gap-y-2";
/** Three short fields to a row where the group is wide enough for them, else two. */
export const THIRDS = cn(PAIRS, "@[22rem]:grid-cols-3");

/** A column of groups. Its text boxes start two lines tall and grow with what they hold. */
export function FormColumn({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "grid min-w-0 content-start gap-x-7 gap-y-5 compact:gap-y-4 [&_textarea]:min-h-14 compact:[&_textarea]:min-h-12",
        className,
      )}
      {...props}
    />
  );
}

/** What a group's fields do, a field a line. */
export type FormHelp = ReadonlyArray<readonly [field: string, text: string]>;

/** A titled group of fields. `help` opens from a "?" by the title. */
export function FormSection({
  title,
  help,
  children,
}: {
  readonly title: string;
  readonly help?: FormHelp | undefined;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset
      aria-labelledby={id}
      className="@container grid min-w-0 content-start gap-2.5 compact:gap-2"
    >
      <div className="flex items-center gap-1 border-b pb-1">
        <h3
          id={id}
          className="text-muted-foreground text-xs leading-5 font-semibold tracking-wide uppercase"
        >
          {title}
        </h3>
        {help && (
          <HelpTip label={title}>
            {help.map(([field, text]) => (
              <p key={field}>
                <span className="text-foreground font-medium">{field}:</span> {text}
              </p>
            ))}
          </HelpTip>
        )}
      </div>
      {children}
    </fieldset>
  );
}
