export type RegionCode = 'GLOBAL' | 'KE' | 'NG' | 'ZA' | 'GH' | 'EU';
export type ReleaseKind = 'game' | 'app';
export type GameGenre =
  | 'Action'
  | 'Racing'
  | 'RPG'
  | 'Strategy'
  | 'Stealth'
  | 'Shooter'
  | 'Adventure'
  | 'Indie'
  | 'App'
  | 'Tools';

export type DistributionType = 'free' | 'paid' | 'demo' | 'early_access' | 'free_weekend';
export const DEVELOPER_COINS_PER_USD = 100;
export const DEVELOPER_REVENUE_SHARE_PERCENT = 80;
export const KSH_PER_USD = 129;

export function usdToKsh(usd: number): number {
  return Math.round((Number(usd) || 0) * KSH_PER_USD);
}

export function kshToUsd(ksh: number): number {
  return Number(((Number(ksh) || 0) / KSH_PER_USD).toFixed(2));
}

export function formatKsh(usd: number, options?: { signed?: boolean; freeLabel?: boolean }): string {
  const ksh = usdToKsh(usd);
  if (options?.freeLabel && ksh <= 0) return 'Free';
  const sign = options?.signed ? (ksh > 0 ? '+' : ksh < 0 ? '-' : '') : ksh < 0 ? '-' : '';
  return `${sign}KSh ${Math.abs(ksh).toLocaleString('en-KE')}`;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type DownloadMethod = 'upload' | 'external';

export interface SystemSpecs {
  os: string;
  cpu: string;
  ram: string;
  gpu: string;
  storage: string;
}

export interface GameRecord {
  id: string;
  developerUid: string;
  developerName: string;
  publisherName?: string;
  title: string;
  slug: string;
  summary: string;
  description: string;
  releaseKind?: ReleaseKind;
  fileFormat?: string;
  genre: GameGenre;
  regionOrigin?: string;
  isAfrican: boolean;
  distributionType: DistributionType;
  priceUsd: number;
  discountPercent: number;
  coverImage: string;
  bannerImage: string;
  logoUrl?: string;
  screenshots?: string[];
  trailerUrl?: string;
  supportedOs: string[];
  minSpecs?: SystemSpecs;
  recSpecs?: SystemSpecs;
  version: string;
  downloadMethod: DownloadMethod;
  downloadUrl?: string;
  downloadHost?: string;
  checksumSha256?: string;
  fileSizeMb?: number;
  isDirectPackage: boolean;
  launcherOnly?: boolean;
  approvalStatus: ApprovalStatus;
  featured: boolean;
  releaseDate?: string;
  trendingScore?: number;
  downloadsCount?: number;
  ratingAvg?: number;
  ratingCount?: number;
  isUpcoming?: boolean;
  source?: 'catalog' | 'firestore';
}

export interface LinkVerificationResult {
  valid: boolean;
  isDirectPackage: boolean;
  classification: 'direct_package' | 'webpage' | 'blocked' | 'unreachable';
  finalUrl: string;
  host: string;
  statusCode?: number;
  contentType?: string;
  contentLengthBytes?: number;
  contentDisposition?: string;
  detectedExtension?: string;
  reason: string;
  checkedAt: string;
}

export interface LibraryEntry {
  id: string;
  userId: string;
  gameId: string;
  gameTitle: string;
  coverImage?: string;
  logoUrl?: string;
  checksumSha256?: string;
  version?: string;
  lastVerifiedAt?: string;
  ownershipStatus: 'owned' | 'wishlist';
  installed: boolean;
  favorite: boolean;
  playtimeMinutes: number;
}

export interface ReviewRecord {
  id: string;
  gameId: string;
  authorUid: string;
  authorName: string;
  rating: number;
  recommended: boolean;
  title: string;
  body: string;
}

export interface CommunityPostRecord {
  id: string;
  gameId: string;
  authorUid: string;
  authorName: string;
  category: 'discussion' | 'guide' | 'bug_report' | 'announcement';
  title: string;
  body: string;
}

export interface DeveloperStudioRecord {
  id: string;
  ownerUid: string;
  studioName: string;
  country: string;
  website?: string;
  bio?: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface ReportRecord {
  id: string;
  reporterUid: string;
  targetType: 'game' | 'review' | 'post' | 'user';
  targetId: string;
  reason: string;
  details?: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
}

export type AnnouncementCategory = 'news' | 'media' | 'sale' | 'update';
export type AnnouncementMediaType = 'none' | 'image' | 'video';

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  authorUid: string;
  authorName?: string;
  category?: AnnouncementCategory;
  mediaType?: AnnouncementMediaType;
  mediaUrl?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  pinned?: boolean;
  createdAt?: string;
}

export interface PromotionRecord {
  code: string;
  discountPercent: number;
  active: boolean;
  label?: string;
  expiresAt?: string;
  createdBy: string;
}

export interface AdminUserSummary {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  bio?: string;
  region: RegionCode;
  visibility: 'public' | 'friends' | 'private';
  createdAt?: string;
  walletBalanceUsd: number;
  pointsBalance: number;
  lifetimePointsEarned: number;
  developerCoinsBalance?: number;
  email?: string;
  preferredCurrency?: string;
}

export interface DeveloperWalletRecord {
  developerUid: string;
  coinsBalance: number;
  lifetimeCoinsEarned: number;
  totalSalesCount: number;
  grossRevenueUsd: number;
  lastOrderId?: string;
}

export interface DeveloperCoinEventRecord {
  id: string;
  orderId: string;
  developerUid: string;
  buyerUid: string;
  gameId: string;
  gameTitle: string;
  amountUsd: number;
  coinsEarned: number;
  createdAt?: string;
}

export interface AuditLogRecord {
  id: string;
  actorUid: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}

export interface FriendRequestRecord {
  id: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  status: 'pending' | 'accepted' | 'declined';
}

export interface PublicPlayerSummary {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  region: RegionCode;
  bio?: string;
}

export type PlayerProfileVisibility = 'public' | 'friends' | 'private';

export interface PlayerSocialLinks {
  website?: string;
  discord?: string;
  twitch?: string;
  youtube?: string;
}

export interface PlayerProfileGame {
  id: string;
  title: string;
  coverImage?: string;
  logoUrl?: string;
}

export interface PlayerProfileAchievement {
  id: string;
  title: string;
  pointsReward: number;
}

export interface PlayerProfileRecord extends PublicPlayerSummary {
  visibility: PlayerProfileVisibility;
  socialLinks: PlayerSocialLinks;
  currentlyPlayingGameId?: string;
  currentlyPlaying?: PlayerProfileGame;
  showOwnedGames: boolean;
  showWishlist: boolean;
  showAchievements: boolean;
  showCurrentlyPlaying: boolean;
  showSocialLinks: boolean;
  ownedGames: PlayerProfileGame[];
  wishlist: PlayerProfileGame[];
  achievements: PlayerProfileAchievement[];
  friendStatus: 'none' | 'pending_sent' | 'pending_received' | 'accepted';
  detailsUnavailable?: boolean;
}

export interface PlayerProfileUpdate {
  displayName: string;
  handle: string;
  avatarUrl: string;
  bio: string;
  region: RegionCode;
  visibility: PlayerProfileVisibility;
  socialLinks: PlayerSocialLinks;
  currentlyPlayingGameId: string;
  showOwnedGames: boolean;
  showWishlist: boolean;
  showAchievements: boolean;
  showCurrentlyPlaying: boolean;
  showSocialLinks: boolean;
}

export type GameInviteStatus = 'pending' | 'accepted' | 'declined';

export interface GameInviteRecord {
  id: string;
  fromUid: string;
  fromName: string;
  fromHandle?: string;
  toUid: string;
  toName: string;
  gameId: string;
  gameTitle: string;
  message?: string;
  status: GameInviteStatus;
  createdAt?: string;
}

export type NotificationType =
  | 'game_invite'
  | 'friend_request'
  | 'chat_message'
  | 'game_gift'
  | 'family_invite'
  | 'dev_approved'
  | 'dev_rejected'
  | 'game_approved'
  | 'game_rejected'
  | 'dev_announcement'
  | 'system';

export interface NotificationRecord {
  id: string;
  userId: string;
  fromUid?: string;
  fromName?: string;
  type: NotificationType;
  title: string;
  body: string;
  refId?: string;
  gameId?: string;
  read: boolean;
  createdAt?: string;
}

export interface AcceptedFriendSummary {
  requestId: string;
  uid: string;
  displayName: string;
}

export interface ChatThreadRecord {
  id: string;
  participants: string[];
  participantNames: Record<string, string>;
  lastMessage: string;
  lastSenderUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ChatMessageRecord {
  id: string;
  threadId: string;
  senderUid: string;
  senderName: string;
  body: string;
  createdAt?: string;
}

export interface FamilyGroupRecord {
  id: string;
  ownerUid: string;
  ownerName: string;
  name: string;
  memberUids: string[];
  memberNames: Record<string, string>;
  createdAt?: string;
  updatedAt?: string;
}

export interface FamilyShareRecord {
  id: string;
  groupId: string;
  ownerUid: string;
  ownerName: string;
  gameId: string;
  gameTitle: string;
  coverImage?: string;
  version?: string;
  createdAt?: string;
}

export type GameGiftStatus = 'pending' | 'accepted' | 'declined';

export interface GameGiftRecord {
  id: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  gameId: string;
  gameTitle: string;
  coverImage?: string;
  logoUrl?: string;
  message?: string;
  amountUsd: number;
  paymentMethod: 'free' | 'wallet_balance';
  orderId?: string;
  status: GameGiftStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface AfricaNewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  publishedAt: string;
  region?: string;
  category?: string;
  imageUrl?: string;
  isEditorial?: boolean;
}

export interface LauncherMirror {
  id: string;
  name: string;
  kind: 'exe' | 'zip' | 'script' | 'preview';
  url: string;
  available: boolean;
  description: string;
  sizeHint?: string;
}

export interface LauncherReleaseConfig {
  installerUrl: string;
  version?: string;
  releaseNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface WalletRecord {
  userId: string;
  balanceUsd: number;
  pointsBalance: number;
  lifetimePointsEarned: number;
  currency: 'USD';
  depositsEnabled: false;
  lastTxId?: string;
}

export interface WalletTransactionRecord {
  id: string;
  txId: string;
  userId: string;
  txType: 'voucher' | 'achievement' | 'admin_adjust' | 'purchase';
  amountUsd: number;
  points: number;
  description: string;
  refId: string;
  createdAt?: string;
}

export type VoucherCardTheme = 'lime' | 'gold' | 'graphite' | 'ember';

export interface VoucherRecord {
  code: string;
  rewardType: 'wallet' | 'points' | 'both';
  walletAmountUsd: number;
  pointsAmount: number;
  maxUses: number;
  usedCount: number;
  active: boolean;
  note?: string;
  expiresAt?: string;
  cardTheme?: VoucherCardTheme;
  createdBy: string;
}

export interface VoucherRedemptionRecord {
  id: string;
  userId: string;
  voucherCode: string;
  walletAmountUsd: number;
  pointsAmount: number;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  pointsReward: number;
  category: 'library' | 'playtime' | 'community' | 'rewards' | 'creator';
}

export interface UserAchievementRecord {
  id: string;
  userId: string;
  achievementId: string;
  title: string;
  pointsReward: number;
  gameId?: string;
}

export const PLATFORM_ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: 'first_claim',
    title: 'First Claim',
    description: 'Claim your first free game or .exe app into your EXALT library.',
    pointsReward: 50,
    category: 'library',
  },
  {
    id: 'explorer_3',
    title: 'Catalog Explorer',
    description: 'Collect 3 or more releases in your personal library.',
    pointsReward: 100,
    category: 'library',
  },
  {
    id: 'app_runner',
    title: 'Utility Pioneer',
    description: 'Add or track a Windows .exe application in your library.',
    pointsReward: 50,
    category: 'library',
  },
  {
    id: 'voucher_redeemed',
    title: 'Code Breaker',
    description: 'Redeem your first official EXALT voucher code.',
    pointsReward: 100,
    category: 'rewards',
  },
  {
    id: 'hour_club',
    title: 'First Hour',
    description: 'Log at least 60 minutes of total playtime across your library.',
    pointsReward: 150,
    category: 'playtime',
  },
  {
    id: 'marathoner',
    title: 'Dedicated Player',
    description: 'Reach 10 hours (600 minutes) of tracked playtime.',
    pointsReward: 300,
    category: 'playtime',
  },
  {
    id: 'first_review',
    title: 'Critic Voice',
    description: 'Publish your first review on a game or app page.',
    pointsReward: 75,
    category: 'community',
  },
  {
    id: 'community_voice',
    title: 'Hub Contributor',
    description: 'Start a discussion thread, guide, or bug report.',
    pointsReward: 75,
    category: 'community',
  },
  {
    id: 'developer_launch',
    title: 'Builder Badge',
    description: 'Submit a real game or .exe app through the Developer Portal.',
    pointsReward: 200,
    category: 'creator',
  },
];

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  titleMax: 100,
  summaryMin: 10,
  summaryMax: 260,
  descriptionMin: 20,
  descriptionMax: 3000,
  reviewTitleMax: 120,
  reviewBodyMax: 2000,
  postTitleMax: 140,
  postBodyMax: 3000,
  bioMax: 400,
  studioNameMax: 80,
} as const;

export const MAX_UPLOAD_SIZE_MB = 4096;
export const MAX_UPLOAD_SIZE_BYTES = 4 * 1024 * 1024 * 1024;


