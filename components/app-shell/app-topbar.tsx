"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bell,
  ChevronDown,
  Gauge,
  Loader2,
  Menu,
  Search,
  Plus,
  LogOut,
  Sparkles,
  User,
  Settings,
  UserPlus,
  MessageSquareText,
  ListTodo,
  CalendarClock,
  ShieldAlert,
  Trash2,
  CheckCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./user-avatar";
import { AvatarViewer } from "./avatar-viewer";
import type { SignOutScope } from "./sign-out-dialog";
import { signOutAndRedirect } from "@/lib/auth/sign-out-client";
import { AVATAR_CHANGED_EVENT, type AvatarChangedDetail } from "@/lib/profile-events";
import type { AppShellUser } from "./app-shell";
import { useNotifications } from "@/hooks/use-notifications";
import { useNewMailPopup } from "@/hooks/use-new-mail-popup";

function relativeTime(date: Date) {
  let value = Math.round((date.getTime() - Date.now()) / 1000);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [[60, "second"], [60, "minute"], [24, "hour"], [7, "day"], [4.35, "week"], [12, "month"], [Number.POSITIVE_INFINITY, "year"]];
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [threshold, unit] of units) {
    if (Math.abs(value) < threshold) return formatter.format(Math.round(value), unit);
    value /= threshold;
  }
  return "just now";
}

function notificationIcon(type: string) {
  if (type.startsWith("lead.")) return UserPlus;
  if (type.startsWith("message.")) return MessageSquareText;
  if (type.startsWith("task.")) return ListTodo;
  if (type.startsWith("meeting.")) return CalendarClock;
  if (type.startsWith("security.")) return ShieldAlert;
  return Bell;
}

/** Initials for the avatar, e.g. "Ada Byron Lovelace" -> "AL". */
function initialsOf(name: string | null, email: string | null) {
  const source = name?.trim();
  if (source) {
    const parts = source.split(/\s+/);
    const first = parts[0]?.[0] ?? "";
    const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
    return (first + last).toUpperCase();
  }

  return email?.[0]?.toUpperCase() ?? "";
}

