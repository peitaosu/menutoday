"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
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
import { getApiFamiliesMe, getApiSettings } from "@menu-today/api-client";
import type { AvatarStyle } from "@menu-today/domain/schemas";

export function getTodayLocalDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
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

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    enabled: Boolean(user),
    queryFn: async () => {
      const res = await getApiSettings();
      return res.data ?? null;
    }
  });
  const familyQuery = useQuery({
    queryKey: ["family"],
    enabled: Boolean(user),
    queryFn: async () => {
      const res = await getApiFamiliesMe();
      return res.data ?? null;
    }
  });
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

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const today = getTodayLocalDate();
  const navItems = [
    { href: "/", label: t("nav.today"), icon: Home },
    { href: `/menu/${today}`, label: t("nav.menu"), icon: CalendarDays },
    { href: "/recipes", label: t("nav.recipes"), icon: BookOpen },
    { href: "/log", label: t("nav.log"), icon: PenSquare },
    { href: "/capture", label: t("nav.capture"), icon: PlusCircle },
    { href: "/review", label: t("nav.review"), icon: CalendarDays },
    { href: "/assistant", label: t("nav.assistant"), icon: Sparkles }
  ];

  const mobileTabs: {
    href: string;
    label: string;
    icon: typeof Home;
    center?: boolean;
  }[] = [
    { href: "/", label: t("nav.home"), icon: Home },
    { href: `/menu/${today}`, label: t("nav.menu"), icon: CalendarDays },
    { href: "/capture", label: t("nav.capture"), icon: PlusCircle, center: true },
    { href: "/review", label: t("nav.review"), icon: CalendarDays },
    { href: "/assistant", label: t("nav.assistant"), icon: Sparkles }
  ];

  return (
    <div className="min-h-screen flex flex-col pb-20 md:pb-0">
      <header className="navbar bg-base-100 border-b border-base-300 sticky top-0 z-30 hidden md:flex px-6 py-3">
        <div className="navbar-start">
          <Link href="/" className="flex items-center gap-2 font-bold text-lg tracking-tight">
            <img src="/pizza.svg" alt="" className="w-6 h-6" />
            menutoday
          </Link>
        </div>
        <nav className="navbar-center flex items-center gap-1">
          {navItems.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href.split("/").slice(0, 2).join("/"));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`btn btn-sm btn-ghost rounded-full ${
                  active ? "bg-secondary text-secondary-content font-semibold" : ""
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="navbar-end gap-2 text-sm">
          <div className="dropdown dropdown-end">
            <div tabIndex={0} role="button" className="btn btn-ghost btn-sm rounded-full gap-2">
              <MemberAvatar
                memberId={user.id}
                avatarStyle={me?.avatar_style}
                avatarSeed={me?.avatar_seed}
                className="h-7 w-7"
              />
              <span className="opacity-70">{user.name}</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-50" />
            </div>
            <ul
              tabIndex={0}
              className="dropdown-content menu bg-base-100 rounded-box z-40 w-40 p-2 shadow-lg border border-base-300"
            >
              <li>
                <Link href="/settings">{t("nav.settings")}</Link>
              </li>
              <li>
                <button type="button" onClick={() => void signOut()}>
                  {t("nav.sign_out")}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </header>

      <header className="navbar bg-base-100 border-b border-base-300 sticky top-0 z-30 md:hidden flex justify-between px-4 py-2">
        <Link href="/" className="flex items-center gap-2 font-bold tracking-tight">
          <img src="/pizza.svg" alt="" className="w-5 h-5" />
          menutoday
        </Link>
        <div className="flex items-center gap-1">
          <Link
            href="/recipes"
            aria-label={t("nav.recipes")}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <BookOpen className="w-5 h-5" />
          </Link>
          <div className="dropdown dropdown-end">
          <div tabIndex={0} role="button" className="btn btn-ghost btn-sm btn-circle">
            <MemberAvatar
              memberId={user.id}
              avatarStyle={me?.avatar_style}
              avatarSeed={me?.avatar_seed}
              className="h-7 w-7"
            />
          </div>
          <ul
            tabIndex={0}
            className="dropdown-content menu bg-base-100 rounded-box z-40 w-40 p-2 shadow-lg border border-base-300"
          >
            <li>
              <Link href="/settings">{t("nav.settings")}</Link>
            </li>
            <li>
              <button type="button" onClick={() => void signOut()}>
                {t("nav.sign_out")}
              </button>
            </li>
          </ul>
        </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-6">
        {children}
      </main>

      <nav className="dock md:hidden">
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const active =
            tab.href === "/"
              ? pathname === "/"
              : pathname.startsWith(tab.href.split("/").slice(0, 2).join("/"));
          if (tab.center) {
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-label={tab.label}
                className="flex flex-col items-center gap-1 -mt-8"
              >
                <span className="btn btn-lg btn-primary btn-circle shadow-lg border-4 border-base-100">
                  <Icon className="w-7 h-7" />
                </span>
                <span className={`text-xs ${active ? "text-primary font-semibold" : "opacity-65"}`}>
                  {tab.label}
                </span>
              </Link>
            );
          }
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`text-xs ${
                active ? "dock-active text-primary font-semibold" : "opacity-65"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
