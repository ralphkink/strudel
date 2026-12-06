import { useEffect, useMemo, useSyncExternalStore } from 'react';

function subscribeQuery(query: string) {
  return (onChange: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  };
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useMemo(() => subscribeQuery(query), [query]);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * Input capabilities of the primary pointer. Features are chosen by capability, not by device type:
 * a tablet with a mouse gets hover features, a touch laptop used by finger gets the touch bar.
 */
export function useInputCapabilities() {
  const coarse = useMediaQuery('(pointer: coarse)');
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)');
  const anyFine = useMediaQuery('(any-pointer: fine)');
  return { coarse, canHover, showShortcuts: anyFine };
}

/**
 * Keeps fixed bottom UI above the on-screen keyboard where the browser overlays it (iOS Safari).
 * Android Chrome resizes the layout instead (interactive-widget=resizes-content), which yields 0 here.
 */
export function useKeyboardInset(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      root.style.setProperty('--keyboard-inset', `${Math.round(inset)}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
}
