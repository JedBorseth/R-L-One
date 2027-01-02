import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { ComponentProps, ReactNode } from "react";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { CustomerLink } from "@/components/links";
import { Page } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { dateTime, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import type { Save } from "@/lib/use-save";

/** What the quote requests and the design requests share. */

/** The page of one request, by the number in its address; `noun` is "quote request", say. */
export function RequestPage<T, E>({
  noun,
  requestNo,
  atom,
  children,
}: {
  readonly noun: string;
  readonly requestNo: string;
  readonly atom: (requestNo: number) => Atom.Atom<AsyncResult.AsyncResult<T, E>>;
  readonly children: (request: T) => ReactNode;
}) {
  const no = recordNo(requestNo);
  const title = noun[0]?.toUpperCase() + noun.slice(1);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title={title}>
        <ErrorMessage message={`"${requestNo}" is not a ${noun} number.`} />
      </Page>
    );
  }
  return (
    <QueryView atom={atom(no)} loading={<DetailPageSkeleton title={`${title} ${no}`} fields={8} />}>
      {children}
    </QueryView>
  );
}

/** When something was done, and by whom when that is known. */
export const whenBy = (at: Date | null, by: string | null) =>
  `${dateTime(at)}${by ? ` by ${by}` : ""}`;

/** A request's long text, its lines kept. */
export const longText = (words: string) => (
  <span className="whitespace-pre-line">{text(words)}</span>
);

/** Who a request is for: a customer with their link, or `other` for one not on file. */
export const forWhom = (
  request: { readonly customerCode: string | null; readonly company: string },
  other: string,
) =>
  request.customerCode === null ? (
    other
  ) : (
    <span>
      <CustomerLink code={request.customerCode} /> {request.company}
    </span>
  );

/** `InputField` for a longer text. */
export function AreaField({
  label,
  id,
  onValue,
  ...area
}: {
  readonly label: ReactNode;
  readonly id: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Textarea>, "id" | "onChange">) {
  return (
    <FieldBox id={id} label={label}>
      <Textarea id={id} onChange={(e) => onValue(e.target.value)} {...area} />
    </FieldBox>
  );
}

/** The dialog a request is written in: it stays open while it saves. */
export function RequestFrame({
  open,
  onOpenChange,
  title,
  about,
  busy,
  save,
  label,
  onSave,
  children,
  ...content
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly about: ReactNode;
  readonly busy: boolean;
  readonly save: Pick<Save<never, unknown>, "error" | "refuse">;
  /** What the saving button says. */
  readonly label: string;
  readonly onSave: () => unknown;
  readonly children: ReactNode;
} & Omit<ComponentProps<typeof DialogContent>, "title" | "about">) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        save.refuse(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" {...content}>
        <DialogHead title={title}>{about}</DialogHead>
        <div className="grid gap-4">{children}</div>
        <Refusal message={save.error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          save={label}
          busy={busy}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  );
}
