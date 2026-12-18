import { type ComponentType, type ReactNode, useEffect, useState } from "react";

/**
 * A component in its own chunk, like `React.lazy`, that never suspends.
 *
 * `React.lazy` suspends the first time each lazy component renders, even when its chunk has
 * already loaded, and React then holds the content back until 300 ms after the fallback
 * showed. A menu or dialog opened by a key or a click took a third of a second to appear
 * however fast the network was. This renders the component directly once its module is in,
 * and `fallback` until then; `preload()` fetches it early (when the browser is idle, or on
 * hover or focus) so the first open is instant too.
 */
export function preloadable<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: (props: P) => ReactNode = () => null,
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

  function Preloadable(props: P) {
    const [state, setState] = useState<
      { readonly component: ComponentType<P> } | { readonly error: unknown } | undefined
    >(() => (loaded ? { component: loaded } : undefined));

    useEffect(() => {
      if (state) return;
      let live = true;
      preload().then(
        (component) => live && setState({ component }),
        (error: unknown) => live && setState({ error }),
      );
      return () => {
        live = false;
      };
    }, [state]);

    // A chunk that failed to load goes to the error boundary, as it would with React.lazy.
    if (state && "error" in state) throw state.error;
    if (!state) return fallback(props);
    const Component = state.component;
    return <Component {...props} />;
  }

  return Object.assign(Preloadable, { preload });
}
