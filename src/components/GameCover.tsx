import { useEffect, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { GameRecord } from '../../shared/types.ts';
import { normalizeMediaUrl } from '../lib/media.ts';

interface GameCoverProps {
  game: Pick<GameRecord, 'title' | 'genre' | 'developerName' | 'coverImage' | 'regionOrigin'>;
  className?: string;
  showTitleFallback?: boolean;
}

const GENRE_ACCENTS: Record<string, string> = {
  Action: 'from-[#1f2419] via-[#13171d] to-[#0b0d11]',
  Racing: 'from-[#1a222b] via-[#12161d] to-[#0b0d11]',
  RPG: 'from-[#1d1c24] via-[#12151a] to-[#090b0e]',
  Strategy: 'from-[#221c18] via-[#14161a] to-[#0b0d11]',
  Stealth: 'from-[#151e24] via-[#101419] to-[#090b0e]',
  Shooter: 'from-[#1f2023] via-[#12151a] to-[#090b0e]',
  Adventure: 'from-[#18221e] via-[#111519] to-[#090b0e]',
  Indie: 'from-[#1c2026] via-[#12151a] to-[#090b0e]',
};

export function GameCover({ game, className = '', showTitleFallback = true }: GameCoverProps) {
  const [failed, setFailed] = useState(false);
  const src = normalizeMediaUrl(game.coverImage);
  const gradient = GENRE_ACCENTS[game.genre] || GENRE_ACCENTS.Indie;

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`relative flex flex-col justify-between overflow-hidden bg-gradient-to-br ${gradient} p-5 ${className}`}
        role="img"
        aria-label={`${game.title} cover artwork`}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
        <div className="relative flex items-center justify-between text-xs text-[#98A2B3]">
          <span>{game.genre}</span>
          <Gamepad2 className="h-4 w-4 text-[#B8FF2C]/80" aria-hidden="true" />
        </div>
        {showTitleFallback && (
          <div className="relative">
            <p className="font-display text-3xl font-bold leading-none tracking-tight text-[#F1F3F5]">
              {game.title}
            </p>
            <p className="mt-1.5 text-xs text-[#98A2B3]">
              {game.developerName}
              {game.regionOrigin ? ` · ${game.regionOrigin}` : ''}
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={game.title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`h-full w-full object-cover ${className}`}
      loading="lazy"
    />
  );
}
