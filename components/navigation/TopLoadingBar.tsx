"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/** Dispatched on window by code that navigates without a link click. */
export const NAV_START_EVENT = "dc-nav-start";
const SHOW_AFTER_MS = 120;

/**
 * Global top progress bar for client navigations.
 * Starts on internal link clicks; completes when the route settles.
 */
export function TopLoadingBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const timers = useRef<number[]>([]);
  const active = useRef(false);

  const clearTimers = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  };

  const shown = useRef(false);

  const finish = () => {
    if (!active.current) return;
    clearTimers();
    // Fast switches never showed the bar; don't flash it just to complete it.
    if (!shown.current) {
      active.current = false;
      return;
    }
    setProgress(100);
    timers.current.push(
      window.setTimeout(() => {
        setVisible(false);
        setProgress(0);
        active.current = false;
        shown.current = false;
      }, 180)
    );
  };

  const start = () => {
    if (active.current) return;
    active.current = true;
    clearTimers();
    timers.current.push(
      window.setTimeout(() => {
        shown.current = true;
        setVisible(true);
        setProgress(30);
      }, SHOW_AFTER_MS),
    );
    timers.current.push(window.setTimeout(() => setProgress(55), SHOW_AFTER_MS + 200));
    timers.current.push(window.setTimeout(() => setProgress(75), SHOW_AFTER_MS + 600));
    timers.current.push(window.setTimeout(() => setProgress(88), SHOW_AFTER_MS + 1400));
    // A navigation that never lands (cancelled, same page) must not leave the bar up.
    timers.current.push(window.setTimeout(() => finish(), 10_000));
  };

  useEffect(() => {
    finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settle on route change only
  }, [pathname, searchParams]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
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

      const anchor = (event.target as HTMLElement | null)?.closest("a");
      if (!anchor) return;

      const href = anchor.getAttribute("href");
      if (
        !href ||
        href.startsWith("#") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:")
      ) {
        return;
      }
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }

      if (url.origin !== window.location.origin) return;
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }

      start();
    };

    const onNavStart = () => start();

    document.addEventListener("click", onClick, true);
    window.addEventListener(NAV_START_EVENT, onNavStart);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(NAV_START_EVENT, onNavStart);
      clearTimers();
    };
  }, []);

  if (!visible && progress === 0) return null;

  return (
    <div
      className="top-loading-bar"
      role="progressbar"
      aria-hidden={!visible}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
    >
      <div
        className="top-loading-bar__fill"
        style={{
          transform: `scaleX(${Math.max(progress, 0) / 100})`,
          opacity: visible ? 1 : 0,
        }}
      />
    </div>
  );
}
