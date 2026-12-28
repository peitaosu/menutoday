"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChartNoAxesColumn,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Home,
  PenSquare,
  PlusCircle,
  Sparkles
} from "lucide-react";
import { useAuth } from "./providers";
import { MemberAvatar } from "./member-avatar";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { getApiFamiliesMeOptions, getApiSettingsOptions } from "@menu-today/api-client";
import { getHouseholdDate, type AvatarStyle } from "@menu-today/domain/schemas";

const HouseholdClock = React.createContext<{ date: string; hour: number } | null>(null);

export function useHouseholdClock() {
  const clock = React.useContext(HouseholdClock);
  if (!clock) throw new Error("Household clock requires an active family.");
  return clock;
}

export function useHouseholdDate() {
  return useHouseholdClock().date;
}

const AVATAR_CACHE_PREFIX = "menutoday.avatar.";

interface CachedAvatar {
  avatar_style?: AvatarStyle | null;
  avatar_seed?: string | null;
}

function readCachedAvatar(userId: string): CachedAvatar | null {
  try {
    const raw = localStorage.getItem(AVATAR_CACHE_PREFIX + userId);
    return raw ? (JSON.parse(raw) as CachedAvatar) : null;
  } catch {
    return null;
  }
}

function writeCachedAvatar(userId: string, avatar: CachedAvatar): void {
  try {
    localStorage.setItem(AVATAR_CACHE_PREFIX + userId, JSON.stringify(avatar));
  } catch {
    localStorage.removeItem(AVATAR_CACHE_PREFIX + userId);
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const t = useTranslations();
  const pathname = usePathname();
  const router = useRouter();
  const [cachedAvatar, setCachedAvatar] = useState<CachedAvatar | null>(null);
  const account = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const menu = account.current;
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  const familyQuery = useQuery({
    ...getApiFamiliesMeOptions(),
    enabled: Boolean(user)
  });
  const settingsQuery = useQuery({
    ...getApiSettingsOptions(),
    enabled: Boolean(user && familyQuery.data?.family)
  });
  const timezone = settingsQuery.data?.settings.timezone;
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!timezone) return;
    const refresh = () => setClock(new Date());
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [timezone]);
  const me = user
    ? (settingsQuery.data?.members.find((m) => m.id === user.id) ?? cachedAvatar)
    : null;

  useEffect(() => {
    setCachedAvatar(user ? readCachedAvatar(user.id) : null);
  }, [user?.id]);

  useEffect(() => {
    const mine = user
      ? settingsQuery.data?.members.find((m) => m.id === user.id)
      : null;
    if (mine && user) {
      const cached: CachedAvatar = {
        avatar_style: mine.avatar_style,
        avatar_seed: mine.avatar_seed
      };
      writeCachedAvatar(user.id, cached);
      setCachedAvatar(cached);
    }
  }, [settingsQuery.data, user]);

  const isPublicRoute =
    pathname === "/login" || pathname.startsWith("/s/");
  const isFamilyRoute =
    pathname === "/onboarding" || pathname.startsWith("/join/");

  useEffect(() => {
    if (!loading && !user && !isPublicRoute && !isFamilyRoute) {
      router.replace("/login");
    }
  }, [loading, user, isPublicRoute, isFamilyRoute, router]);

  useEffect(() => {
    if (!loading && user && !isPublicRoute && !isFamilyRoute) {
      if (familyQuery.data && familyQuery.data.family === null) {
        router.replace("/onboarding");
      }
    }
  }, [loading, user, isPublicRoute, isFamilyRoute, familyQuery.data, router]);

  if (isPublicRoute || isFamilyRoute) {
    return <>{children}</>;
  }

  if (user && (familyQuery.isLoadingError || settingsQuery.isLoadingError)) {
    return <p role="alert" className="p-6 text-error">{t("common.load_failed")}</p>;
  }

  if (loading || !timezone || !familyQuery.data?.family) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const today = getHouseholdDate(timezone, clock);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(clock));
  const wide = pathname.startsWith("/menu/") || pathname.startsWith("/recipes") || pathname === "/capture";
  const navItems = [
    { href: "/", label: t("nav.today"), icon: Home },
    { href: `/menu/${today}`, label: t("nav.menu"), icon: CalendarDays },
    { href: "/capture", label: t("nav.capture"), icon: PlusCircle },
    { href: "/recipes", label: t("nav.recipes"), icon: BookOpen },
    { href: "/log", label: t("nav.log"), icon: PenSquare },
    { href: "/review", label: t("nav.review"), icon: ChartNoAxesColumn, secondary: true },
    { href: "/assistant", label: t("nav.assistant"), icon: Sparkles, secondary: true }
  ];
  const active = (href: string) => pathname.split("/")[1] === href.split("/")[1];
  const inSettings = pathname === "/settings";

  return (
    <div className="min-h-dvh flex flex-col pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0 print:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-box focus:bg-base-100 focus:p-3">
        {t("nav.skip")}
      </a>
      <header
        className="sticky top-0 z-30 flex items-center gap-1 border-b border-base-300 bg-base-100 px-3 py-2 sm:px-6 lg:justify-between short:static print:hidden"
      >
        <Link href="/" className="flex min-h-11 shrink-0 items-center gap-2 text-sm font-bold tracking-tight sm:text-lg">
          <img src="/pizza.svg" alt="" className="size-5 sm:size-6" />
          menutoday
        </Link>
        <nav className="ml-auto flex gap-1 lg:ml-0" aria-label={t("nav.primary")}>
          {navItems.map(({ href, label, icon: Icon, secondary }) => (
            <Link
              key={href}
              href={href}
              aria-current={active(href) ? "page" : undefined}
              className={`btn btn-sm min-h-11 rounded-full max-sm:flex-col max-sm:gap-0 max-sm:rounded-xl max-sm:px-1
                ${active(href) ? "btn-secondary font-semibold" : "btn-ghost"} ${secondary ? "" : "hidden lg:inline-flex"}`}
            >
              <Icon className="size-5 lg:hidden" />
              <span className="whitespace-nowrap max-sm:text-xs">{label}</span>
            </Link>
          ))}
        </nav>
        <details
          key={pathname}
          ref={account}
          className="dropdown dropdown-end"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}
          onBlur={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
        >
          <summary
            className={`btn btn-sm rounded-full min-h-11 max-sm:size-11 max-sm:p-0 ${inSettings ? "btn-secondary" : "btn-ghost"}`}
            aria-label={`${user.name} · ${t("nav.settings")} · ${t("nav.more")}`}
          >
            <MemberAvatar
              memberId={user.id}
              avatarStyle={me?.avatar_style}
              avatarSeed={me?.avatar_seed}
              className="h-7 w-7"
            />
            <span className="hidden sm:block max-w-28 truncate">{user.name}</span>
            <ChevronDown className="hidden sm:block size-4" />
          </summary>
          <ul className="dropdown-content menu bg-base-100 rounded-box z-40 w-48 p-2 border border-base-300">
            <li>
              <Link
                href="/settings"
                aria-current={inSettings ? "page" : undefined}
                className={`min-h-11 content-center ${inSettings ? "menu-active" : ""}`}
                onNavigate={() => {
                  if (account.current) account.current.open = false;
                }}
              >
                {t("nav.settings")}
              </Link>
            </li>
            <li>
              <button type="button" className="min-h-11 content-center" onClick={() => void signOut()}>
                {t("nav.sign_out")}
              </button>
            </li>
          </ul>
        </details>
      </header>

      <nav
        className="dock z-20 compact-dock:h-[calc(3rem+env(safe-area-inset-bottom))] compact-dock:pt-0 lg:hidden print:hidden"
        aria-label={t("app.app_short_name")}
      >
        {navItems.filter((item) => !item.secondary).map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
            className={`max-w-none text-xs compact-dock:mb-0 compact-dock:flex-row compact-dock:gap-1.5
              ${active(href) ? "dock-active text-primary font-semibold" : ""}`}>
            <Icon className="size-5" />
            <span>{label}</span>
          </Link>
        ))}
      </nav>

      <main id="main" tabIndex={-1} className={`flex-1 w-full mx-auto px-4 py-6 ${wide ? "max-w-7xl" : "max-w-5xl"} print:p-0`}>
        <HouseholdClock.Provider value={{ date: today, hour }}>{children}</HouseholdClock.Provider>
      </main>
    </div>
  );
}