export function AppTopbar({
  onMenuClick,
  user,
}: {
  onMenuClick: () => void;
  user?: AppShellUser;
}) {
  const router = useRouter();
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationFeed = useNotifications();
  useNewMailPopup();
  const [viewerOpen, setViewerOpen] = useState(false);

  // Falls back to the email local-part, then a neutral label, so the topbar
  // never renders an identity the session does not actually have.
  const displayName = user?.name?.trim() || user?.email?.split("@")[0] || "Account";
  const initials = initialsOf(user?.name ?? null, user?.email ?? null);

  /**
   * The avatar is the one piece of identity that changes without a navigation,
   * so it is held in state seeded from the server-rendered prop. The Profile
   * page's photo upload broadcasts AVATAR_CHANGED_EVENT and both avatars here
   * update in place — no reload, no refetch.
   */
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl ?? null);

  // Re-seed when the server sends a new value (a fresh load, or a navigation
  // that re-renders the layout), so the prop stays authoritative.
  useEffect(() => {
    setAvatarUrl(user?.avatarUrl ?? null);
  }, [user?.avatarUrl]);

  useEffect(() => {
    const onAvatarChanged = (event: Event) => {
      setAvatarUrl((event as CustomEvent<AvatarChangedDetail>).detail ?? null);
    };

    window.addEventListener(AVATAR_CHANGED_EVENT, onAvatarChanged);
    return () => window.removeEventListener(AVATAR_CHANGED_EVENT, onAvatarChanged);
  }, []);

  const submitSearch = () => {
    const query = searchValue.trim();
    if (!query) return;
    // Companies section listens for this when already mounted; the ?q= param
    // covers the case where the search triggers a navigation to the page.
    router.push(`/app/companies?q=${encodeURIComponent(query)}`);
    window.dispatchEvent(new CustomEvent("pcx:company-search", { detail: query }));
  };

  // No confirmation step: this menu item signs out on the spot. The state is
  // only there to keep the click from firing twice and to report a failure —
  // the modal that used to ask first is gone. "Sign out from all devices" is
  // the destructive one, and it still confirms, over in Settings › Security.
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  /**
   * Runs the sign-out.
   *
   * `scope` is the only thing that varies — "local" here, since the topbar's
   * item signs out this device only: the route revokes the Supabase
   * session at that scope ("local" = this browser, "global" = every device) and
   * expires this browser's auth cookies either way. It always returns 200 and
   * always clears cookies, even when the Supabase call failed.
   *
   * Errors are re-thrown rather than swallowed so the caller below can show
   * them in the menu and let the user try again, instead of redirecting
   * regardless: a fetch that never reached the server also never cleared the
   * cookies, so redirecting would have claimed a sign-out that did not happen.
   * The cookies are httpOnly and cannot be cleared from here, so the client has
   * no way to end the session on its own.
   *
   * The request, the destination and that error contract all live in
   * signOutAndRedirect now, so this menu, Settings and the workspace switcher
   * cannot drift apart again.
   */
  const handleSignOut = async (scope: SignOutScope) => {
    await signOutAndRedirect(scope);
  };

  /**
   * The menu item's click handler. The menu stays open for the round trip so
   * the spinner — and a failure, if it comes to that — has somewhere to show;
   * on success the redirect unmounts the whole shell anyway.
   */
  const onSignOutClick = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);

    try {
      await handleSignOut("local");
      // Deliberately no setSigningOut(false) on success: we are navigating
      // away, and clearing it first would flash the idle item back for a frame.
    } catch (cause) {
      setSignOutError(
        cause instanceof Error && cause.message
          ? cause.message
          : "We could not sign you out just now. Please try again."
      );
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white dark:border-white/[0.04] dark:bg-[#0E1321] px-4 md:px-6">
      <div className="flex items-center flex-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={onMenuClick}
          className="md:hidden"
        >
          <Menu className="size-5" />
        </Button>

        {/* Search */}
        <div className="relative hidden sm:flex items-center mr-auto w-full max-w-[400px]">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-slate-500 z-10" />
          <input
            type="text"
            value={searchValue}
            onChange={(event) => setSearchValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
            placeholder="Search events, companies, people, deals..."
            className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50 dark:border-white/[0.08] dark:bg-[#141A2D] pl-10 pr-4 text-sm text-slate-900 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500/50 focus:outline-none focus:ring-1 focus:ring-indigo-500/50 transition-all shadow-inner"
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
          />
        </div>
      </div>

      <div className="flex items-center gap-3 ml-auto">
        {/* Quick add with Dropdown (+ New) */}
        <div className="relative hidden sm:block">
          <button 
            type="button"
            onClick={() => setNewMenuOpen(!newMenuOpen)}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 text-sm font-semibold text-white shadow-md shadow-indigo-500/20 hover:bg-indigo-400 transition-colors"
          >
            <Plus className="size-4" /> New
          </button>

          {newMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setNewMenuOpen(false)} />
              <div className="absolute right-0 top-11 z-50 w-40 rounded-xl border border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#0E1321] p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-200">
                {['Lead', 'Company', 'Event', 'Deal', 'Sequence'].map((item) => (
                  <button
                    key={item}
                    className="flex w-full items-center rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.04] dark:hover:text-white transition-colors"
                    onClick={() => setNewMenuOpen(false)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Notifications */}
        <div className="relative mx-1">
          {notificationFeed.popup && (
            <div role="status" aria-live="polite" className="fixed inset-x-3 top-20 z-[70] flex gap-3 rounded-xl border border-indigo-200 bg-white p-4 shadow-xl dark:border-indigo-500/30 dark:bg-[#111B2E] sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-80">
              <Bell className="mt-0.5 size-5 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => {
                const item = notificationFeed.popup;
                if (!item) return;
                notificationFeed.dismissPopup();
                void notificationFeed.markRead(item.id);
                if (item.href?.startsWith('/') && !item.href.startsWith('//')) {
                  setNotificationsOpen(false); router.push(item.href);
                } else setNotificationsOpen(true);
              }}>
                <span className="block break-words text-sm font-semibold text-slate-900 dark:text-white">{notificationFeed.popup.title}</span>
                {notificationFeed.popup.description && <span className="mt-1 block line-clamp-3 text-xs text-slate-500 dark:text-slate-400">{notificationFeed.popup.description}</span>}
                <span className="mt-2 block text-xs font-medium text-indigo-600 dark:text-indigo-300">View notification</span>
              </button>
              <button type="button" aria-label="Dismiss notification popup" onClick={notificationFeed.dismissPopup} className="self-start rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10"><X className="size-4" /></button>
            </div>
          )}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={notificationsOpen}
            aria-controls="topbar-notifications"
            onClick={() => setNotificationsOpen((open) => !open)}
            className="flex size-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-slate-200 transition-colors"
            aria-label={`Notifications${notificationFeed.feed.unreadCount ? `, ${notificationFeed.feed.unreadCount} unread` : ""}`}
          >
            <Bell className="size-4.5" />
            {notificationFeed.feed.unreadCount > 0 && <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-4 text-white" aria-hidden="true">{notificationFeed.feed.unreadCount > 99 ? "99+" : notificationFeed.feed.unreadCount}</span>}
          </button>
          {notificationsOpen && (
            <>
              <button
                type="button"
                aria-label="Close notifications"
                onClick={() => setNotificationsOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <section
                id="topbar-notifications"
                role="dialog"
                aria-label="Notifications"
                className="absolute right-0 top-11 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-white/[0.08] dark:bg-[#0E1321]"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-white/[0.08]">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Notifications</h2>
                  <div className="flex items-center gap-3">
                    {notificationFeed.feed.unreadCount > 0 && <button type="button" onClick={() => void notificationFeed.markAllRead()} className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-300"><CheckCheck className="size-3.5" />Mark all read</button>}
                    <button type="button" onClick={() => void notificationFeed.refresh()} className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white">Refresh</button>
                  </div>
                </div>
                <div className="mt-2 flex justify-end">
                  <button type="button" disabled={notificationFeed.mutating || notificationFeed.loading || !notificationFeed.feed.notifications.length}
                    onClick={() => { if (window.confirm('Clear all your notifications in this workspace?')) void notificationFeed.clearAll(); }}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-300 dark:hover:bg-rose-500/10">
                    <Trash2 className="size-3.5" />{notificationFeed.mutating ? 'Updating…' : 'Clear all'}
                  </button>
                </div>
                {notificationFeed.error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{notificationFeed.error}</p>}
                {notificationFeed.loading ? <div className="space-y-3 py-6" aria-label="Loading notifications"><div className="h-4 animate-pulse rounded bg-slate-100 dark:bg-white/[0.06]" /><div className="h-4 w-3/4 animate-pulse rounded bg-slate-100 dark:bg-white/[0.06]" /></div> : notificationFeed.feed.notifications.length === 0 ? <div className="py-7 text-center"><Bell className="mx-auto mb-2 size-5 text-slate-400 dark:text-slate-500" aria-hidden="true" /><p className="text-sm font-medium text-slate-700 dark:text-slate-200">No notifications yet</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">New CRM activity will appear here.</p></div> : <ul className="mt-2 max-h-[min(65vh,28rem)] divide-y divide-slate-100 overflow-y-auto dark:divide-white/[0.06]">{notificationFeed.feed.notifications.map((item) => { const Icon = notificationIcon(item.type); return <li key={item.id} className={`flex items-start gap-2 rounded-lg px-2 py-2.5 ${item.readAt ? "" : "bg-indigo-50/70 dark:bg-indigo-500/[0.06]"}`}><button type="button" onClick={() => { if (!item.readAt) void notificationFeed.markRead(item.id); setNotificationsOpen(false); if (item.href?.startsWith("/") && !item.href.startsWith("//")) router.push(item.href); }} className="flex min-w-0 flex-1 items-start gap-2.5 text-left"><span className="mt-0.5 rounded-lg bg-white p-2 text-indigo-600 shadow-sm dark:bg-[#141A2D] dark:text-indigo-300"><Icon className="size-4" aria-hidden="true" /></span><span className="min-w-0 flex-1"><span className="block text-sm font-medium text-slate-800 dark:text-slate-100">{item.title}</span>{item.description && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{item.description}</span>}<span className="mt-1 block text-[10px] text-slate-400 dark:text-slate-500" title={new Date(item.createdAt).toLocaleString()}>{relativeTime(new Date(item.createdAt))}</span></span></button><button type="button" onClick={() => void notificationFeed.deleteNotification(item.id)} aria-label="Delete notification" title="Delete" className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-rose-600 dark:hover:bg-white/[0.08]"><Trash2 className="size-3.5" /></button></li>; })}</ul>}
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                    router.push("/app/settings/notifications");
                  }}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-white/[0.08] dark:text-slate-200 dark:hover:bg-white/[0.04]"
                >
                  Notification settings
                </button>
              </section>
            </>
          )}
        </div>

        {/* ThemeToggle is kept from custom component but enclosed visually */}
        <div className="hidden sm:block">
          <ThemeToggle />
        </div>

        {/* User menu */}
        <div className="relative ml-1">
          {/*
              Two controls sharing one pill, not one button doing two things:
              the photo opens the image viewer, the name opens the menu. They
              have to be siblings because a <button> cannot legally nest inside
              another <button> — the browser drops the inner one.
          */}
          <div className="flex max-w-[260px] items-center rounded-full border border-slate-200 bg-slate-50 p-1 pr-1 dark:border-white/[0.04] dark:bg-[#141A2D]">
            <button
              type="button"
              onClick={() => setViewerOpen(true)}
              title="View profile image"
              aria-label="View profile image"
              className="rounded-full transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60"
            >
              <UserAvatar src={avatarUrl} initials={initials} size={36} />
            </button>

            <button
              type="button"
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              aria-haspopup="menu"
              aria-expanded={userMenuOpen}
              className="flex min-w-0 items-center gap-1 rounded-full px-2 py-1.5 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 dark:hover:bg-white/[0.06]"
            >
              {/*
                  truncate + min-w-0 so a long name ("Reddappa gari
                  manjunatha") shortens instead of pushing the header controls
                  out of line. Hidden below sm, where the chevron alone opens
                  the menu and the avatar stays visible.
              */}
              <span className="hidden min-w-0 truncate text-sm font-medium text-slate-700 sm:block dark:text-slate-200">
                {displayName}
              </span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-slate-500 transition-transform dark:text-slate-400",
                  userMenuOpen && "rotate-180"
                )}
                aria-hidden="true"
              />
            </button>
          </div>

          {userMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setUserMenuOpen(false)}
              />
              {/* w-64 rather than w-56: the identity block is now centred
                  around a 64px photo, and an email still needs to fit. */}
              <div
                role="menu"
                aria-label="User menu"
                className="absolute right-0 top-12 z-50 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-200 dark:border-white/[0.08] dark:bg-[#0E1321]"
              >
                {/* Signed-in identity: the same photo and name as the trigger,
                    plus the email, which appears nowhere else in the shell.
                    The photo opens the viewer, as it does on the trigger. */}
                <div className="flex flex-col items-center gap-2 px-3 py-3">
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setViewerOpen(true);
                    }}
                    title="View profile image"
                    aria-label="View profile image"
                    className="rounded-full transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60"
                  >
                    <UserAvatar src={avatarUrl} initials={initials} size={64} />
                  </button>
                  <div className="w-full text-center">
                    <p className="break-words text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {displayName}
                    </p>
                    {user?.email ? (
                      <p className="truncate text-[12px] text-slate-500" title={user.email}>
                        {user.email}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="my-1 border-t border-slate-200 dark:border-white/[0.04]" />

                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.04] dark:hover:text-white"
                  onClick={() => {
                    setUserMenuOpen(false);
                    router.push("/app/profile");
                  }}
                >
                  <User className="size-3.5" /> Profile
                </button>
                {/* Upgrade Plan and Credit Usage sit directly under Profile:
                    both are account-level views of the signed-in user's
                    workspace, and both are reached only from here. */}
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.04] dark:hover:text-white"
                  onClick={() => {
                    setUserMenuOpen(false);
                    router.push("/app/upgrade-plan");
                  }}
                >
                  <Sparkles className="size-3.5" /> Upgrade Plan
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.04] dark:hover:text-white"
                  onClick={() => {
                    setUserMenuOpen(false);
                    router.push("/app/credit-usage");
                  }}
                >
                  <Gauge className="size-3.5" /> Credit Usage
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.04] dark:hover:text-white"
                  onClick={() => {
                    setUserMenuOpen(false);
                    router.push("/app/settings");
                  }}
                >
                  <Settings className="size-3.5" /> Settings
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-white/[0.04]" />
                {/* The one sign-out in this menu, and it ends this device's
                    session only — no confirmation, it just signs out.
                    "Sign out from all devices" is the one that asks first, and
                    it lives in Settings › Security. */}
                <button
                  type="button"
                  role="menuitem"
                  onClick={onSignOutClick}
                  disabled={signingOut}
                  aria-busy={signingOut || undefined}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-500 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {signingOut ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin" /> Signing out…
                    </>
                  ) : (
                    <>
                      <LogOut className="size-3.5" /> Sign Out
                    </>
                  )}
                </button>

                {signOutError ? (
                  <p
                    role="alert"
                    className="flex items-start gap-1.5 px-3 pb-1 pt-0.5 text-[11px] font-medium text-red-600 dark:text-red-400"
                  >
                    <AlertCircle className="mt-px size-3 shrink-0" aria-hidden="true" />
                    <span>{signOutError}</span>
                  </p>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Portals to the body, so the header's stacking context and
          overflow cannot clip it. */}
      <AvatarViewer
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        src={avatarUrl}
        initials={initials}
        name={displayName}
      />
    </header>
  );
}
