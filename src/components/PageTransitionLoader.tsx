"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { TransitionSpinner } from "./TransitionSpinner";

export const PAGE_TRANSITION_START_EVENT = "jeilinks:page-transition-start";

const SHOW_DELAY_MS = 60;
const SAFETY_TIMEOUT_MS = 10000;

export function triggerPageTransition() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PAGE_TRANSITION_START_EVENT));
  }
}

function PageTransitionWatcher() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const currentUrlKey = `${pathname}${searchParamsString ? `?${searchParamsString}` : ""}`;

  const [pendingFromUrl, setPendingFromUrl] = useState<string | null>(null);
  const [prevUrlKey, setPrevUrlKey] = useState(currentUrlKey);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentUrlKeyRef = useRef(currentUrlKey);

  // Synchronously reset transition state on the exact render where pathname/searchParams update,
  // avoiding stale state on back-navigation and preventing 1-frame overlap with loading.tsx.
  if (prevUrlKey !== currentUrlKey) {
    setPrevUrlKey(currentUrlKey);
    if (pendingFromUrl !== null) {
      setPendingFromUrl(null);
    }
  }

  useEffect(() => {
    currentUrlKeyRef.current = currentUrlKey;
  }, [currentUrlKey]);

  const clearTimers = useCallback(() => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const stopTransition = useCallback(() => {
    clearTimers();
    setPendingFromUrl(null);
  }, [clearTimers]);

  const startTransition = useCallback(() => {
    clearTimers();
    const originUrlKey = currentUrlKeyRef.current;

    showTimerRef.current = setTimeout(() => {
      if (currentUrlKeyRef.current === originUrlKey) {
        setPendingFromUrl(originUrlKey);
      }
    }, SHOW_DELAY_MS);

    safetyTimerRef.current = setTimeout(() => {
      setPendingFromUrl(null);
    }, SAFETY_TIMEOUT_MS);
  }, [clearTimers]);

  // Clear timers whenever the route completes navigation
  useEffect(() => {
    clearTimers();
  }, [currentUrlKey, clearTimers]);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;

      if (!(target instanceof HTMLAnchorElement)) {
        return;
      }

      if (
        target.hasAttribute("data-no-transition") ||
        target.hasAttribute("download") ||
        (target.target && target.target !== "_self")
      ) {
        return;
      }

      const rawHref = target.getAttribute("href");
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        rawHref.startsWith("mailto:") ||
        rawHref.startsWith("tel:") ||
        rawHref.startsWith("javascript:")
      ) {
        return;
      }

      try {
        const nextUrl = new URL(target.href, window.location.href);
        const currentUrl = new URL(window.location.href);

        // Ignore external links
        if (nextUrl.origin !== currentUrl.origin) {
          return;
        }

        // Ignore clicks to the exact same pathname + search (e.g. active nav item or hash jump)
        if (
          nextUrl.pathname === currentUrl.pathname &&
          nextUrl.search === currentUrl.search
        ) {
          return;
        }

        startTransition();
      } catch {
        // Ignore malformed URLs
      }
    };

    const handleCustomStart = () => {
      startTransition();
    };

    const handlePageShow = () => {
      stopTransition();
    };

    // Use bubble phase so React synthetic onClick preventDefault() runs first
    document.addEventListener("click", handleDocumentClick, false);
    window.addEventListener(PAGE_TRANSITION_START_EVENT, handleCustomStart);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      document.removeEventListener("click", handleDocumentClick, false);
      window.removeEventListener(PAGE_TRANSITION_START_EVENT, handleCustomStart);
      window.removeEventListener("pageshow", handlePageShow);
      clearTimers();
    };
  }, [startTransition, stopTransition, clearTimers]);

  // Synchronously hides the overlay on the exact render where pathname/searchParams update,
  // avoiding any 1-frame overlap with route-level loading.tsx boundaries.
  const isVisible = pendingFromUrl !== null && pendingFromUrl === currentUrlKey;

  if (!isVisible) {
    return null;
  }

  return <TransitionSpinner />;
}

export function PageTransitionLoader() {
  return (
    <Suspense fallback={null}>
      <PageTransitionWatcher />
    </Suspense>
  );
}
