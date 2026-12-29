import { useEffect, useMemo, useState } from 'react';
import { Search, Heart, Check, ArrowRight, Download, ExternalLink, Copy } from 'lucide-react';
import { formatKsh } from '../../shared/types.ts';
import { exaltApiUrl, exaltNewsApiUrl } from '../lib/api.ts';
import type { AfricaNewsItem, AnnouncementRecord, GameRecord, LibraryEntry, PromotionRecord } from '../../shared/types.ts';
import { DISTRIBUTION_LABELS, GAME_GENRES } from '../data/catalog.ts';
import { formatShortDate, getVideoEmbedUrl, isSafeHttpUrl } from '../lib/media.ts';
import { AfricaNewsSlider } from './AfricaNewsSlider.tsx';
import { GameCover } from './GameCover.tsx';
import { ExaltLogoMark } from './ExaltLogo.tsx';

type StoreCollectionFilter = 'all' | 'featured' | 'games' | 'apps' | 'sales' | 'african' | 'early_access' | 'demo';
type StoreSortOption = 'featured' | 'newest' | 'price_asc';

interface StorefrontViewProps {
  games: GameRecord[];
  library: LibraryEntry[];
  announcements?: AnnouncementRecord[];
  promotions?: PromotionRecord[];
  claimingId: string | null;
  onSelectGame: (game: GameRecord) => void;
  onClaimGame: (game: GameRecord) => void;
  onToggleWishlist: (game: GameRecord) => void;
  onDownloadLauncher: () => void;
  onOpenDevelopers: () => void;
  onNotify?: (msg: string) => void;
}

