import type { DeepKeysOfType } from "@tanstack/react-form";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { DialogButtons, submits } from "@/components/dialog-parts";
import type { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";

/** What the forms of Setup and Estimating share (`useAppForm`): their boxes and their frame. */

type Fields = Pick<
  Parameters<ComponentProps<ReturnType<typeof useAppForm>["AppField"]>["children"]>[0],
  "TextField" | "TextareaField" | "NumberField" | "SelectField" | "CheckboxField"
>;

/** The kind's box, as `<TextBox of={form} name="city" label="City" />`, for a field that holds `T`. */
const boxFor = <T, Kind extends keyof Fields>(kind: Kind) =>
  function Box<Values>({
    of: form,
    name,
    ...box
  }: {
    readonly of: { readonly AppField: unknown; readonly state: { readonly values: Values } };
    readonly name: DeepKeysOfType<Values, T>;
  } & ComponentProps<Fields[Kind]>) {
    const AppField = form.AppField as ComponentType<{
      readonly name: string;
      readonly children: (fields: Fields) => ReactNode;
    }>;
    return (
      <AppField name={name}>
        {(fields) => {
          const Field = fields[kind] as ComponentType<object>;
          return <Field {...box} />;
        }}
      </AppField>
    );
  };

export const TextBox = boxFor<string, "TextField">("TextField");
export const TextareaBox = boxFor<string, "TextareaField">("TextareaField");
export const NumberBox = boxFor<number | undefined, "NumberField">("NumberField");
export const ChoiceBox = boxFor<string, "SelectField">("SelectField");
export const TickBox = boxFor<boolean, "CheckboxField">("CheckboxField");

/**
 * A dialog's form: its `head`, the boxes, why the save was refused, and the buttons. `framed` is
 * for a dialog without padding of its own (`DialogHead`).
 */
export function FormFrame({
  form,
  head,
  error,
  notice,
  plain = false,
  framed = false,
  onCancel,
  buttons,
  save,
  children,
  ...props
}: {
  readonly form: {
    readonly handleSubmit: () => unknown;
    readonly AppForm: unknown;
    readonly SubmitButton: unknown;
  };
  readonly head?: ReactNode;
  readonly error: string | null;
  /** Under the refusal: a question asked before it saves (`useSure`). */
  readonly notice?: ReactNode;
  readonly plain?: boolean;
  readonly framed?: boolean;
  readonly onCancel: () => void;
  /** More buttons, between the one that leaves and the one that saves. */
  readonly buttons?: ReactNode;
  /** The button that saves; left out while there is nothing to save. */
  readonly save?: ReactNode;
  readonly children: ReactNode;
} & Pick<ComponentProps<"form">, "noValidate" | "className">) {
  const AppForm = form.AppForm as ComponentType<{ readonly children: ReactNode }>;
  const SubmitButton = form.SubmitButton as typeof AppForm;
  const boxes = (
    <>
      {children}
      <Refusal message={error} plain={plain} />
      {notice}
    </>
  );
  return (
    <form onSubmit={submits(() => form.handleSubmit())} {...props}>
      {head}
      {framed ? <div className="grid gap-5 px-6 py-5">{boxes}</div> : boxes}
      <DialogButtons framed={framed} onCancel={onCancel}>
        {buttons}
        {save !== undefined && (
          <AppForm>
            <SubmitButton>{save}</SubmitButton>
          </AppForm>
        )}
      </DialogButtons>
    </form>
  );
}
