import { useEffect, useState } from 'react';

export interface MotionEnvironment {
  prefersReducedMotion: boolean;
  isPageVisible: boolean;
  shouldAnimate: boolean;
}

/**
 * Tracks OS reduced-motion preference and document visibility so TurboFetch animations
 * pause automatically when tabs/screens are hidden and show static alternatives when reduced motion is enabled.
 */
export function useMotionEnvironment(): MotionEnvironment {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const [isPageVisible, setIsPageVisible] = useState<boolean>(() => {
    if (typeof document === 'undefined') return true;
    return document.visibilityState === 'visible';
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', onMotionChange);

    const onVisibilityChange = () => {
      setIsPageVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mq.removeEventListener?.('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return {
    prefersReducedMotion,
    isPageVisible,
    shouldAnimate: !prefersReducedMotion && isPageVisible,
  };
}
