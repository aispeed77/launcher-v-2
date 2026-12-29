import { useCallback, useEffect, useState } from 'react';
import { Wallet, Sparkles, Ticket, Trophy, Clock, Lock, CheckCircle2, ArrowDownLeft } from 'lucide-react';
import type { User } from 'firebase/auth';
import { PLATFORM_ACHIEVEMENTS, formatKsh } from '../../shared/types.ts';
import type {
  LibraryEntry,
  UserAchievementRecord,
  WalletRecord,
  WalletTransactionRecord,
} from '../../shared/types.ts';
import {
  fetchOrInitWallet,
  fetchUserAchievements,
  fetchWalletTransactions,
  redeemVoucher,
} from '../lib/store.ts';

interface WalletViewProps {
  user: User | null;
  library: LibraryEntry[];
  onRequireSignIn: () => void;
  onWalletUpdated?: () => void;
}

function formatPlaytime(totalMinutes: number): string {
  if (!totalMinutes || totalMinutes <= 0) return '0 min';
  if (totalMinutes < 60) return `${Math.round(totalMinutes)} min`;
  const hrs = totalMinutes / 60;
  return `${hrs.toFixed(1)} hrs`;
}

export function WalletView({ user, library, onRequireSignIn, onWalletUpdated }: WalletViewProps) {
  const [wallet, setWallet] = useState<WalletRecord | null>(null);
  const [txs, setTxs] = useState<WalletTransactionRecord[]>([]);
  const [achievements, setAchievements] = useState<UserAchievementRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [voucherCode, setVoucherCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState('');
  const [redeemError, setRedeemError] = useState('');

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [w, t, a] = await Promise.all([
        fetchOrInitWallet(user),
        fetchWalletTransactions(user.uid),
        fetchUserAchievements(user.uid),
      ]);
      setWallet(w);
      setTxs(t);
      setAchievements(a);
    } catch {
      // Non-fatal fallback
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleRedeem(e: React.FormEvent) {
    e.preventDefault();
    setRedeemMsg('');
    setRedeemError('');
    if (!user) {
      onRequireSignIn();
      return;
    }
    if (!voucherCode.trim()) return;
    setRedeeming(true);
    try {
      const res = await redeemVoucher(user, voucherCode);
      setVoucherCode('');
      const parts: string[] = [];
      if (res.walletAmountUsd > 0) parts.push(`${formatKsh(res.walletAmountUsd)} wallet credit`);
      if (res.pointsAmount > 0) parts.push(`${res.pointsAmount.toLocaleString()} EXALT points`);
      setRedeemMsg(`Redeemed ${res.code}: added ${parts.join(' and ')}.`);
      await loadAll();
      onWalletUpdated?.();
    } catch (err) {
      setRedeemError(err instanceof Error ? err.message : 'Unable to redeem voucher code.');
    } finally {
      setRedeeming(false);
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/[0.08] bg-[#111419] px-8 py-16 text-center">
        <Wallet className="mx-auto h-10 w-10 text-[#B8FF2C]" />
        <h1 className="font-display mt-4 text-3xl font-bold text-[#F1F3F5]">Wallet & Rewards</h1>
        <p className="mt-2 text-sm text-[#98A2B3]">
          View your EXALT wallet balance, redeem official voucher codes, track points, playtime, and unlocked achievements.
        </p>
        <button
          onClick={onRequireSignIn}
          className="mt-6 rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-sm font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
        >
          Sign in to view Wallet
        </button>
      </div>
    );
  }

  const totalMinutes = library.reduce((sum, item) => sum + (item.playtimeMinutes || 0), 0);
  const unlockedIds = new Set(achievements.map((a) => a.achievementId));
  const totalAchCount = PLATFORM_ACHIEVEMENTS.length;
  const achPct = Math.round((unlockedIds.size / totalAchCount) * 100);

  return (
    <div className="space-y-10 pb-20">
      <div className="flex flex-col justify-between gap-3 border-b border-white/[0.08] pb-6 md:flex-row md:items-end">
        <div>
          <p className="text-xs font-medium text-[#B8FF2C]">EXALT Account Economy</p>
          <h1 className="font-display mt-1 text-4xl font-bold tracking-tight text-[#F1F3F5]">
            Wallet, Points & Achievements
          </h1>
          <p className="mt-1 text-sm text-[#98A2B3]">
            Redeem EXALT voucher codes to credit your wallet or points balance. Deposits are paused for now.
          </p>
        </div>
        <button
          onClick={() => loadAll()}
          disabled={loading}
          className="self-start rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/5 md:self-auto"
        >
          {loading ? 'Syncing...' : 'Refresh balances'}
        </button>
      </div>

      {/* Balances Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>EXALT Wallet</span>
            <Wallet className="h-4 w-4 text-[#B8FF2C]" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F1F3F5]">
            {formatKsh(wallet?.balanceUsd ?? 0)}
          </p>
          <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#667085]">
            <Lock className="h-3 w-3" />
            <span>Deposits paused for now</span>
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>EXALT Points</span>
            <Sparkles className="h-4 w-4 text-[#B8FF2C]" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#B8FF2C]">
            {(wallet?.pointsBalance ?? 0).toLocaleString()}
          </p>
          <p className="mt-1.5 text-[11px] text-[#667085]">
            Lifetime earned: {(wallet?.lifetimePointsEarned ?? 0).toLocaleString()} pts
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Total Playtime</span>
            <Clock className="h-4 w-4 text-[#B8FF2C]" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F1F3F5]">
            {formatPlaytime(totalMinutes)}
          </p>
          <p className="mt-1.5 text-[11px] text-[#667085]">
            Across {library.filter((l) => l.ownershipStatus === 'owned').length} owned releases
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Achievements</span>
            <Trophy className="h-4 w-4 text-[#B8FF2C]" />
          </div>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F1F3F5]">
            {unlockedIds.size} / {totalAchCount}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-[#B8FF2C] transition-all" style={{ width: `${achPct}%` }} />
          </div>
        </div>
      </div>

      {/* Redeem Voucher Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-lg">
            <div className="flex items-center gap-2 text-xs font-medium text-[#B8FF2C]">
              <Ticket className="h-4 w-4" />
              <span>EXALT Gift & Points Vouchers</span>
            </div>
            <h2 className="font-display mt-1 text-2xl font-bold text-[#F1F3F5]">Redeem a voucher code</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#98A2B3]">
              Enter an official EXALT voucher created by an administrator to add KSh wallet credit or EXALT Points. Direct card/M-Pesa deposits are disabled while the platform stays free.
            </p>
          </div>

          <form onSubmit={handleRedeem} className="flex w-full max-w-md flex-col gap-2 sm:flex-row">
            <input
              value={voucherCode}
              onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
              placeholder="EXLT-XXXX-XXXX-XXXX"
              maxLength={32}
              className="flex-1 rounded-lg border border-white/15 bg-[#090B0E] px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
            />
            <button
              type="submit"
              disabled={redeeming || !voucherCode.trim()}
              className="rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-xs font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {redeeming ? 'Redeeming...' : 'Redeem code'}
            </button>
          </form>
        </div>

        {redeemMsg && (
          <p className="mt-4 flex items-center gap-2 rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-3.5 py-2 text-xs text-[#E4E7EC]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B8FF2C]" />
            <span>{redeemMsg}</span>
          </p>
        )}
        {redeemError && (
          <p className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
            {redeemError}
          </p>
        )}
      </section>

      {/* Achievements Showcase */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Achievements</h2>
            <p className="text-xs text-[#98A2B3]">Unlock badges across games, .exe apps, playtime, vouchers, and community activity to earn points.</p>
          </div>
          <span className="font-mono text-xs text-[#B8FF2C]">{achPct}% complete</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PLATFORM_ACHIEVEMENTS.map((def) => {
            const unlocked = unlockedIds.has(def.id);
            return (
              <div
                key={def.id}
                className={`rounded-xl border p-4 transition-colors ${
                  unlocked
                    ? 'border-[#B8FF2C]/35 bg-[#B8FF2C]/[0.05]'
                    : 'border-white/[0.08] bg-[#111419]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-[#667085]">{def.category}</p>
                    <h3 className="mt-0.5 text-sm font-semibold text-[#F1F3F5]">{def.title}</h3>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      unlocked ? 'bg-[#B8FF2C] text-[#090B0E]' : 'bg-white/5 text-[#98A2B3]'
                    }`}
                  >
                    +{def.pointsReward} pts
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#98A2B3]">{def.description}</p>
                <p className={`mt-3 text-[11px] font-medium ${unlocked ? 'text-[#B8FF2C]' : 'text-[#667085]'}`}>
                  {unlocked ? 'Unlocked' : 'Locked'}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Playtime Breakdown */}
      {library.some((l) => l.ownershipStatus === 'owned') && (
        <section className="space-y-3">
          <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Playtime by release</h2>
          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                  <th className="px-4 py-3 font-medium">Release</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Tracked playtime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                {library
                  .filter((l) => l.ownershipStatus === 'owned')
                  .map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-3 font-medium text-[#F1F3F5]">{item.gameTitle}</td>
                      <td className="px-4 py-3 text-[#98A2B3]">{item.installed ? 'Installed' : 'In library'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B8FF2C]">
                        {formatPlaytime(item.playtimeMinutes || 0)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Ledger History */}
      <section className="space-y-3">
        <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Wallet & points history</h2>
        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                <th className="px-4 py-3 font-medium">Activity</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 text-right font-medium">Wallet (KSh)</th>
                <th className="px-4 py-3 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
              {txs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#667085]">
                    No transactions yet. Redeem a EXALT voucher or unlock an achievement to get started.
                  </td>
                </tr>
              ) : (
                txs.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-4 py-3 font-medium text-[#F1F3F5]">
                      <span className="inline-flex items-center gap-1.5">
                        <ArrowDownLeft className="h-3.5 w-3.5 text-[#B8FF2C]" />
                        {tx.description}
                      </span>
                    </td>
                    <td className="px-4 py-3 uppercase text-[#98A2B3]">{tx.txType.replace('_', ' ')}</td>
                    <td className={`px-4 py-3 text-right font-mono tabular-nums ${tx.amountUsd < 0 ? 'text-amber-300' : 'text-[#F1F3F5]'}`}>
                      {tx.amountUsd !== 0 ? formatKsh(tx.amountUsd, { signed: true }) : 'KSh 0'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B8FF2C]">
                      {tx.points > 0 ? `+${tx.points.toLocaleString()}` : '0'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
