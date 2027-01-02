import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { handleMissingChunk, isMissingChunk } from "./missing-chunk";

/** Whether a dialog's props ask for it (`open`, or a `mode` that is null while closed). */
const isOpen = (props: object): boolean =>
  "open" in props ? Boolean(props.open) : "mode" in props ? props.mode !== null : true;

const close = (props: { onOpenChange?: (open: false) => void; onClose?: () => void }) => {
  props.onOpenChange?.(false);
  props.onClose?.();
};

/**
 * Runs `task` once the page is drawn and the browser has nothing better to do, and gives what calls
 * it off. A browser is idle too while a page waits for its answers, but what runs then holds up
 * drawing them.
 */
export function whenIdle(task: () => void): () => void {
  let callOff = () => {};
  const look = () => {
    if (document.querySelector('[aria-busy="true"]')) return lookIn(300);
    if (typeof window.requestIdleCallback !== "function") return task();
    const id = window.requestIdleCallback(task, { timeout: 5000 });
    callOff = () => window.cancelIdleCallback(id);
  };
  const lookIn = (ms: number) => {
    const id = window.setTimeout(look, ms);
    callOff = () => window.clearTimeout(id);
  };
  lookIn(1000);
  return () => callOff();
}

/**
 * A component in its own chunk, like `React.lazy`, that never suspends.
 *
 * `React.lazy` suspends the first time each lazy component renders, even when its chunk has
 * already loaded, and React then holds the content back until 300 ms after the fallback
 * showed. A menu or dialog opened by a key or a click took a third of a second to appear
 * however fast the network was. This renders the component directly once its module is in,
 * and `fallback` until then; `preload()` fetches it early (when the browser is idle, or on
 * hover or focus) so the first open is instant too.
 *
 * A chunk that is gone (a deploy while the tab was open) never takes the page with it: a dialog
 * is told to close, `fallback` stays, and `handleMissingChunk` reloads the page or says to.
 * Opening the dialog again tries again.
 */
export function preloadable<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: (props: P) => ReactNode = () => null,
  unasked = false,
) {
  let loaded: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;

  const preload = (): Promise<ComponentType<P>> => {
    loading ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        // Let the next attempt fetch it again (a dropped connection, a deploy in between).
        loading = undefined;
        throw error;
      },
    );
    return loading;
  };

  const idle =
    unasked && typeof window !== "undefined"
      ? new Promise<ComponentType<P>>((fetched) => {
          // One that fails is fetched again when somebody opens it, and says so then.
          whenIdle(() => void preload().then(fetched, () => {}));
        })
      : undefined;

  function Preloadable(props: P) {
    const [component, setComponent] = useState<ComponentType<P> | undefined>(() => loaded);
    const [failure, setFailure] = useState<{ readonly error: unknown }>();
    const asked = isOpen(props) && !(unasked && Object.values(props).includes(null));
    const latest = useRef(props);
    latest.current = props;

    useEffect(() => {
      if (component) return;
      const coming = asked ? preload() : idle;
      if (!coming) return;
      let live = true;
      coming.then(
        (it) => live && setComponent(() => it),
        (error: unknown) => {
          if (!live) return;
          if (!isMissingChunk(error)) return setFailure({ error });
          close(latest.current);
          void handleMissingChunk(error);
        },
      );
      return () => {
        live = false;
      };
    }, [component, asked]);

    // One that loaded but failed to start goes to the error boundary, as with React.lazy.
    if (failure) throw failure.error;
    if (!component) return fallback(props);
    const Component = component;
    return <Component {...props} />;
  }

  return Object.assign(Preloadable, { preload });
}

/**
 * A `preloadable` for what a page opens only when asked, such as a dialog with much behind it: the
 * page draws without waiting for it. Closed (`open` false, or the record it is for null), it is
 * fetched once the page is drawn, and is then on the page as if it had come with it. Not in
 * driver mode, which keeps its files for when there is no signal (`lib/driver-page.ts`).
 */
export const openedLater = <P extends object>(load: () => Promise<ComponentType<P>>) =>
  preloadable(load, undefined, true);
