import { useEffect, useRef } from "react";

const minimumProgressMs = 2000;

export function useProgressDelay() {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return function showAfterProgress(startedAt: number, showResult: () => void, showCompletion: () => void) {
    const remaining = minimumProgressMs - (performance.now() - startedAt);
    if (remaining <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      showResult();
      return;
    }

    showCompletion();
    timer.current = window.setTimeout(showResult, remaining);
  };
}
