/**
 * `inputs` with a field set, or left out when there is nothing to say, so a quote that does not
 * use it saves as it was. The engines' wrappers add fields a type's own inputs don't name.
 */
export const withOptional = <T extends object>(inputs: T, key: string, value: unknown): T => {
  const rest = Object.fromEntries(Object.entries(inputs).filter(([k]) => k !== key));
  return (value === undefined ? rest : { ...rest, [key]: value }) as T;
};

/** The tick box of a field that is `true`, or left out. */
export const flagTick = <T extends object>(
  inputs: T,
  onChange: (next: T) => void,
  key: keyof T & string,
) => ({
  checked: inputs[key] === true,
  onChange: (on: boolean) => onChange(withOptional(inputs, key, on ? true : undefined)),
});