export function StorefrontView({
  games,
  library,
  announcements = [],
  promotions = [],
  claimingId,
  onSelectGame,
  onClaimGame,
  onToggleWishlist,
  onDownloadLauncher,
  onOpenDevelopers,
  onNotify,
}: StorefrontViewProps) {
  const [search, setSearch] = useState('');
  const [collection, setCollection] = useState<StoreCollectionFilter>('all');
  const [genre, setGenre] = useState<string>('All');
  const [sortBy, setSortBy] = useState<StoreSortOption>('featured');
  const [africaNews, setAfricaNews] = useState<AfricaNewsItem[]>([]);
  const [newsBusy, setNewsBusy] = useState(false);

  async function refreshAfricaWire(force = false) {
    setNewsBusy(true);
    try {
      const resp = await fetch(exaltNewsApiUrl(`/api/news/africa${force ? '?refresh=1' : ''}`));
      const data = (await resp.json()) as { items?: AfricaNewsItem[] };
      setAfricaNews(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Keep quiet on offline fallback
    } finally {
      setNewsBusy(false);
    }
  }

  useEffect(() => {
    void refreshAfricaWire(false);
  }, []);

  const getFinalPrice = (g: GameRecord) =>
    Math.max(0, Number((Math.max(0, g.priceUsd || 0) * (1 - Math.max(0, Math.min(100, g.discountPercent || 0)) / 100)).toFixed(2)));

  const ownedIds = useMemo(
    () => new Set(library.filter((l) => l.ownershipStatus === 'owned').map((l) => l.gameId)),
    [library]
  );
  const wishlistIds = useMemo(
    () => new Set(library.filter((l) => l.ownershipStatus === 'wishlist').map((l) => l.gameId)),
    [library]
  );

  const heroGame = useMemo(
    () => games.find((g) => g.featured && g.coverImage) || games.find((g) => g.featured) || games[0],
    [games]
  );

  const filteredGames = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = games.filter((g) => {
      if (genre !== 'All' && g.genre !== genre) return false;
      if (collection === 'featured' && !g.featured) return false;
      if (collection === 'games' && g.releaseKind === 'app') return false;
      if (collection === 'apps' && g.releaseKind !== 'app' && g.genre !== 'App' && g.genre !== 'Tools') return false;
      if (collection === 'sales' && !(g.discountPercent > 0)) return false;
      if (collection === 'african' && !g.isAfrican) return false;
      if (collection === 'early_access' && g.distributionType !== 'early_access') return false;
      if (collection === 'demo' && g.distributionType !== 'demo' && !g.isUpcoming) return false;
      if (q) {
        const hay = `${g.title} ${g.developerName} ${g.genre} ${g.summary} ${g.regionOrigin || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'featured') {
      sorted.sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
    } else if (sortBy === 'price_asc') {
      sorted.sort((a, b) => getFinalPrice(a) - getFinalPrice(b));
    } else if (sortBy === 'newest') {
      sorted.sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));
    }
    return sorted;
  }, [games, search, genre, collection, sortBy]);

  const africanGames = useMemo(() => games.filter((g) => g.isAfrican), [games]);

  return (
    <div className="space-y-16 pb-20">
      {/* Hero Banner */}
      {heroGame ? (
        <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111419]">
          <div className="relative aspect-[16/9] min-h-[420px] max-h-[540px] w-full md:aspect-[21/9] lg:min-h-0">
            <GameCover game={heroGame} showTitleFallback={false} />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090B0E] via-[#090B0E]/55 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#090B0E]/90 via-[#090B0E]/45 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end p-6 sm:p-10 lg:p-12">
              <div className="max-w-2xl">
                <p className="text-xs font-medium tracking-wide text-[#B8FF2C]">
                  {getFinalPrice(heroGame) > 0
                    ? `Featured release · ${formatKsh(getFinalPrice(heroGame))}`
                    : 'Featured free release'}{' '}
                  · {heroGame.developerName}
                  {heroGame.regionOrigin ? ` · ${heroGame.regionOrigin}` : ''}
                </p>
                <h1 className="font-display text-balance mt-2 text-4xl font-bold leading-[1.02] tracking-tight text-[#F1F3F5] sm:text-5xl lg:text-6xl">
                  {heroGame.title}
                </h1>
                <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#D0D5DD] sm:text-base">
                  {heroGame.summary}
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => onSelectGame(heroGame)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-sm font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] whitespace-nowrap shrink-0"
                  >
                    <span>{heroGame.releaseKind === 'app' ? 'View app' : 'View game'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  {ownedIds.has(heroGame.id) ? (
                    <button
                      onClick={onDownloadLauncher}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111419]/80 px-4 py-2.5 text-sm font-medium text-[#F1F3F5] backdrop-blur-sm transition-colors hover:border-white/30 whitespace-nowrap shrink-0"
                    >
                      <Check className="h-4 w-4 text-[#B8FF2C]" />
                      <span>Download Launcher</span>
                    </button>
                  ) : getFinalPrice(heroGame) > 0 ? (
                    <button
                      onClick={() => onSelectGame(heroGame)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111419]/80 px-5 py-2.5 text-sm font-medium tabular-nums text-[#F1F3F5] backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-white/10 whitespace-nowrap shrink-0"
                    >
                      <span>Buy {formatKsh(getFinalPrice(heroGame))}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => onClaimGame(heroGame)}
                      disabled={claimingId === heroGame.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#111419]/80 px-5 py-2.5 text-sm font-medium text-[#F1F3F5] backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-white/10 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4 text-[#B8FF2C]" />
                      <span>{claimingId === heroGame.id ? 'Adding...' : 'Claim free'}</span>
                    </button>
                  )}
                  <button
                    onClick={() => onToggleWishlist(heroGame)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-4 py-2.5 text-sm text-[#D0D5DD] transition-colors hover:bg-white/5 hover:text-[#F1F3F5] whitespace-nowrap shrink-0"
                    aria-label="Toggle wishlist"
                  >
                    <Heart className={`h-4 w-4 ${wishlistIds.has(heroGame.id) ? 'fill-[#B8FF2C] text-[#B8FF2C]' : ''}`} />
                    <span>{wishlistIds.has(heroGame.id) ? 'Wishlisted' : 'Wishlist'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#131820] via-[#0E1217] to-[#0A0D11] p-7 sm:p-10 lg:p-12">
          <div className="pointer-events-none absolute -right-12 -top-12 h-72 w-72 rounded-full bg-[#B8FF2C]/[0.07] blur-3xl" />
          <div className="relative flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <div className="flex items-center gap-3">
                <ExaltLogoMark size={38} />
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#B8FF2C]">
                  Official PC Storefront &amp; Launcher
                </p>
              </div>
              <h1 className="font-display mt-4 text-4xl font-bold leading-[1.03] tracking-tight text-[#F1F3F5] sm:text-5xl">
                Built for PC gamers, indie studios, and Windows .exe creators.
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#98A2B3] sm:text-base">
                Browse verified games and apps priced in <span className="font-medium text-[#F1F3F5]">KSh</span>, redeem official EXALT gift cards, and launch everything from one standalone desktop client.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  onClick={onDownloadLauncher}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-sm font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Windows Launcher</span>
                </button>
                <button
                  onClick={onOpenDevelopers}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.03] px-5 py-2.5 text-sm font-medium text-[#F1F3F5] transition-colors hover:border-white/30 hover:bg-white/[0.07] whitespace-nowrap shrink-0"
                >
                  <span>Apply as Developer</span>
                  <ArrowRight className="h-4 w-4 text-[#B8FF2C]" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 border-t border-white/[0.08] pt-5 text-xs lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <div>
                <p className="font-mono text-lg font-semibold text-[#F1F3F5]">KSh</p>
                <p className="mt-0.5 text-[#98A2B3]">Local wallet pricing</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold text-[#B8FF2C]">4 GB</p>
                <p className="mt-0.5 text-[#98A2B3]">Max direct build size</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold text-[#F1F3F5]">.EXE</p>
                <p className="mt-0.5 text-[#98A2B3]">Games &amp; desktop apps</p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Storefront Controls */}
      <section className="space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#111419] p-1">
            {(
              [
                ['all', 'All releases'],
                ['featured', 'Featured'],
                ['games', 'Games'],
                ['apps', 'Apps (.exe)'],
                ['sales', 'On sale'],
                ['african', 'African'],
                ['early_access', 'Early access'],
                ['demo', 'Demos'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setCollection(key)}
                className={`min-h-10 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  collection === key
                    ? 'bg-[#B8FF2C] text-[#090B0E]'
                    : 'text-[#98A2B3] hover:text-[#F1F3F5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search games or studios..."
                className="min-h-10 w-full rounded-lg border border-white/[0.08] bg-[#111419] py-2 pl-9 pr-3 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
              />
            </div>

            <select
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              aria-label="Filter by genre"
              className="min-h-10 rounded-lg border border-white/[0.08] bg-[#111419] px-3 py-2 text-xs font-medium text-[#F1F3F5] focus:border-[#B8FF2C] focus:outline-none"
            >
              {GAME_GENRES.map((g) => (
                <option key={g} value={g}>
                  {g === 'All' ? 'All genres' : g}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as StoreSortOption)}
              aria-label="Sort releases"
              className="min-h-10 rounded-lg border border-white/[0.08] bg-[#111419] px-3 py-2 text-xs font-medium text-[#F1F3F5] focus:border-[#B8FF2C] focus:outline-none"
            >
              <option value="featured">Sort: Featured</option>
              <option value="newest">Sort: Newest</option>
              <option value="price_asc">Sort: Price Low → High</option>
            </select>
          </div>
        </div>

        {/* Game Grid */}
        {filteredGames.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#111419] px-6 py-20 text-center">
            {games.length === 0 ? (
              <div className="mx-auto max-w-md space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#B8FF2C]">Catalog Ready</p>
                <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">
                  New releases will appear here
                </h2>
                <p className="text-sm leading-relaxed text-[#98A2B3]">
                  Once approved developers or admins publish games and Windows <code className="font-mono text-[#D0D5DD]">.exe</code> apps, they go live right here in the storefront.
                </p>
              </div>
            ) : (
              <>
                <p className="text-sm font-medium text-[#F1F3F5]">No matching releases found</p>
                <p className="mt-1 text-xs text-[#98A2B3]">Adjust your search term, genre, or collection filter.</p>
                <button
                  onClick={() => {
                    setSearch('');
                    setGenre('All');
                    setCollection('all');
                    setSortBy('featured');
                  }}
                  className="mt-4 rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/5"
                >
                  Reset filters
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredGames.map((game) => {
              const isOwned = ownedIds.has(game.id);
              const isWished = wishlistIds.has(game.id);
              const isBusy = claimingId === game.id;

              return (
                <article
                  key={game.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111419] transition-transform duration-200 hover:-translate-y-0.5 hover:border-white/20"
                >
                  <button
                    onClick={() => onSelectGame(game)}
                    className="relative aspect-[4/3] w-full overflow-hidden bg-[#090B0E] text-left"
                  >
                    <GameCover game={game} className="transition-transform duration-300 group-hover:scale-[1.03]" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#090B0E]/60 via-transparent to-transparent" />
                  </button>

                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#98A2B3]">
                      <span className="truncate">
                        {game.releaseKind === 'app' ? 'App (.exe)' : game.genre} · {DISTRIBUTION_LABELS[game.distributionType] || 'Free'}
                      </span>
                      <span className="shrink-0 font-mono text-[#B8FF2C] tabular-nums">
                        {game.priceUsd > 0 && game.discountPercent < 100 ? (
                          game.discountPercent > 0 ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-[#667085] line-through">{formatKsh(game.priceUsd)}</span>
                              <span className="text-amber-300">-{game.discountPercent}%</span>
                              <span>{formatKsh(game.priceUsd * (1 - game.discountPercent / 100))}</span>
                            </span>
                          ) : (
                            formatKsh(game.priceUsd)
                          )
                        ) : (
                          'Free'
                        )}
                      </span>
                    </div>

                    <button
                      onClick={() => onSelectGame(game)}
                      className="mt-1.5 text-left font-display text-2xl font-semibold leading-tight tracking-tight text-[#F1F3F5] transition-colors group-hover:text-[#B8FF2C]"
                    >
                      {game.title}
                    </button>

                    <p className="mt-1 text-xs text-[#98A2B3]">
                      {game.developerName}
                      {game.isAfrican && game.regionOrigin ? ` · ${game.regionOrigin}` : ''}
                    </p>

                    <p className="mt-2.5 line-clamp-2 flex-1 text-sm leading-relaxed text-[#98A2B3]">
                      {game.summary}
                    </p>

                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                      <span className="text-xs text-[#98A2B3]">
                        v{game.version}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => onToggleWishlist(game)}
                          className="rounded-lg border border-white/[0.08] p-2 text-[#98A2B3] transition-colors hover:bg-white/5 hover:text-[#F1F3F5]"
                          aria-label={isWished ? `Remove ${game.title} from wishlist` : `Add ${game.title} to wishlist`}
                        >
                          <Heart className={`h-4 w-4 ${isWished ? 'fill-[#B8FF2C] text-[#B8FF2C]' : ''}`} />
                        </button>
                        {isOwned ? (
                          <button
                            onClick={onDownloadLauncher}
                            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0"
                          >
                            In library
                          </button>
                        ) : getFinalPrice(game) > 0 ? (
                          <button
                            onClick={() => onSelectGame(game)}
                            className="rounded-lg bg-[#B8FF2C] px-3.5 py-1.5 text-xs font-semibold tabular-nums text-[#090B0E] transition-colors hover:bg-[#CAFF5C] whitespace-nowrap shrink-0"
                          >
                            Buy {formatKsh(getFinalPrice(game))}
                          </button>
                        ) : (
                          <button
                            onClick={() => onClaimGame(game)}
                            disabled={isBusy}
                            className="rounded-lg bg-[#B8FF2C] px-3.5 py-1.5 text-xs font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] disabled:opacity-60 whitespace-nowrap shrink-0"
                          >
                            {isBusy ? 'Adding...' : 'Claim'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Sales & Promo Codes */}
      {promotions.length > 0 && (
        <section className="rounded-2xl border border-[#B8FF2C]/20 bg-[#111419] p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-4">
            <div>
              <p className="text-xs font-medium text-[#B8FF2C]">Storefront Deals</p>
              <h2 className="font-display mt-1 text-2xl font-bold text-[#F1F3F5] sm:text-3xl">Active promo codes</h2>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {promotions.map((p) => (
              <div key={p.code} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#090B0E] p-4">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-bold text-[#B8FF2C]">{p.code}</p>
                  <p className="mt-0.5 truncate text-xs text-[#98A2B3]">
                    {p.discountPercent}% off{p.label ? ` · ${p.label}` : ''}
                    {p.expiresAt ? ` · Exp. ${p.expiresAt}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => {
                    void navigator.clipboard?.writeText(p.code);
                    onNotify?.(`Copied promo code ${p.code}.`);
                  }}
                  className="rounded-lg border border-white/10 p-2 text-[#D0D5DD] hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C] shrink-0"
                  title="Copy promo code"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Latest News & Media */}
      {announcements.length > 0 && (
        <section className="space-y-5">
          <div>
            <p className="text-xs font-medium text-[#B8FF2C]">Announcements & Spotlights</p>
            <h2 className="font-display mt-1 text-3xl font-bold tracking-tight text-[#F1F3F5]">Latest News & Media</h2>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {announcements.slice(0, 3).map((item) => {
              const video = item.mediaType === 'video' ? getVideoEmbedUrl(item.mediaUrl) : null;
              return (
                <article
                  key={item.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111419]"
                >
                  {item.mediaType === 'image' && isSafeHttpUrl(item.mediaUrl) && (
                    <img
                      src={item.mediaUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="aspect-video w-full object-cover bg-[#090B0E]"
                    />
                  )}
                  {video && (
                    video.kind === 'iframe' ? (
                      <iframe
                        src={video.src}
                        title={item.title}
                        className="aspect-video w-full bg-black"
                        allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    ) : (
                      <video src={video.src} controls className="aspect-video w-full bg-black" />
                    )
                  )}
                  <div className="flex flex-1 flex-col p-5">
                    <p className="text-xs text-[#98A2B3]">
                      <span className="capitalize text-[#B8FF2C]">{item.category || 'news'}</span>
                      {item.pinned && <span> · Pinned</span>}
                      {item.createdAt && <span> · {formatShortDate(item.createdAt)}</span>}
                    </p>
                    <h3 className="font-display mt-1.5 text-2xl font-semibold leading-tight text-[#F1F3F5]">
                      {item.title}
                    </h3>
                    <p className="mt-2 line-clamp-3 flex-1 text-sm leading-relaxed text-[#98A2B3]">
                      {item.body}
                    </p>
                    {item.ctaLabel && isSafeHttpUrl(item.ctaUrl) && (
                      <a
                        href={item.ctaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-4 inline-flex items-center gap-1.5 self-start text-xs font-medium text-[#B8FF2C] hover:underline"
                      >
                        <span>{item.ctaLabel}</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* African Studios Spotlight */}
      {africanGames.length > 0 && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-6 sm:p-10">
          <div className="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-6 md:flex-row md:items-end">
            <div>
              <p className="text-xs font-medium text-[#B8FF2C]">Featured creators</p>
              <h2 className="font-display text-balance mt-1 text-3xl font-bold tracking-tight text-[#F1F3F5] sm:text-4xl">
                Independent games built across Africa
              </h2>
              <p className="mt-2 max-w-2xl text-sm text-[#98A2B3]">
                Independent PC games & Windows .exe apps built across Africa — free claims and wallet-backed releases verified for direct download.
              </p>
            </div>
            <button
              onClick={() => setCollection('african')}
              className="self-start text-sm font-medium text-[#B8FF2C] underline-offset-4 hover:underline md:self-auto whitespace-nowrap shrink-0"
            >
              Browse African catalog ({africanGames.length})
            </button>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {africanGames.slice(0, 4).map((g) => (
              <button
                key={g.id}
                onClick={() => onSelectGame(g)}
                className="flex flex-col items-start rounded-xl border border-white/[0.06] bg-[#090B0E]/60 p-4 text-left transition-colors hover:border-white/20"
              >
                <span className="text-xs text-[#98A2B3]">{g.regionOrigin || 'Africa'}</span>
                <span className="font-display mt-1 text-xl font-semibold text-[#F1F3F5]">{g.title}</span>
                <span className="mt-0.5 text-xs text-[#667085]">{g.developerName}</span>
                <span className="mt-3 text-xs font-medium tabular-nums text-[#B8FF2C]">
                  {getFinalPrice(g) > 0 ? formatKsh(getFinalPrice(g)) : 'Free to claim'}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {/* Automatic Africa Gaming Wire with Images & Slides */}
      <AfricaNewsSlider
        items={africaNews}
        loading={newsBusy}
        onRefresh={() => void refreshAfricaWire(true)}
        title="Africa Gaming News"
      />
    </div>
  );
}
