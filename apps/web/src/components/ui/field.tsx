import type { ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { slotted } from "@/components/ui/slotted";
import { cn } from "@/lib/utils";

export const FieldSet = slotted("fieldset", "field-set", [
  "flex flex-col gap-6",
  "has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3",
]);

export function FieldLegend({
  className,
  variant = "legend",
  ...props
}: ComponentProps<"legend"> & { variant?: "legend" | "label" }) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={cn(
        "mb-3 font-medium",
        "data-[variant=legend]:text-base",
        "data-[variant=label]:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export const FieldGroup = slotted(
  "div",
  "field-group",
  "group/field-group @container/field-group flex w-full flex-col gap-7 compact:gap-3 data-[slot=checkbox-group]:gap-3 [&>[data-slot=field-group]]:gap-4",
);

export function Field({
  className,
  orientation = "vertical",
  ...props
}: ComponentProps<"div"> & { orientation?: "vertical" | "horizontal" }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a field groups a label and control; a fieldset would add its own border and legend rules.
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      className={cn(
        "group/field flex w-full gap-3 compact:gap-1 data-[invalid=true]:text-destructive",
        orientation === "vertical"
          ? "flex-col [&>*]:w-full [&>.sr-only]:w-auto"
          : [
              "flex-row items-center",
              "[&>[data-slot=field-label]]:flex-auto",
              "has-[>[data-slot=field-content]]:items-start has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
            ],
        className,
      )}
      {...props}
    />
  );
}

export const FieldContent = slotted(
  "div",
  "field-content",
  "group/field-content flex flex-1 flex-col gap-1.5 leading-snug",
);

export const FieldLabel = slotted(Label, "field-label", [
  "group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50",
  "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col has-[>[data-slot=field]]:rounded-md has-[>[data-slot=field]]:border [&>*]:data-[slot=field]:p-4",
  "has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5 dark:has-data-[state=checked]:bg-primary/10",
]);

export const FieldDescription = slotted("p", "field-description", [
  "text-sm leading-normal font-normal text-muted-foreground compact:text-xs group-has-[[data-orientation=horizontal]]/field:text-balance",
  "last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5",
  "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
]);

const ErrorLine = slotted("div", "field-error", "text-sm font-normal text-destructive", {
  role: "alert",
});

export function FieldError(props: ComponentProps<"div">) {
  return props.children ? <ErrorLine {...props} /> : null;
}
