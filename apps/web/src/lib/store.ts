import { useSyncExternalStore } from "react";

/** Something that changes outside React, and everyone to tell when it does. */
export const createSignal = () => {
  const listeners = new Set<() => void>();
  return {
    tell: () => {
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** A value kept outside React; the server draws what it is `initial`ly. */
export const createStore = <T>(initial: T) => {
  let value = initial;
  const { tell, subscribe } = createSignal();
  const get = () => value;
  return {
    get,
    set: (next: T) => {
      if (next === value) return;
      value = next;
      tell();
    },
    subscribe,
    useValue: () => useSyncExternalStore(subscribe, get, () => initial),
  };
};
