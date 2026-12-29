import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Gamepad2, Gift, Home, MessageCircle, ShieldCheck, UserPlus, Sparkles, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { NotificationRecord } from '../../shared/types.ts';
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  respondToFriendRequest,
  respondToGameInvite,
} from '../lib/store.ts';

interface NotificationsMenuProps {
  user: User;
  onSelectGame?: (gameId: string) => void;
  onOpenCommunity?: () => void;
}

export function NotificationsMenu({ user, onSelectGame, onOpenCommunity }: NotificationsMenuProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = items.filter((n) => !n.read).length;

  async function refresh() {
    setLoading(true);
    try {
      const data = await fetchNotifications(user.uid);
      setItems(data);
    } catch {
      // Keep current list on transient fetch error
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  async function handleRead(n: NotificationRecord) {
    if (!n.read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      await markNotificationRead(n.id).catch(() => undefined);
    }
    if (n.gameId && onSelectGame && n.type !== 'game_gift') {
      onSelectGame(n.gameId);
      setOpen(false);
    } else if (
      (n.type === 'game_invite' ||
        n.type === 'friend_request' ||
        n.type === 'chat_message' ||
        n.type === 'game_gift' ||
        n.type === 'family_invite') &&
      onOpenCommunity
    ) {
      onOpenCommunity();
      setOpen(false);
    }
  }

  async function handleMarkAll() {
    const unreadIds = items.filter((x) => !x.read).map((x) => x.id);
    if (!unreadIds.length) return;
    setItems((prev) => prev.map((x) => ({ ...x, read: true })));
    await markAllNotificationsRead(unreadIds);
  }

  async function handleInviteAction(n: NotificationRecord, status: 'accepted' | 'declined') {
    if (!n.refId) return;
    setBusyId(n.id);
    try {
      if (n.type === 'game_invite') await respondToGameInvite(n.refId, status);
      if (n.type === 'friend_request') await respondToFriendRequest(user, n.refId, status);
      await markNotificationRead(n.id).catch(() => undefined);
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    } finally {
      setBusyId(null);
    }
  }

  function renderIcon(type: NotificationRecord['type']) {
    if (type === 'game_invite') return <Gamepad2 className="h-4 w-4 text-[#B8FF2C]" />;
    if (type === 'friend_request') return <UserPlus className="h-4 w-4 text-[#5CE1E6]" />;
    if (type === 'chat_message') return <MessageCircle className="h-4 w-4 text-[#5CE1E6]" />;
    if (type === 'game_gift') return <Gift className="h-4 w-4 text-[#B8FF2C]" />;
    if (type === 'family_invite') return <Home className="h-4 w-4 text-amber-300" />;
    if (type === 'dev_approved' || type === 'game_approved') return <ShieldCheck className="h-4 w-4 text-[#B8FF2C]" />;
    return <Sparkles className="h-4 w-4 text-amber-300" />;
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh();
        }}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#14171D] text-slate-300 transition hover:border-[#B8FF2C]/40 hover:text-white"
        aria-label="Notifications"
        title="Notifications"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#B8FF2C] px-1 text-[10px] font-bold text-[#0B0D10]">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-50 w-80 sm:w-96 overflow-hidden rounded-xl border border-white/12 bg-[#11141A] shadow-2xl shadow-black/70">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">Notifications</span>
              {unreadCount > 0 && (
                <span className="text-[11px] font-mono text-[#B8FF2C]">{unreadCount} new</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAll()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="Close notifications"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-white/5">
            {loading && items.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">Checking notifications...</div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                No notifications yet. Game invites, friend requests, and approved studio updates appear here.
              </div>
            ) : (
              items.map((n) => (
                <div
                  key={n.id}
                  className={`px-4 py-3 transition hover:bg-white/[0.04] ${
                    n.read ? '' : 'border-l-2 border-[#B8FF2C] bg-[#B8FF2C]/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleRead(n)}
                    className="flex w-full items-start gap-3 text-left"
                  >
                    <div className="mt-0.5 rounded-lg bg-white/5 p-2">{renderIcon(n.type)}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-white">{n.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-300">{n.body}</p>
                      <p className="mt-1 text-[10px] font-mono text-slate-500">
                        {n.fromName || 'EXALT'}
                        {n.createdAt ? ` · ${new Date(n.createdAt).toLocaleDateString()}` : ''}
                      </p>
                    </div>
                  </button>

                  {(n.type === 'game_invite' || n.type === 'friend_request') && n.refId && !n.read && (
                    <div className="mt-2.5 flex items-center gap-2 pl-11">
                      <button
                        type="button"
                        disabled={busyId === n.id}
                        onClick={() => void handleInviteAction(n, 'accepted')}
                        className="rounded-md bg-[#B8FF2C] px-2.5 py-1 text-[11px] font-bold text-[#0B0D10] hover:bg-[#ccff63] disabled:opacity-50"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={busyId === n.id}
                        onClick={() => void handleInviteAction(n, 'declined')}
                        className="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:bg-white/10 disabled:opacity-50"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
