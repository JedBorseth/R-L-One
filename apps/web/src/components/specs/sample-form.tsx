import { IsoDate, type SpecSample, sampleSubject } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import type { ReactElement, ReactNode } from "react";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { type useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { date, formatInteger } from "@/lib/format";

/** What the dialogs about a sample are made of. */

export const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** "Sample S-12 of item 1234/1 (5 off), requested Jan 5, 2026." */
export const sampleLine = (sample: SpecSample) =>
  `Sample ${sample.sampleNo} of ${sampleSubject(sample)}${
    sample.quantity > 0 ? ` (${formatInteger(sample.quantity)} off)` : ""
  }, requested ${date(sample.requestedOn)}.`;

type AppForm = ReturnType<typeof useAppForm>;

export function SampleForm({
  form,
  title,
  hint,
  note,
  error,
  save,
  onDone,
  children,
}: {
  readonly form: Pick<AppForm, "AppForm" | "SubmitButton"> &
    Parameters<typeof useFormDirty>[0] & { readonly handleSubmit: () => unknown };
  readonly title?: string;
  readonly hint?: ReactNode;
  readonly note?: ReactNode;
  readonly error: string | null;
  /** What its button says, or all its buttons. */
  readonly save: string | ReactElement;
  readonly onDone: () => void;
  readonly children: ReactNode;
}) {
  useDirtyDialog(useFormDirty(form));
  return (
    <form noValidate onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <form.AppForm>
        {title && <DialogHead title={title}>{hint}</DialogHead>}
        {note}
        <div className="grid gap-4 sm:grid-cols-2">{children}</div>
        <Refusal message={error} />
        {typeof save === "string" ? (
          <DialogButtons quiet onCancel={onDone}>
            <form.SubmitButton>{save}</form.SubmitButton>
          </DialogButtons>
        ) : (
          save
        )}
      </form.AppForm>
    </form>
  );
}
