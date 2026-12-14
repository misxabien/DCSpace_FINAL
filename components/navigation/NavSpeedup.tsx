"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { installNavSpeed, warmRouteData } from "@/lib/client/nav-speed";

// Installed while the module loads, so the first page's own requests go through it too.
if (typeof window !== "undefined") installNavSpeed();

const HOVER_INTENT_MS = 70;
const ROUTE_PREFETCH_TTL_MS = 60_000;
const IDLE_PREFETCH_LIMIT = 12;
const NAV_LINK_SELECTOR = ".sidebar a[href], nav a[href]";

function internalHref(anchor: HTMLAnchorElement | null) {
  if (!anchor) return null;
  const raw = anchor.getAttribute("href");
  if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript):/i.test(raw)) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  try {
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return null;
    return url;
  } catch {
    return null;
  }
}

function slowConnection() {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  return Boolean(connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || ""));
}

/**
 * Prefetches the page and its data as soon as someone shows intent to open a link
 * (hover, touch, keyboard focus), and quietly prefetches the sidebar pages once the
 * current page has settled. The legacy pages use plain links, which Next.js never
 * prefetches on its own.
 */
export function NavSpeedup() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const prefetchedAt = new Map<string, number>();
    let hoverTimer: number | null = null;

    const prefetchRoute = (url: URL) => {
      const route = `${url.pathname}${url.search}`;
      const last = prefetchedAt.get(route) || 0;
      if (Date.now() - last < ROUTE_PREFETCH_TTL_MS) return;
      prefetchedAt.set(route, Date.now());
      try {
        router.prefetch(route);
      } catch {
        /* prefetch is only an optimisation */
      }
    };

    const intent = (anchor: HTMLAnchorElement | null) => {
      const url = internalHref(anchor);
      if (!url) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      prefetchRoute(url);
      warmRouteData(url.toString());
    };

    const anchorFrom = (event: Event) =>
      (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const anchor = anchorFrom(event);
      if (hoverTimer) window.clearTimeout(hoverTimer);
      if (!anchor) return;
      hoverTimer = window.setTimeout(() => intent(anchor), HOVER_INTENT_MS);
    };
    const onPointerDown = (event: PointerEvent) => intent(anchorFrom(event));
    const onFocusIn = (event: FocusEvent) => intent(anchorFrom(event));

    document.addEventListener("pointerover", onPointerOver, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
    document.addEventListener("focusin", onFocusIn);
    return () => {
      if (hoverTimer) window.clearTimeout(hoverTimer);
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [router]);

  // Sidebar pages are the most likely next stop: prefetch them (pages only, no data)
  // once the current page has finished its own loading.
  useEffect(() => {
    if (slowConnection()) return;
    const run = () => {
      const seen = new Set<string>();
      for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>(NAV_LINK_SELECTOR))) {
        if (seen.size >= IDLE_PREFETCH_LIMIT) break;
        const url = internalHref(anchor);
        if (!url || url.pathname === window.location.pathname) continue;
        const route = `${url.pathname}${url.search}`;
        if (seen.has(route)) continue;
        seen.add(route);
        try {
          router.prefetch(route);
        } catch {
          /* ignore */
        }
      }
    };
    const idle = (window as Window & {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    });
    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      if (idle.requestIdleCallback) idleId = idle.requestIdleCallback(run, { timeout: 3000 });
      else run();
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== null) idle.cancelIdleCallback?.(idleId);
    };
  }, [pathname, router]);

  return null;
}
