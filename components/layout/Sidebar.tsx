"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  BOTTOM_NAV,
  STUDENT_NAV_ITEMS,
  getNavItemsForRole,
  isNavActive,
} from "@/lib/navigation";
import { NavIcon } from "@/components/layout/NavIcons";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNotifBadgeBridge } from "@/components/legacy/UserNotifBadgeBridge";
import {
  applyTopbarAvatar,
  readCachedAccountImages,
} from "@/lib/profile-images";
import { readAuthSession } from "@/lib/user-api";

const SIDEBAR_STORAGE_KEY = "dc_sidebar_collapsed";

function useSidebarCollapse() {
  useEffect(() => {
    const app = document.querySelector(".app");
    const collapse = document.getElementById("sidebar-collapse");
    const toggle = document.getElementById("sidebar-toggle");
    if (!app || !collapse || !toggle) return;

    if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true" && window.innerWidth > 900) {
      app.classList.add("is-sidebar-collapsed");
    }

    const onCollapse = () => {
      if (window.innerWidth > 900) {
        app.classList.add("is-sidebar-collapsed");
        localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
      }
    };
    const onExpand = () => {
      if (window.innerWidth > 900) {
        app.classList.remove("is-sidebar-collapsed");
        localStorage.setItem(SIDEBAR_STORAGE_KEY, "false");
      }
    };

    collapse.addEventListener("click", onCollapse);
    toggle.addEventListener("click", onExpand);
    return () => {
      collapse.removeEventListener("click", onCollapse);
      toggle.removeEventListener("click", onExpand);
    };
  }, []);
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

const noopSubscribe = () => () => {};

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isOrganizer, logout } = useAuth();
  // Keep first paint identical on server + client (auth cache only exists in the browser).
  // false on the server and during hydration, true afterwards (no extra effect render).
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  // Close the mobile drawer whenever the route changes.
  const [navPathname, setNavPathname] = useState(pathname);
  if (navPathname !== pathname) {
    setNavPathname(pathname);
    setMobileOpen(false);
  }

  useEffect(() => {
    // The top bar is part of each page's HTML, which is put in a frame after
    // this runs: without the later passes every page except My Profile kept
    // the default icon instead of the user's photo.
    const sync = () => {
      const { photoUrl } = readCachedAccountImages();
      applyTopbarAvatar(photoUrl || readAuthSession()?.user.photoUrl || "");
    };
    sync();
    const raf = window.requestAnimationFrame(sync);
    const t1 = window.setTimeout(sync, 50);
    const t2 = window.setTimeout(sync, 250);
    window.addEventListener("dc-legacy-content-ready", sync);
    window.addEventListener("dcspace-profile-updated", sync);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("dc-legacy-content-ready", sync);
      window.removeEventListener("dcspace-profile-updated", sync);
    };
  }, [user?.name, pathname]);

  const navItems = hydrated ? getNavItemsForRole(isOrganizer) : STUDENT_NAV_ITEMS;
  useSidebarCollapse();

  useEffect(() => {
    document.body.classList.toggle("is-mobile-nav-open", mobileOpen);
    return () => document.body.classList.remove("is-mobile-nav-open");
  }, [mobileOpen]);

  const closeMobile = () => setMobileOpen(false);

  const handleNavClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
  ) => {
    window.DCWebsiteTour?.close?.();
    closeMobile();
    if (href === pathname) {
      event.preventDefault();
    }
  };

  const handleBottomClick = async (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string
  ) => {
    window.DCWebsiteTour?.close?.();
    closeMobile();
    if (href !== "/login") return;
    event.preventDefault();
    await logout();
    router.push("/login");
    router.refresh();
  };

  return (
    <>
      <button
        type="button"
        className="sidebar-mobile-trigger"
        aria-label="Open navigation menu"
        aria-expanded={mobileOpen}
        aria-controls="app-sidebar"
        onClick={() => setMobileOpen(true)}
      >
        <MenuIcon />
      </button>

      <div
        className={`sidebar-backdrop${mobileOpen ? " is-open" : ""}`}
        aria-hidden={!mobileOpen}
        onClick={closeMobile}
      />

      <aside
        id="app-sidebar"
        className={`sidebar${mobileOpen ? " is-mobile-open" : ""}`}
        aria-label="Main navigation"
      >
        <button
          type="button"
          className="sidebar__collapse"
          id="sidebar-collapse"
          aria-label="Collapse sidebar"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="6.5" cy="6.5" r="2.8" fill="currentColor" opacity="0.78" />
            <circle cx="17.5" cy="6.5" r="3.6" fill="currentColor" />
            <circle cx="6.5" cy="17.5" r="3.6" fill="currentColor" />
            <circle cx="17.5" cy="17.5" r="2.3" fill="currentColor" opacity="0.52" />
          </svg>
        </button>
        <button
          type="button"
          className="sidebar__toggle"
          id="sidebar-toggle"
          aria-label="Expand sidebar"
        >
          <Image src="/finallogo.png" alt="" width={32} height={32} />
        </button>
        <div className="sidebar__brand">
          <Image
            src="/finallogo.png"
            alt="DC Space"
            className="sidebar__logo"
            width={96}
            height={48}
          />
          <span className="sidebar__title">DC SPACE</span>
        </div>

        <nav aria-label="Primary">
          <ul className="nav">
            {navItems.map((item) => {
              const active = hydrated && isNavActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={active ? "is-active" : undefined}
                    aria-current={active ? "page" : undefined}
                    onClick={(event) => handleNavClick(event, item.href)}
                  >
                    <NavIcon icon={item.icon} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="sidebar__spacer" aria-hidden="true" />

        <ul className="nav nav--bottom">
          {BOTTOM_NAV.map((item) => {
            const active = hydrated && isNavActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={active ? "is-active" : undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={(event) => handleBottomClick(event, item.href)}
                >
                  <NavIcon icon={item.icon} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </aside>
    </>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="app">
      {children}
      <UserNotifBadgeBridge />
    </div>
  );
}
