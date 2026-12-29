import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Pause, Play, RefreshCw } from 'lucide-react';
import type { AfricaNewsItem } from '../../shared/types.ts';
import { formatShortDate, isSafeHttpUrl } from '../lib/media.ts';

const LOCAL_SLIDE_FALLBACKS = [
  '/news/esports.jpg',
  '/news/indie_dev.jpg',
  '/news/expo.jpg',
  '/news/console_mobile.jpg',
];

function resolveFallbackForItem(item: AfricaNewsItem, index: number): string {
  const hay = `${item.title} ${item.category || ''} ${item.summary}`;
  if (/esport|tournament|arena|championship|league|cup/i.test(hay)) return '/news/esports.jpg';
  if (/expo|event|summit|conference|festival|showcase/i.test(hay)) return '/news/expo.jpg';
  if (/studio|indie|dev|developer|unity|unreal/i.test(hay)) return '/news/indie_dev.jpg';
  return LOCAL_SLIDE_FALLBACKS[index % LOCAL_SLIDE_FALLBACKS.length];
}

function NewsImage({
  item,
  index,
  className = '',
}: {
  item: AfricaNewsItem;
  index: number;
  className?: string;
}) {
  const fallback = resolveFallbackForItem(item, index);
  const initialSrc =
    item.imageUrl && (item.imageUrl.startsWith('/news/') || isSafeHttpUrl(item.imageUrl))
      ? item.imageUrl
      : fallback;
  const [src, setSrc] = useState(initialSrc);

  useEffect(() => {
    setSrc(initialSrc);
  }, [initialSrc]);

  return (
    <img
      src={src}
      alt={item.title}
      referrerPolicy="no-referrer"
      onError={() => {
        if (src !== fallback) setSrc(fallback);
      }}
      className={className}
    />
  );
}

interface AfricaNewsSliderProps {
  items: AfricaNewsItem[];
  loading: boolean;
  onRefresh: () => void;
  title?: string;
  showGrid?: boolean;
  intervalMs?: number;
}

