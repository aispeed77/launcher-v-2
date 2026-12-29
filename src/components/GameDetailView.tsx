import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Flag,
  Gift,
  Heart,
  Monitor,
  ShieldCheck,
  Star,
  AlertCircle,
  Clock,
  Wallet,
  Tag,
  Play,
  Image as ImageIcon,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKsh } from '../../shared/types.ts';
import type {
  AcceptedFriendSummary,
  CommunityPostRecord,
  GameRecord,
  LibraryEntry,
  PromotionRecord,
  ReviewRecord,
} from '../../shared/types.ts';
import {
  addPlaytimeMinutes,
  fetchCommunityPosts,
  fetchFriendRequests,
  fetchOrInitWallet,
  fetchPromotionByCode,
  fetchReviews,
  getAcceptedFriends,
  getEffectivePriceUsd,
  purchaseGameWithWallet,
  sendGameGift,
  submitCommunityPost,
  submitReport,
  submitReview,
  unlockAchievement,
} from '../lib/store.ts';
import { exaltApiUrl } from '../lib/api.ts';
import { DISTRIBUTION_LABELS } from '../data/catalog.ts';
import { GameCover } from './GameCover.tsx';
import { getVideoEmbedUrl } from '../lib/media.ts';

interface GameDetailViewProps {
  game: GameRecord;
  relatedGames: GameRecord[];
  user: User | null;
  library: LibraryEntry[];
  claiming: boolean;
  onBack: () => void;
  onSelectGame: (game: GameRecord) => void;
  onClaimGame: (game: GameRecord) => void;
  onToggleWishlist: (game: GameRecord) => void;
  onDownloadLauncher: () => void;
  onRequireSignIn: () => void;
  onLibraryChanged?: () => Promise<void>;
  onOpenWallet?: () => void;
  onNotify?: (msg: string) => void;
}

