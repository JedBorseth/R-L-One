/** What a tablet remembers between visits. Storage can be blocked, so every access may fail. */

const MACHINE = "rl-one:floor-machine";
const OPERATOR = "rl-one:floor-operator";

const attempt = <A>(f: () => A): A | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

/** The machine this device is mounted at. */
export const rememberedMachine = () => attempt(() => localStorage.getItem(MACHINE));
export const rememberMachine = (code: string | null) =>
  attempt(() =>
    code === null ? localStorage.removeItem(MACHINE) : localStorage.setItem(MACHINE, code),
  );

/**
 * Who is running the machine, for a signed-in account linked to no operator: kept for the
 * browser tab and that account only.
 */
export const rememberedOperator = (account: string) =>
  attempt(() => sessionStorage.getItem(`${OPERATOR}:${account}`));
export const rememberOperator = (account: string, code: string) =>
  attempt(() => sessionStorage.setItem(`${OPERATOR}:${account}`, code));