export function AfricaNewsSlider({
  items,
  loading,
  onRefresh,
  title = 'Africa Gaming News',
  showGrid = false,
  intervalMs = 6000,
}: AfricaNewsSliderProps) {
  const slides = useMemo(() => items.slice(0, 6), [items]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (activeIndex >= slides.length && slides.length > 0) {
      setActiveIndex(0);
    }
  }, [slides.length, activeIndex]);

  useEffect(() => {
    if (slides.length <= 1 || paused || hovered) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [slides.length, paused, hovered, intervalMs]);

  const current = slides[activeIndex];
  const hasEditorialOnly = slides.length > 0 && slides.every((s) => s.isEditorial);

  function goPrev() {
    if (slides.length === 0) return;
    setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
  }

  function goNext() {
    if (slides.length === 0) return;
    setActiveIndex((prev) => (prev + 1) % slides.length);
  }

  return (
    <section
      className="space-y-5"
      aria-label={title}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') goPrev();
        if (e.key === 'ArrowRight') goNext();
      }}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-[#B8FF2C]">
            {hasEditorialOnly ? 'Editorial Spotlight' : 'Auto-updated African gaming wire'}
          </p>
          <h2 className="font-display mt-1 text-2xl font-bold tracking-tight text-[#F1F3F5] sm:text-3xl">
            {title}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {slides.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/12 bg-[#111419] text-[#D0D5DD] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#F1F3F5] sm:h-9 sm:w-9"
                aria-label={paused ? 'Resume slideshow' : 'Pause slideshow'}
                title={paused ? 'Resume slideshow' : 'Pause slideshow'}
              >
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={goPrev}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/12 bg-[#111419] text-[#D0D5DD] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#F1F3F5] sm:h-9 sm:w-9"
                aria-label="Previous slide"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={goNext}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/12 bg-[#111419] text-[#D0D5DD] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#F1F3F5] sm:h-9 sm:w-9"
                aria-label="Next slide"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/12 bg-[#111419] px-3.5 py-2 text-xs font-medium text-[#D0D5DD] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#F1F3F5] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Main Slide Carousel */}
      {!current ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111419] px-6 py-12 text-center text-sm text-[#98A2B3]">
          {loading
            ? 'Loading African gaming stories...'
            : 'No stories available right now. Click Refresh to check again.'}
        </div>
      ) : (
        <div
          className="space-y-3"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <div className="relative aspect-[16/9] min-h-[280px] max-h-[460px] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#090B0E] sm:aspect-[21/9] sm:min-h-0">
            {slides.map((slide, idx) => {
              const isActive = idx === activeIndex;
              return (
                <article
                  key={slide.id}
                  aria-hidden={!isActive}
                  className={`absolute inset-0 transition-opacity duration-500 ease-out ${
                    isActive ? 'z-10 opacity-100' : 'pointer-events-none z-0 opacity-0'
                  }`}
                >
                  <NewsImage
                    item={slide}
                    index={idx}
                    className={`h-full w-full object-cover transition-transform duration-700 ease-out ${
                      isActive ? 'scale-100' : 'scale-[1.03]'
                    }`}
                  />
                  {/* Measured contrast scrims */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#090B0E] via-[#090B0E]/60 to-transparent" />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#090B0E]/90 via-[#090B0E]/35 to-transparent" />

                  <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end p-5 sm:p-8 lg:p-10">
                    <div className="max-w-2xl">
                      <p className="text-xs font-medium text-[#B8FF2C]">
                        <span>{slide.source}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-[#D0D5DD]">{slide.region || 'Africa'}</span>
                        {slide.category && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="text-[#D0D5DD]">{slide.category}</span>
                          </>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums text-[#98A2B3]">
                          {formatShortDate(slide.publishedAt)}
                        </span>
                      </p>

                      <h3 className="font-display text-balance mt-2 text-2xl font-bold leading-tight tracking-tight text-[#F1F3F5] sm:text-3xl lg:text-4xl">
                        {slide.title}
                      </h3>

                      <p className="mt-2 line-clamp-2 max-w-xl text-sm leading-relaxed text-[#D0D5DD]">
                        {slide.summary}
                      </p>

                      <div className="mt-5 flex flex-wrap items-center gap-4">
                        {isSafeHttpUrl(slide.url) && (
                          <a
                            href={slide.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] whitespace-nowrap shrink-0"
                          >
                            <span>{slide.isEditorial ? 'Explore source' : 'Read full story'}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <span className="font-mono text-xs tabular-nums text-[#98A2B3]">
                          {String(activeIndex + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Clickable Thumbnail Strip */}
          {slides.length > 1 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {slides.slice(0, 4).map((slide, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`group flex items-center gap-3 overflow-hidden rounded-xl border p-2 text-left transition-colors ${
                      isActive
                        ? 'border-[#B8FF2C]/70 bg-[#151A22]'
                        : 'border-white/[0.08] bg-[#111419] hover:border-white/25'
                    }`}
                  >
                    <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-[#090B0E]">
                      <NewsImage
                        item={slide}
                        index={idx}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-[11px] font-medium ${isActive ? 'text-[#B8FF2C]' : 'text-[#98A2B3]'}`}>
                        {slide.category || slide.region || slide.source}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs font-medium leading-snug text-[#F1F3F5]">
                        {slide.title}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Optional Extended Article Grid with Images */}
      {showGrid && items.length > 0 && (
        <div className="grid grid-cols-1 gap-5 pt-2 md:grid-cols-2 lg:grid-cols-3">
          {items.slice(0, 6).map((item, idx) => (
            <article
              key={`grid_${item.id}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111419] transition-colors hover:border-white/20"
            >
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#090B0E]">
                <NewsImage
                  item={item}
                  index={idx}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#090B0E]/65 via-transparent to-transparent" />
              </div>
              <div className="flex flex-1 flex-col p-5">
                <p className="text-xs text-[#98A2B3]">
                  <span className="font-medium text-[#B8FF2C]">{item.source}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{item.region || 'Africa'}</span>
                </p>
                <h3 className="font-display mt-1.5 line-clamp-2 text-xl font-semibold leading-snug text-[#F1F3F5]">
                  {item.title}
                </h3>
                <p className="mt-2 line-clamp-3 flex-1 text-xs leading-relaxed text-[#98A2B3]">
                  {item.summary}
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs text-[#667085]">
                  <span className="tabular-nums">{formatShortDate(item.publishedAt)}</span>
                  {isSafeHttpUrl(item.url) && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#B8FF2C] hover:underline"
                    >
                      <span>Read story</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
