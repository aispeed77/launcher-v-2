import type { GameRecord } from '../../shared/types.ts';

// Sample games removed: storefront strictly displays real approved games and .exe apps from Firestore.
export const CATALOG_GAMES: GameRecord[] = [];

export const GAME_GENRES = [
  'All',
  'Action',
  'Racing',
  'RPG',
  'Strategy',
  'Stealth',
  'Shooter',
  'Adventure',
  'Indie',
  'App',
  'Tools',
] as const;

export const DISTRIBUTION_LABELS: Record<string, string> = {
  free: 'Free game',
  paid: 'Paid release',
  demo: 'Playable demo',
  early_access: 'Early access',
  free_weekend: 'Free weekend',
};

