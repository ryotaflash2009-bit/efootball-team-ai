import { useEffect, useState, type RefObject } from "react";

/** 要素が画面に近づいたら true（その後は true のまま）。IntersectionObserver が無い環境ではすぐ true。 */
export function useNearViewport(ref: RefObject<Element | null>, rootMargin = "200px"): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setNear(true);
    }, { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref, rootMargin]);
  return near;
}
