import type { SpecDetail } from "@rl-one/domain";
import type { ComponentProps, ComponentType } from "react";
import { FormDialog } from "@/components/customers/record-dialogs";

export interface SpecFormProps {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}

type Frame = Omit<
  ComponentProps<typeof FormDialog>,
  "trigger" | "open" | "onOpenChange" | "children"
>;

/** A dialog with a form on an item, made new each time it opens. */
export const specDialog = (
  Form: ComponentType<SpecFormProps>,
  frame: Frame | ((spec: SpecDetail) => Frame),
) =>
  function SpecDialog({
    spec,
    open,
    onOpenChange,
  }: {
    readonly spec: SpecDetail;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
  }) {
    return (
      <FormDialog
        {...(typeof frame === "function" ? frame(spec) : frame)}
        open={open}
        onOpenChange={onOpenChange}
      >
        {(close) => <Form spec={spec} onDone={close} />}
      </FormDialog>
    );
  };