export function GameDetailView({
  game,
  relatedGames,
  user,
  library,
  claiming,
  onBack,
  onSelectGame,
  onClaimGame,
  onToggleWishlist,
  onDownloadLauncher,
  onRequireSignIn,
  onLibraryChanged,
  onOpenWallet,
  onNotify,
}: GameDetailViewProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'reviews' | 'community'>('overview');
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [posts, setPosts] = useState<CommunityPostRecord[]>([]);
  const [loadingSub, setLoadingSub] = useState(false);

  const [revTitle, setRevTitle] = useState('');
  const [revBody, setRevBody] = useState('');
  const [revRating, setRevRating] = useState(5);
  const [revRecommended, setRevRecommended] = useState(true);
  const [revMsg, setRevMsg] = useState('');

  const [postCategory, setPostCategory] = useState<CommunityPostRecord['category']>('discussion');
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postMsg, setPostMsg] = useState('');

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Broken or misleading download link');
  const [reportDetails, setReportDetails] = useState('');
  const [reportMsg, setReportMsg] = useState('');

  const ownedEntry = library.find((l) => l.gameId === game.id && l.ownershipStatus === 'owned');
  const owned = Boolean(ownedEntry);
  const wishlisted = library.some((l) => l.gameId === game.id && l.ownershipStatus === 'wishlist');
  const [loggingTime, setLoggingTime] = useState(false);

  const [walletBalanceUsd, setWalletBalanceUsd] = useState<number | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<PromotionRecord | null>(null);
  const [promoMsg, setPromoMsg] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [purchasing, setPurchasing] = useState(false);
  const [purchaseError, setPurchaseError] = useState('');
  const [purchaseSuccess, setPurchaseSuccess] = useState('');
  const [launcherBusy, setLauncherBusy] = useState(false);
  const [launcherMsg, setLauncherMsg] = useState('');

  const [giftOpen, setGiftOpen] = useState(false);
  const [giftFriends, setGiftFriends] = useState<AcceptedFriendSummary[]>([]);
  const [giftRecipientUid, setGiftRecipientUid] = useState('');
  const [giftNote, setGiftNote] = useState('');
  const [giftBusy, setGiftBusy] = useState(false);
  const [giftMsg, setGiftMsg] = useState('');
  const [giftErr, setGiftErr] = useState('');
  const [showTrailer, setShowTrailer] = useState(false);

  const trailerEmbed = getVideoEmbedUrl(game.trailerUrl);

  const basePriceUsd = Math.max(0, Number(game.priceUsd || 0));
  const saleDiscountPct = Math.max(0, Math.min(100, Number(game.discountPercent || 0)));
  const priceBeforePromo = getEffectivePriceUsd(game, 0);
  const effectivePriceUsd = getEffectivePriceUsd(game, appliedPromo?.discountPercent || 0);
  const isPaidRelease = effectivePriceUsd > 0;
  const insufficientBalance =
    isPaidRelease && walletBalanceUsd !== null && walletBalanceUsd < effectivePriceUsd;

  useEffect(() => {
    setPromoInput('');
    setAppliedPromo(null);
    setPromoMsg('');
    setPurchaseError('');
    setPurchaseSuccess('');
    setGiftOpen(false);
    setGiftMsg('');
    setGiftErr('');
    setShowTrailer(false);
  }, [game.id]);

  useEffect(() => {
    let active = true;
    if (!user || basePriceUsd <= 0) {
      setWalletBalanceUsd(null);
      return;
    }
    fetchOrInitWallet(user)
      .then((w) => {
        if (active) setWalletBalanceUsd(w.balanceUsd);
      })
      .catch(() => {
        if (active) setWalletBalanceUsd(null);
      });
    return () => {
      active = false;
    };
  }, [user, basePriceUsd, game.id]);

  useEffect(() => {
    let active = true;
    setLoadingSub(true);
    Promise.all([fetchReviews(game.id), fetchCommunityPosts(game.id)])
      .then(([revs, p]) => {
        if (!active) return;
        setReviews(revs);
        setPosts(p);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSub(false);
      });
    return () => {
      active = false;
    };
  }, [game.id]);

  async function handleApplyPromo() {
    setPromoMsg('');
    const code = promoInput.trim().toUpperCase();
    if (!code) return;
    setPromoBusy(true);
    try {
      const promo = await fetchPromotionByCode(code);
      if (!promo) {
        setAppliedPromo(null);
        setPromoMsg('Promo code is invalid, paused, or expired.');
      } else {
        setAppliedPromo(promo);
        setPromoMsg(`Applied ${promo.code} (${promo.discountPercent}% off).`);
      }
    } finally {
      setPromoBusy(false);
    }
  }

  async function handleWalletPurchase() {
    setPurchaseError('');
    setPurchaseSuccess('');
    if (!user) return onRequireSignIn();
    if (!user.emailVerified) {
      setPurchaseError('Please verify your email address before purchasing.');
      return;
    }
    setPurchasing(true);
    try {
      const res = await purchaseGameWithWallet(user, game, appliedPromo?.code);
      setWalletBalanceUsd((prev) =>
        prev === null ? null : Math.max(0, Number((prev - res.amountUsd).toFixed(2)))
      );
      setPurchaseSuccess(`Purchased for ${formatKsh(res.amountUsd)}. Added to your library.`);
      onNotify?.(`Purchased ${game.title} for ${formatKsh(res.amountUsd)}.`);
      await onLibraryChanged?.();
    } catch (err) {
      setPurchaseError(err instanceof Error ? err.message : 'Unable to complete purchase.');
    } finally {
      setPurchasing(false);
    }
  }

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRevMsg('');
    if (!user) return onRequireSignIn();
    if (revTitle.trim().length < 2 || revBody.trim().length < 5) {
      setRevMsg('Please enter a short headline and review text.');
      return;
    }
    try {
      await submitReview(user, game.id, revRating, revRecommended, revTitle, revBody);
      await unlockAchievement(user, 'first_review', game.id);
      setRevTitle('');
      setRevBody('');
      setRevMsg('Review published (+75 pts if first review).');
      setReviews(await fetchReviews(game.id));
    } catch (err) {
      setRevMsg(err instanceof Error ? err.message : 'Unable to post review.');
    }
  }

  async function handlePostSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPostMsg('');
    if (!user) return onRequireSignIn();
    if (postTitle.trim().length < 3 || postBody.trim().length < 5) {
      setPostMsg('Please provide a title and message body.');
      return;
    }
    try {
      await submitCommunityPost(user, game.id, postCategory, postTitle, postBody);
      await unlockAchievement(user, 'community_voice', game.id);
      setPostTitle('');
      setPostBody('');
      setPostMsg('Thread published (+75 pts if first thread).');
      setPosts(await fetchCommunityPosts(game.id));
    } catch (err) {
      setPostMsg(err instanceof Error ? err.message : 'Unable to create thread.');
    }
  }

  async function handleReportSubmit(e: React.FormEvent) {
    e.preventDefault();
    setReportMsg('');
    if (!user) return onRequireSignIn();
    try {
      await submitReport(user, 'game', game.id, reportReason, reportDetails);
      setReportMsg('Report submitted for admin review.');
      setReportDetails('');
      setReportOpen(false);
    } catch (err) {
      setReportMsg(err instanceof Error ? err.message : 'Failed to submit report.');
    }
  }

  const formatSize = (mb?: number) => {
    if (!mb) return 'TBD';
    return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`;
  };

  async function handleLaunchOrDownload() {
    setLauncherMsg('');
    if (!user) {
      onDownloadLauncher();
      return;
    }
    setLauncherBusy(true);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch(exaltApiUrl(`/api/games/${encodeURIComponent(game.id)}/launcher-ticket`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await resp.json()) as { deepLink?: string; error?: string };
      if (!resp.ok) {
        setLauncherMsg(data.error || 'Could not prepare launcher download ticket.');
        onDownloadLauncher();
        return;
      }
      setLauncherMsg('Opening EXALT Launcher... If it is not installed, your setup download will start.');
      if (data.deepLink) {
        const a = document.createElement('a');
        a.href = data.deepLink;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      onDownloadLauncher();
    } catch {
      onDownloadLauncher();
    } finally {
      setLauncherBusy(false);
    }
  }

  return (
    <div className="space-y-10 pb-20">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm text-[#98A2B3] transition-colors hover:text-[#F1F3F5]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to store</span>
      </button>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        <div className="space-y-6 lg:col-span-8">
          <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111419]">
            <div className="relative aspect-[16/9] w-full bg-[#090B0E]">
              {showTrailer && trailerEmbed ? (
                trailerEmbed.kind === 'iframe' ? (
                  <iframe
                    src={`${trailerEmbed.src}${trailerEmbed.src.includes('?') ? '&' : '?'}autoplay=1`}
                    title={`${game.title} trailer`}
                    className="h-full w-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                ) : (
                  <video
                    src={trailerEmbed.src}
                    controls
                    autoPlay
                    playsInline
                    className="h-full w-full object-contain bg-black"
                  />
                )
              ) : (
                <>
                  <GameCover game={game} />
                  {trailerEmbed && (
                    <button
                      type="button"
                      onClick={() => setShowTrailer(true)}
                      className="group absolute inset-0 flex items-center justify-center bg-black/25 transition-colors hover:bg-black/40"
                      aria-label={`Play ${game.title} trailer`}
                    >
                      <span className="inline-flex items-center gap-2.5 rounded-full border border-[#B8FF2C]/50 bg-[#090B0E]/85 px-5 py-2.5 text-sm font-semibold text-[#F1F3F5] shadow-lg backdrop-blur transition-transform group-hover:scale-105 group-hover:border-[#B8FF2C]">
                        <Play className="h-4 w-4 fill-[#B8FF2C] text-[#B8FF2C]" />
                        Watch trailer
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>
            {trailerEmbed && (
              <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0D1015] px-4 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTrailer(true)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                      showTrailer ? 'bg-[#B8FF2C] text-[#090B0E]' : 'text-[#98A2B3] hover:bg-white/5 hover:text-[#F1F3F5]'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Trailer
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTrailer(false)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
                      !showTrailer ? 'bg-white/10 text-[#F1F3F5]' : 'text-[#98A2B3] hover:bg-white/5 hover:text-[#F1F3F5]'
                    }`}
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Cover
                  </button>
                </div>
                <span className="text-[11px] text-[#667085]">Plays inline on web &amp; launcher</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08]">
            {(
              [
                ['overview', 'Overview & specs'],
                ['reviews', `Reviews (${reviews.length})`],
                ['community', `Community hub (${posts.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === key
                    ? 'border-[#B8FF2C] text-[#F1F3F5]'
                    : 'border-transparent text-[#98A2B3] hover:text-[#F1F3F5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <div className="space-y-8">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">About this game</h2>
                <p className="mt-3 max-w-[70ch] text-sm leading-relaxed text-[#D0D5DD]">{game.description}</p>
              </div>

              {(game.minSpecs || game.recSpecs) && (
                <div>
                  <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">System requirements</h3>
                  <div className="mt-4 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-xs text-[#98A2B3]">
                          <th className="px-4 py-3 font-medium">Component</th>
                          <th className="px-4 py-3 font-medium">Minimum</th>
                          <th className="px-4 py-3 font-medium">Recommended</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] text-xs text-[#D0D5DD]">
                        {(['os', 'cpu', 'ram', 'gpu', 'storage'] as const).map((field) => (
                          <tr key={field}>
                            <td className="px-4 py-3 font-medium uppercase text-[#98A2B3]">{field}</td>
                            <td className="px-4 py-3">{game.minSpecs?.[field] || '—'}</td>
                            <td className="px-4 py-3">{game.recSpecs?.[field] || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

            </div>
          )}

          {activeTab === 'reviews' && (
            <div className="space-y-6">
              <form onSubmit={handleReviewSubmit} className="space-y-4 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">Write a review</h3>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="flex items-center gap-2 text-[#98A2B3]">
                    <span>Rating</span>
                    <select
                      value={revRating}
                      onChange={(e) => setRevRating(Number(e.target.value))}
                      className="rounded-md border border-white/10 bg-[#090B0E] px-2 py-1 text-[#F1F3F5]"
                    >
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {n} / 5
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-[#98A2B3]">
                    <input
                      type="checkbox"
                      checked={revRecommended}
                      onChange={(e) => setRevRecommended(e.target.checked)}
                      className="accent-[#B8FF2C]"
                    />
                    <span>Recommend to others</span>
                  </label>
                </div>
                <input
                  type="text"
                  value={revTitle}
                  onChange={(e) => setRevTitle(e.target.value)}
                  placeholder="Headline summary"
                  maxLength={120}
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                />
                <textarea
                  value={revBody}
                  onChange={(e) => setRevBody(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="Share performance, gameplay feel, and compatibility notes..."
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-[#98A2B3]">{revMsg}</span>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                  >
                    {user ? 'Publish review' : 'Sign in to review'}
                  </button>
                </div>
              </form>

              {loadingSub ? (
                <p className="text-sm text-[#98A2B3]">Loading reviews...</p>
              ) : reviews.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-sm text-[#98A2B3]">
                  No reviews yet. Be the first player to review {game.title}.
                </p>
              ) : (
                <div className="space-y-3">
                  {reviews.map((r) => (
                    <div key={r.id} className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#98A2B3]">
                        <span>
                          {r.authorName} · {r.recommended ? 'Recommended' : 'Not recommended'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[#F1F3F5]">
                          <Star className="h-3.5 w-3.5 fill-[#B8FF2C] text-[#B8FF2C]" />
                          {r.rating}/5
                        </span>
                      </div>
                      <h4 className="mt-2 text-sm font-semibold text-[#F1F3F5]">{r.title}</h4>
                      <p className="mt-1.5 text-sm leading-relaxed text-[#D0D5DD]">{r.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'community' && (
            <div className="space-y-6">
              <form onSubmit={handlePostSubmit} className="space-y-4 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">Start a thread</h3>
                <div className="flex flex-wrap gap-2">
                  {(['discussion', 'guide', 'bug_report'] as const).map((cat) => (
                    <button
                      type="button"
                      key={cat}
                      onClick={() => setPostCategory(cat)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        postCategory === cat
                          ? 'bg-[#B8FF2C] text-[#090B0E]'
                          : 'border border-white/10 bg-[#090B0E] text-[#98A2B3] hover:text-[#F1F3F5]'
                      }`}
                    >
                      {cat.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={postTitle}
                  onChange={(e) => setPostTitle(e.target.value)}
                  placeholder="Thread title"
                  maxLength={140}
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                />
                <textarea
                  value={postBody}
                  onChange={(e) => setPostBody(e.target.value)}
                  rows={3}
                  maxLength={3000}
                  placeholder="Ask a question, share a guide, or document a bug reproduction..."
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-[#98A2B3]">{postMsg}</span>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                  >
                    {user ? 'Post thread' : 'Sign in to post'}
                  </button>
                </div>
              </form>

              {posts.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-sm text-[#98A2B3]">
                  No community threads yet for {game.title}.
                </p>
              ) : (
                <div className="space-y-3">
                  {posts.map((p) => (
                    <div key={p.id} className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                      <p className="text-xs text-[#98A2B3]">
                        {p.category.replace('_', ' ')} · {p.authorName}
                      </p>
                      <h4 className="mt-1.5 text-sm font-semibold text-[#F1F3F5]">{p.title}</h4>
                      <p className="mt-1.5 text-sm leading-relaxed text-[#D0D5DD]">{p.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Free Claim & Install Module */}
        <aside className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#111419] p-6 lg:sticky lg:top-24 lg:col-span-4">
          <div>
            <p className="text-xs text-[#98A2B3]">
              {game.releaseKind === 'app' ? 'Windows App (.exe)' : game.genre} · {DISTRIBUTION_LABELS[game.distributionType] || 'Free'}
            </p>
            <div className="mt-1.5 flex items-center gap-3">
              {game.logoUrl && /^https?:\/\//i.test(game.logoUrl) && (
                <img
                  src={game.logoUrl}
                  alt={`${game.title} logo`}
                  referrerPolicy="no-referrer"
                  className="h-11 w-11 shrink-0 rounded-lg border border-white/10 bg-[#090B0E] object-cover"
                />
              )}
              <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-[#F1F3F5]">
                {game.title}
              </h1>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#98A2B3]">{game.summary}</p>
          </div>

          <div className="border-y border-white/[0.08] py-4">
            {isPaidRelease ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <p className="font-display text-3xl font-bold tabular-nums text-[#B8FF2C]">
                    {formatKsh(effectivePriceUsd)}
                  </p>
                  {effectivePriceUsd < basePriceUsd && (
                    <span className="font-mono text-sm tabular-nums text-[#667085] line-through">
                      {formatKsh(basePriceUsd)}
                    </span>
                  )}
                  {(saleDiscountPct > 0 || appliedPromo) && (
                    <span className="font-mono text-xs font-semibold tabular-nums text-amber-300">
                      {saleDiscountPct > 0 ? `-${saleDiscountPct}%` : ''}
                      {saleDiscountPct > 0 && appliedPromo ? ' · ' : ''}
                      {appliedPromo ? `${appliedPromo.code} -${appliedPromo.discountPercent}%` : ''}
                    </span>
                  )}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-[#98A2B3]">
                  <Wallet className="h-3.5 w-3.5 text-[#B8FF2C]" />
                  <span>Pay with your EXALT Wallet balance</span>
                </p>
              </div>
            ) : (
              <>
                <p className="font-display text-2xl font-bold text-[#B8FF2C]">
                  {priceBeforePromo > 0 ? 'Free with promo' : 'Free'}
                </p>
                <p className="mt-0.5 text-xs text-[#98A2B3]">
                  Direct PC download · Supports .exe apps & games
                </p>
              </>
            )}
          </div>

          {!owned && isPaidRelease && (
            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#090B0E] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#98A2B3]">
                  <Wallet className="h-3.5 w-3.5 text-[#B8FF2C]" />
                  <span>Wallet balance</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#F1F3F5]">
                  {user
                    ? walletBalanceUsd === null
                      ? 'Loading...'
                      : formatKsh(walletBalanceUsd)
                    : 'Sign in required'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Tag className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                    placeholder="Promo code"
                    maxLength={24}
                    className="w-full rounded-lg border border-white/10 bg-[#111419] py-1.5 pl-8 pr-2.5 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                  />
                </div>
                {appliedPromo ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoInput('');
                      setPromoMsg('');
                    }}
                    className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#D0D5DD] hover:bg-white/5 shrink-0"
                  >
                    Remove
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={promoBusy || !promoInput.trim()}
                    onClick={handleApplyPromo}
                    className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#F1F3F5] hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C] disabled:opacity-50 shrink-0"
                  >
                    {promoBusy ? 'Checking...' : 'Apply'}
                  </button>
                )}
              </div>

              {promoMsg && (
                <p className={`text-[11px] ${appliedPromo ? 'text-[#B8FF2C]' : 'text-amber-300'}`}>
                  {promoMsg}
                </p>
              )}

              {purchaseError && (
                <div className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">
                  <p>{purchaseError}</p>
                  {onOpenWallet && (
                    <button
                      type="button"
                      onClick={onOpenWallet}
                      className="font-semibold text-[#B8FF2C] underline-offset-2 hover:underline"
                    >
                      Open Wallet to redeem voucher
                    </button>
                  )}
                </div>
              )}

              {insufficientBalance && !purchaseError && onOpenWallet && (
                <button
                  type="button"
                  onClick={onOpenWallet}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-400/15"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  <span>Open Wallet to redeem voucher</span>
                </button>
              )}
            </div>
          )}

          {purchaseSuccess && (
            <div className="rounded-xl border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-3.5 py-2.5 text-xs text-[#D0D5DD]">
              {purchaseSuccess}
            </div>
          )}

          {owned && ownedEntry && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#090B0E] px-3.5 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#98A2B3]">
                <Clock className="h-3.5 w-3.5 text-[#B8FF2C]" />
                <span>Playtime: <strong className="font-mono text-[#F1F3F5]">{ownedEntry.playtimeMinutes >= 60 ? `${(ownedEntry.playtimeMinutes / 60).toFixed(1)} hrs` : `${ownedEntry.playtimeMinutes || 0} min`}</strong></span>
              </span>
              <button
                type="button"
                disabled={loggingTime}
                onClick={async () => {
                  if (!user) return;
                  setLoggingTime(true);
                  try {
                    await addPlaytimeMinutes(user, game.id, 30);
                    await onLibraryChanged?.();
                  } finally {
                    setLoggingTime(false);
                  }
                }}
                className="rounded border border-white/15 px-2 py-1 text-[11px] font-medium text-[#B8FF2C] hover:bg-white/5 disabled:opacity-50"
              >
                {loggingTime ? 'Saving...' : '+30 min'}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            {owned ? (
              <button
                onClick={handleLaunchOrDownload}
                disabled={launcherBusy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-3 text-sm font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{launcherBusy ? 'Preparing launcher ticket...' : 'Download in EXALT Launcher'}</span>
              </button>
            ) : isPaidRelease ? (
              <button
                onClick={handleWalletPurchase}
                disabled={purchasing || (user !== null && insufficientBalance)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-3 text-sm font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] disabled:opacity-60"
              >
                <Wallet className="h-4 w-4" />
                <span>
                  {!user
                    ? `Sign in to buy (${formatKsh(effectivePriceUsd)})`
                    : purchasing
                      ? 'Completing purchase...'
                      : `Buy with Wallet (${formatKsh(effectivePriceUsd)})`}
                </span>
              </button>
            ) : (
              <button
                onClick={() => onClaimGame(game)}
                disabled={claiming}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-3 text-sm font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{claiming ? 'Adding to library...' : 'Claim free to library'}</span>
              </button>
            )}

            <div className="rounded-lg border border-white/[0.08] bg-[#090B0E] px-3 py-2 text-[11px] text-[#98A2B3]">
              <ShieldCheck className="mr-1.5 inline h-3.5 w-3.5 text-[#B8FF2C]" />
              Install and play through <strong className="text-[#F1F3F5]">EXALT Launcher</strong>.
            </div>
            {launcherMsg && (
              <p className="text-[11px] text-[#B8FF2C]">{launcherMsg}</p>
            )}

            <button
              onClick={() => onToggleWishlist(game)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#090B0E] px-4 py-2.5 text-sm font-medium text-[#F1F3F5] transition-colors hover:border-white/25"
            >
              <Heart className={`h-4 w-4 ${wishlisted ? 'fill-[#B8FF2C] text-[#B8FF2C]' : ''}`} />
              <span>{wishlisted ? 'Wishlisted' : 'Add to wishlist'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                if (!user) return onRequireSignIn();
                const next = !giftOpen;
                setGiftOpen(next);
                setGiftMsg('');
                setGiftErr('');
                if (next && giftFriends.length === 0) {
                  const reqs = await fetchFriendRequests(user.uid).catch(() => []);
                  const list = getAcceptedFriends(reqs, user.uid);
                  setGiftFriends(list);
                  if (list[0]) setGiftRecipientUid(list[0].uid);
                }
              }}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#090B0E] px-4 py-2.5 text-sm font-medium text-[#F1F3F5] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C]"
            >
              <Gift className="h-4 w-4" />
              <span>Gift to a friend</span>
            </button>

            {giftOpen && user && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setGiftMsg('');
                  setGiftErr('');
                  const friend = giftFriends.find((f) => f.uid === giftRecipientUid);
                  if (!friend) {
                    setGiftErr('Add a friend in Community first to send a gift.');
                    return;
                  }
                  setGiftBusy(true);
                  try {
                    const res = await sendGameGift(user, friend, game, giftNote);
                    if (res.amountUsd > 0) {
                      setWalletBalanceUsd((prev) =>
                        prev === null ? null : Math.max(0, Number((prev - res.amountUsd).toFixed(2)))
                      );
                    }
                    setGiftNote('');
                    const msg =
                      res.amountUsd > 0
                        ? `Sent ${game.title} to ${friend.displayName} (${formatKsh(res.amountUsd)}).`
                        : `Sent ${game.title} as a gift to ${friend.displayName}!`;
                    setGiftMsg(msg);
                    onNotify?.(msg);
                  } catch (err) {
                    setGiftErr(err instanceof Error ? err.message : 'Unable to send gift.');
                  } finally {
                    setGiftBusy(false);
                  }
                }}
                className="space-y-2.5 rounded-xl border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.04] p-3.5 text-xs"
              >
                <p className="font-semibold text-[#F1F3F5]">
                  Gift {game.title} ({priceBeforePromo > 0 ? formatKsh(priceBeforePromo) : 'Free'})
                </p>
                <select
                  value={giftRecipientUid}
                  onChange={(e) => setGiftRecipientUid(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-2 text-xs text-[#F1F3F5]"
                >
                  {giftFriends.length === 0 ? (
                    <option value="">No accepted friends yet</option>
                  ) : (
                    giftFriends.map((f) => (
                      <option key={f.uid} value={f.uid}>
                        {f.displayName}
                      </option>
                    ))
                  )}
                </select>
                <input
                  value={giftNote}
                  onChange={(e) => setGiftNote(e.target.value)}
                  placeholder="Optional gift note..."
                  maxLength={240}
                  className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-2 text-xs text-[#F1F3F5]"
                />
                {giftMsg && <p className="text-[11px] text-[#B8FF2C]">{giftMsg}</p>}
                {giftErr && <p className="text-[11px] text-red-300">{giftErr}</p>}
                <button
                  type="submit"
                  disabled={giftBusy || giftFriends.length === 0}
                  className="w-full rounded-lg bg-[#B8FF2C] py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                >
                  {giftBusy
                    ? 'Sending gift...'
                    : priceBeforePromo > 0
                      ? `Send Gift (${formatKsh(priceBeforePromo)})`
                      : 'Send Free Gift'}
                </button>
              </form>
            )}
          </div>

          <dl className="space-y-2.5 border-t border-white/[0.08] pt-4 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-[#98A2B3]">Developer</dt>
              <dd className="text-right font-medium text-[#F1F3F5]">{game.developerName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#98A2B3]">Origin</dt>
              <dd className="text-right text-[#D0D5DD]">{game.regionOrigin || 'Global'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#98A2B3]">Platforms</dt>
              <dd className="inline-flex items-center gap-1.5 text-right text-[#D0D5DD]">
                <Monitor className="h-3.5 w-3.5" />
                {game.supportedOs.join(', ')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#98A2B3]">Release</dt>
              <dd className="text-right text-[#D0D5DD]">{game.releaseDate || '2026'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#98A2B3]">Build size</dt>
              <dd className="font-mono tabular-nums text-[#D0D5DD]">{formatSize(game.fileSizeMb)}</dd>
            </div>
          </dl>

          <div className="border-t border-white/[0.08] pt-3">
            <button
              onClick={() => setReportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-[#667085] transition-colors hover:text-[#D0D5DD]"
            >
              <Flag className="h-3.5 w-3.5" />
              <span>Report this listing</span>
            </button>

            {reportMsg && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-[#B8FF2C]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{reportMsg}</span>
              </p>
            )}

            {reportOpen && (
              <form onSubmit={handleReportSubmit} className="mt-3 space-y-2.5 rounded-lg border border-white/10 bg-[#090B0E] p-3">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]"
                >
                  <option>Broken or misleading download link</option>
                  <option>Suspected malware or unsafe binary</option>
                  <option>Copyright or impersonation</option>
                  <option>Prohibited content</option>
                </select>
                <textarea
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  rows={2}
                  placeholder="Optional details..."
                  className="w-full rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                />
                <button
                  type="submit"
                  className="w-full rounded bg-white/10 py-1.5 text-xs font-medium text-[#F1F3F5] hover:bg-white/20"
                >
                  Submit report
                </button>
              </form>
            )}
          </div>
        </aside>
      </div>

      {relatedGames.length > 0 && (
        <section className="space-y-4 border-t border-white/[0.08] pt-10">
          <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">More like this</h2>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            {relatedGames.slice(0, 3).map((rel) => (
              <button
                key={rel.id}
                onClick={() => onSelectGame(rel)}
                className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111419] text-left transition-colors hover:border-white/20"
              >
                <div className="aspect-[16/9] w-full">
                  <GameCover game={rel} />
                </div>
                <div className="p-4">
                  <p className="font-display text-xl font-semibold text-[#F1F3F5]">{rel.title}</p>
                  <p className="mt-0.5 text-xs text-[#98A2B3]">
                    {rel.developerName} · {rel.genre}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
