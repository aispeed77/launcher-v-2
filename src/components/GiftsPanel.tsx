import { useEffect, useState } from 'react';
import { Check, Gift, Send, Wallet, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKsh } from '../../shared/types.ts';
import type {
  AcceptedFriendSummary,
  GameGiftRecord,
  GameRecord,
} from '../../shared/types.ts';
import {
  fetchOrInitWallet,
  getEffectivePriceUsd,
  respondToGameGift,
  sendGameGift,
} from '../lib/store.ts';

interface GiftsPanelProps {
  user: User;
  friends: AcceptedFriendSummary[];
  games: GameRecord[];
  gifts: GameGiftRecord[];
  initialRecipientUid?: string;
  initialGameId?: string;
  onRefreshGifts: () => Promise<void>;
  onLibraryChanged?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

export function GiftsPanel({
  user,
  friends,
  games,
  gifts,
  initialRecipientUid,
  initialGameId,
  onRefreshGifts,
  onLibraryChanged,
  onNotify,
}: GiftsPanelProps) {
  const [recipientUid, setRecipientUid] = useState(initialRecipientUid || friends[0]?.uid || '');
  const [gameId, setGameId] = useState(initialGameId || games[0]?.id || '');
  const [message, setMessage] = useState('');
  const [walletUsd, setWalletUsd] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [busyGiftId, setBusyGiftId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialRecipientUid) setRecipientUid(initialRecipientUid);
    else if (!recipientUid && friends[0]?.uid) setRecipientUid(friends[0].uid);
  }, [initialRecipientUid, friends, recipientUid]);

  useEffect(() => {
    if (initialGameId) setGameId(initialGameId);
    else if (!gameId && games[0]?.id) setGameId(games[0].id);
  }, [initialGameId, games, gameId]);

  useEffect(() => {
    fetchOrInitWallet(user)
      .then((w) => setWalletUsd(w.balanceUsd))
      .catch(() => setWalletUsd(null));
  }, [user]);

  const selectedGame = games.find((g) => g.id === gameId) || null;
  const priceUsd = selectedGame ? getEffectivePriceUsd(selectedGame, 0) : 0;
  const receivedGifts = gifts.filter((g) => g.toUid === user.uid);
  const sentGifts = gifts.filter((g) => g.fromUid === user.uid);
  const insufficient = priceUsd > 0 && walletUsd !== null && walletUsd < priceUsd;

  async function handleSendGift(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    const friend = friends.find((f) => f.uid === recipientUid);
    if (!friend) {
      setError('Select a friend to send this gift to.');
      return;
    }
    if (!selectedGame) {
      setError('Choose a game to gift.');
      return;
    }
    setSending(true);
    try {
      const res = await sendGameGift(user, friend, selectedGame, message);
      setMessage('');
      if (res.amountUsd > 0) {
        setWalletUsd((prev) =>
          prev === null ? null : Math.max(0, Number((prev - res.amountUsd).toFixed(2)))
        );
      }
      const msg =
        res.amountUsd > 0
          ? `Sent ${selectedGame.title} to ${friend.displayName} (${formatKsh(res.amountUsd)}).`
          : `Sent ${selectedGame.title} as a gift to ${friend.displayName}!`;
      setNotice(msg);
      onNotify?.(msg);
      await onRefreshGifts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send gift.');
    } finally {
      setSending(false);
    }
  }

  async function handleRespond(gift: GameGiftRecord, status: 'accepted' | 'declined') {
    setBusyGiftId(gift.id);
    setNotice('');
    setError('');
    try {
      await respondToGameGift(user, gift, status);
      const msg =
        status === 'accepted'
          ? `Accepted ${gift.gameTitle}! Added to your library.`
          : `Declined gift: ${gift.gameTitle}.`;
      setNotice(msg);
      onNotify?.(msg);
      await onRefreshGifts();
      if (status === 'accepted') {
        await onLibraryChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to respond to gift.');
    } finally {
      setBusyGiftId(null);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="lg:col-span-5">
        <form onSubmit={handleSendGift} className="space-y-4 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <div className="flex items-center gap-2">
            <Gift className="h-4 w-4 text-[#B8FF2C]" />
            <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">Send a Game Gift</h3>
          </div>
          <p className="text-xs text-[#98A2B3]">
            Surprise a friend with a game straight to their EXALT library.
          </p>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#98A2B3]">Friend</label>
            <select
              value={recipientUid}
              onChange={(e) => setRecipientUid(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            >
              {friends.length === 0 ? (
                <option value="">Add a friend first...</option>
              ) : (
                friends.map((f) => (
                  <option key={f.uid} value={f.uid}>
                    {f.displayName}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#98A2B3]">Game</label>
            <select
              value={gameId}
              onChange={(e) => setGameId(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            >
              {games.map((g) => {
                const p = getEffectivePriceUsd(g, 0);
                return (
                  <option key={g.id} value={g.id}>
                    {g.title} · {p > 0 ? formatKsh(p) : 'Free'}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#98A2B3]">Gift note (optional)</label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
              maxLength={240}
              placeholder="Enjoy this one! Let's play tonight."
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#090B0E] px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#98A2B3]">
              <Wallet className="h-3.5 w-3.5 text-[#B8FF2C]" />
              <span>Wallet balance</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-[#F1F3F5]">
              {walletUsd === null ? '...' : formatKsh(walletUsd)}
            </span>
          </div>

          {notice && (
            <p className="rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-3 py-2 text-xs text-[#E4E7EC]">
              {notice}
            </p>
          )}
          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={sending || friends.length === 0 || !selectedGame || insufficient}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {sending
                ? 'Sending gift...'
                : insufficient
                  ? `Insufficient balance (${formatKsh(priceUsd)})`
                  : priceUsd > 0
                    ? `Send Gift (${formatKsh(priceUsd)})`
                    : 'Send Free Gift'}
            </span>
          </button>
        </form>
      </section>

      <div className="space-y-6 lg:col-span-7">
        <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">Received Gifts</h3>
          {receivedGifts.length === 0 ? (
            <p className="mt-3 text-xs text-[#667085]">No gifts received yet.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {receivedGifts.map((gift) => (
                <div
                  key={gift.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#090B0E] p-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#F1F3F5]">{gift.gameTitle}</p>
                    <p className="text-xs text-[#98A2B3]">From {gift.fromName}</p>
                    {gift.message && (
                      <p className="mt-1 text-xs italic text-[#D0D5DD]">&ldquo;{gift.message}&rdquo;</p>
                    )}
                  </div>
                  {gift.status === 'pending' ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={busyGiftId === gift.id}
                        onClick={() => void handleRespond(gift, 'accepted')}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#B8FF2C] px-3 py-1.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Accept to Library
                      </button>
                      <button
                        type="button"
                        disabled={busyGiftId === gift.id}
                        onClick={() => void handleRespond(gift, 'declined')}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-[#98A2B3] hover:text-white disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        Decline
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs capitalize text-[#98A2B3]">{gift.status}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">Sent Gifts</h3>
          {sentGifts.length === 0 ? (
            <p className="mt-3 text-xs text-[#667085]">You haven&apos;t sent any gifts yet.</p>
          ) : (
            <div className="mt-3 divide-y divide-white/[0.06] text-xs">
              {sentGifts.map((gift) => (
                <div key={gift.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F1F3F5]">{gift.gameTitle}</p>
                    <p className="text-[11px] text-[#667085]">
                      To {gift.toName}
                      {gift.amountUsd > 0 ? ` · ${formatKsh(gift.amountUsd)}` : ' · Free'}
                    </p>
                  </div>
                  <span className="shrink-0 capitalize text-[#98A2B3]">{gift.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
