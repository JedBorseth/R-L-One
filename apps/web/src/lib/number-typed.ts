import type { ChangeEvent } from "react";

/** A number box's `onChange`: what it holds, undefined while it is empty. */
export const numberTyped =
  (onNumber: (value: number | undefined) => void) => (event: ChangeEvent<HTMLInputElement>) =>
    onNumber(event.target.value === "" ? undefined : event.target.valueAsNumber);
