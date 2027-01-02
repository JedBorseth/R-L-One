/** What a tablet remembers between visits. Storage can be blocked, so every access may fail. */

const MACHINE = "rl-one:floor-machine";
const OPERATOR = "rl-one:floor-operator";

export const attempt = <A>(f: () => A): A | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

/** The machine this device is mounted at. */
export const rememberedMachine = () => attempt(() => localStorage.getItem(MACHINE));
export const rememberMachine = (code: string) => attempt(() => localStorage.setItem(MACHINE, code));

/** The operator picked by an account linked to none, for this browser tab and account only. */
export const rememberedOperator = (account: string) =>
  attempt(() => sessionStorage.getItem(`${OPERATOR}:${account}`));
export const rememberOperator = (account: string, code: string) =>
  attempt(() => sessionStorage.setItem(`${OPERATOR}:${account}`, code));
