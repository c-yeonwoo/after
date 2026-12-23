import { useEffect, type RefObject } from "react";

export function useContentArrival(
  ref: RefObject<HTMLElement | null>,
  contentKey: string,
  enabled = true,
) {
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element?.animate) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches || !navigator.userActivation?.isActive) return;
    const animation = element.animate(
      [
        { opacity: 0.9, transform: "translateY(6px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 180, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
    const stop = () => animation.cancel();
    element.addEventListener("pointerdown", stop, { once: true });
    element.addEventListener("wheel", stop, { once: true, passive: true });
    preference.addEventListener("change", stop);
    return () => {
      animation.cancel();
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("wheel", stop);
      preference.removeEventListener("change", stop);
    };
  }, [ref, contentKey, enabled]);
}
