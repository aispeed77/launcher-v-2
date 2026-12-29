import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  increment,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { ADMIN_EMAIL, db, handleFirestoreError, OperationType } from './firebase.ts';
import { exaltApiUrl } from './api.ts';
import type {
  AcceptedFriendSummary,
  AdminUserSummary,
  AnnouncementCategory,
  AnnouncementMediaType,
  AnnouncementRecord,
  AuditLogRecord,
  ChatMessageRecord,
  ChatThreadRecord,
  CommunityPostRecord,
  DeveloperCoinEventRecord,
  DeveloperStudioRecord,
  DeveloperWalletRecord,
  FamilyGroupRecord,
  FamilyShareRecord,
  FriendRequestRecord,
  GameGiftRecord,
  GameInviteRecord,
  GameRecord,
  LauncherReleaseConfig,
  LibraryEntry,
  NotificationRecord,
  NotificationType,
  PlayerProfileRecord,
  PlayerProfileUpdate,
  PlayerSocialLinks,
  PromotionRecord,
  PublicPlayerSummary,
  RegionCode,
  ReportRecord,
  ReviewRecord,
  SystemSpecs,
  UserAchievementRecord,
  VoucherCardTheme,
  VoucherRecord,
  WalletRecord,
  WalletTransactionRecord,
} from '../../shared/types.ts';
import {
  BLUEPRINT_LIMITS,
  DEVELOPER_COINS_PER_USD,
  MAX_UPLOAD_SIZE_MB,
  PLATFORM_ACHIEVEMENTS,
  formatKsh,
} from '../../shared/types.ts';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.idMax);
  return cleaned || `id_${Date.now()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function postStoreApi(
  user: User,
  endpoint: 'purchases' | 'gifts',
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const idToken = await user.getIdToken();
  const response = await fetch(exaltApiUrl(`/api/store/${endpoint}`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    throw new Error(`Store API returned an invalid response (HTTP ${response.status}).`);
  }
  if (!isRecord(responseBody)) {
    throw new Error(`Store API returned an invalid response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(typeof responseBody.error === 'string' ? responseBody.error : 'The store request could not be completed.');
  }
  return responseBody;
}

function mapSpecs(raw: unknown): SystemSpecs | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const os = String(o.os || '').trim();
  const cpu = String(o.cpu || '').trim();
  const ram = String(o.ram || '').trim();
  const gpu = String(o.gpu || '').trim();
  const storage = String(o.storage || '').trim();
  if (!os && !cpu && !ram && !gpu && !storage) return undefined;
  return {
    os: os.slice(0, 120),
    cpu: cpu.slice(0, 120),
    ram: ram.slice(0, 64),
    gpu: gpu.slice(0, 120),
    storage: storage.slice(0, 64),
  };
}

export async function syncUserAccount(user: User, region: RegionCode = 'GLOBAL') {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    const displayName = (user.displayName || 'EXALT Player').slice(0, 60);
    const handle = sanitizeId((user.email?.split('@')[0] || displayName).toLowerCase()).slice(0, 32);

    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName,
        handle: handle.length >= 2 ? handle : `player_${uid.slice(0, 6)}`,
        avatarUrl: (user.photoURL || '').slice(0, 500),
        bio: 'PC gamer on EXALT.',
        region,
        visibility: 'public',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const privateRef = doc(db, 'users', uid, 'private', 'info');
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists() && user.email) {
      await setDoc(privateRef, {
        uid,
        email: user.email.slice(0, 180),
        preferredCurrency: 'USD',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

function isPlayerProfileVisibility(value: unknown): value is PlayerProfileRecord['visibility'] {
  return value === 'public' || value === 'friends' || value === 'private';
}

function isRegionCode(value: unknown): value is RegionCode {
  return value === 'GLOBAL' || value === 'KE' || value === 'NG' || value === 'ZA' || value === 'GH' || value === 'EU';
}

function mapProfileGames(value: unknown): PlayerProfileRecord['ownedGames'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.title !== 'string') return [];
    return [{
      id: entry.id,
      title: entry.title,
      coverImage: typeof entry.coverImage === 'string' ? entry.coverImage : undefined,
      logoUrl: typeof entry.logoUrl === 'string' ? entry.logoUrl : undefined,
    }];
  });
}

function mapProfileAchievements(value: unknown): PlayerProfileRecord['achievements'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.title !== 'string') return [];
    const pointsReward = Number(entry.pointsReward);
    return [{
      id: entry.id,
      title: entry.title,
      pointsReward: Number.isFinite(pointsReward) ? pointsReward : 0,
    }];
  });
}

async function fetchBasicPlayerProfile(uid: string, viewer?: User | null): Promise<PlayerProfileRecord> {
  const profileSnapshot = await getDoc(doc(db, 'users', uid));
  if (!profileSnapshot.exists()) {
    throw new Error('Player profile not found.');
  }

  const profile = profileSnapshot.data();
  const isOwner = viewer?.uid === uid;
  const visibility = isPlayerProfileVisibility(profile.visibility) ? profile.visibility : 'public';
  if (!isOwner && visibility !== 'public') {
    throw new Error('This player profile is not available.');
  }

  const libraryItems = isOwner
    ? (await getDocs(query(collection(db, 'libraryItems'), where('userId', '==', uid), limit(120))))
      .docs
      .map((item) => {
        const data = item.data();
        return {
          id: String(data.gameId || ''),
          title: String(data.gameTitle || 'Game').slice(0, 100),
          coverImage: typeof data.coverImage === 'string' ? data.coverImage : undefined,
          logoUrl: typeof data.logoUrl === 'string' ? data.logoUrl : undefined,
          ownershipStatus: data.ownershipStatus === 'owned' ? 'owned' as const : 'wishlist' as const,
        };
      })
      .filter((item) => item.id)
    : [];
  const achievements = isOwner
    ? (await getDocs(query(collection(db, 'userAchievements'), where('userId', '==', uid), limit(100))))
      .docs
      .map((achievement) => {
        const data = achievement.data();
        return {
          id: String(data.achievementId || achievement.id),
          title: String(data.title || 'Achievement').slice(0, 80),
          pointsReward: Number(data.pointsReward || 0),
        };
      })
      .sort((left, right) => right.pointsReward - left.pointsReward)
      .slice(0, 24)
    : [];

  const showCurrentlyPlaying = isOwner && profile.showCurrentlyPlaying !== false;
  const currentlyPlayingGameId = showCurrentlyPlaying && typeof profile.currentlyPlayingGameId === 'string'
    ? profile.currentlyPlayingGameId
    : undefined;
  const currentlyPlaying = currentlyPlayingGameId
    ? libraryItems.find((item) => item.id === currentlyPlayingGameId && item.ownershipStatus === 'owned')
    : undefined;
  const rawLinks = isRecord(profile.socialLinks) ? profile.socialLinks : {};
  const socialLinks: PlayerSocialLinks = {};
  for (const key of ['website', 'discord', 'twitch', 'youtube'] as const) {
    const value = rawLinks[key];
    if (typeof value !== 'string' || value.length > 300) continue;
    try {
      if (new URL(value).protocol === 'https:') socialLinks[key] = value;
    } catch {
      // Ignore malformed legacy profile links.
    }
  }

  return {
    uid,
    displayName: typeof profile.displayName === 'string' ? profile.displayName : 'EXALT Player',
    handle: typeof profile.handle === 'string' ? profile.handle : uid.slice(0, 8),
    avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : undefined,
    bio: typeof profile.bio === 'string' ? profile.bio : undefined,
    region: isRegionCode(profile.region) ? profile.region : 'GLOBAL',
    visibility,
    socialLinks,
    currentlyPlayingGameId: currentlyPlaying?.id,
    currentlyPlaying: currentlyPlaying
      ? { id: currentlyPlaying.id, title: currentlyPlaying.title, coverImage: currentlyPlaying.coverImage, logoUrl: currentlyPlaying.logoUrl }
      : undefined,
    showOwnedGames: isOwner && profile.showOwnedGames !== false,
    showWishlist: isOwner && profile.showWishlist !== false,
    showAchievements: isOwner && profile.showAchievements !== false,
    showCurrentlyPlaying,
    showSocialLinks: profile.showSocialLinks !== false,
    ownedGames: libraryItems.filter((item) => item.ownershipStatus === 'owned').slice(0, 12),
    wishlist: libraryItems.filter((item) => item.ownershipStatus === 'wishlist').slice(0, 12),
    achievements,
    friendStatus: 'none',
    detailsUnavailable: !isOwner,
  };
}

export async function fetchPlayerProfile(uid: string, viewer?: User | null): Promise<PlayerProfileRecord> {
  const headers: Record<string, string> = {};
  if (viewer) headers.Authorization = `Bearer ${await viewer.getIdToken()}`;
  let response: Response;
  try {
    response = await fetch(exaltApiUrl(`/api/profiles/${encodeURIComponent(uid)}`), { headers });
  } catch (error) {
    console.warn('Player profile API is unavailable; attempting a Firestore profile read.', error);
    return fetchBasicPlayerProfile(uid, viewer);
  }
  if (response.status === 404 || response.status >= 500) {
    console.warn(`Player profile API returned HTTP ${response.status}; attempting a Firestore profile read.`);
    return fetchBasicPlayerProfile(uid, viewer);
  }

  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    throw new Error(`Player profile returned an invalid response (HTTP ${response.status}).`);
  }
  if (!isRecord(responseBody)) {
    throw new Error(`Player profile returned an invalid response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(typeof responseBody.error === 'string' ? responseBody.error : 'Unable to load this player profile.');
  }

  const rawLinks = isRecord(responseBody.socialLinks) ? responseBody.socialLinks : {};
  const socialLinks: PlayerSocialLinks = {
    ...(typeof rawLinks.website === 'string' ? { website: rawLinks.website } : {}),
    ...(typeof rawLinks.discord === 'string' ? { discord: rawLinks.discord } : {}),
    ...(typeof rawLinks.twitch === 'string' ? { twitch: rawLinks.twitch } : {}),
    ...(typeof rawLinks.youtube === 'string' ? { youtube: rawLinks.youtube } : {}),
  };
  const friendStatus = responseBody.friendStatus === 'pending_sent' ||
    responseBody.friendStatus === 'pending_received' ||
    responseBody.friendStatus === 'accepted'
    ? responseBody.friendStatus
    : 'none';

  return {
    uid: typeof responseBody.uid === 'string' ? responseBody.uid : uid,
    displayName: typeof responseBody.displayName === 'string' ? responseBody.displayName : 'EXALT Player',
    handle: typeof responseBody.handle === 'string' ? responseBody.handle : uid.slice(0, 8),
    avatarUrl: typeof responseBody.avatarUrl === 'string' ? responseBody.avatarUrl : undefined,
    bio: typeof responseBody.bio === 'string' ? responseBody.bio : undefined,
    region: isRegionCode(responseBody.region) ? responseBody.region : 'GLOBAL',
    visibility: isPlayerProfileVisibility(responseBody.visibility) ? responseBody.visibility : 'public',
    socialLinks,
    currentlyPlayingGameId: typeof responseBody.currentlyPlayingGameId === 'string'
      ? responseBody.currentlyPlayingGameId
      : undefined,
    currentlyPlaying: mapProfileGames(responseBody.currentlyPlaying ? [responseBody.currentlyPlaying] : [])[0],
    showOwnedGames: responseBody.showOwnedGames !== false,
    showWishlist: responseBody.showWishlist !== false,
    showAchievements: responseBody.showAchievements !== false,
    showCurrentlyPlaying: responseBody.showCurrentlyPlaying !== false,
    showSocialLinks: responseBody.showSocialLinks !== false,
    ownedGames: mapProfileGames(responseBody.ownedGames),
    wishlist: mapProfileGames(responseBody.wishlist),
    achievements: mapProfileAchievements(responseBody.achievements),
    friendStatus,
  };
}

export async function updatePlayerProfile(user: User, profile: PlayerProfileUpdate): Promise<void> {
  if (!user.emailVerified) {
    throw new Error('Verify your email address before editing your profile.');
  }
  const displayName = profile.displayName.trim();
  const handle = profile.handle.trim();
  if (displayName.length < 2 || displayName.length > 60) {
    throw new Error('Nickname must be between 2 and 60 characters.');
  }
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(handle)) {
    throw new Error('Username must be 2–32 letters, numbers, underscores, or hyphens.');
  }

  const socialLinks: PlayerSocialLinks = {};
  for (const key of ['website', 'discord', 'twitch', 'youtube'] as const) {
    const value = profile.socialLinks[key]?.trim();
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`Enter a full HTTPS URL for ${key}.`);
    }
    if (url.protocol !== 'https:' || url.username || url.password || value.length > 300) {
      throw new Error(`Enter a valid HTTPS URL for ${key}.`);
    }
    socialLinks[key] = url.toString();
  }

  try {
    await updateDoc(doc(db, 'users', user.uid), {
      displayName,
      handle,
      avatarUrl: profile.avatarUrl.trim().slice(0, 500),
      bio: profile.bio.trim().slice(0, 400),
      region: profile.region,
      visibility: profile.visibility,
      socialLinks,
      currentlyPlayingGameId: profile.currentlyPlayingGameId,
      showOwnedGames: profile.showOwnedGames,
      showWishlist: profile.showWishlist,
      showAchievements: profile.showAchievements,
      showCurrentlyPlaying: profile.showCurrentlyPlaying,
      showSocialLinks: profile.showSocialLinks,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
  }
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email === ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchApprovedGamesFromDb(): Promise<GameRecord[]> {
  try {
    const q = query(collection(db, 'games'), where('approvalStatus', '==', 'approved'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        developerUid: String(data.developerUid || ''),
        developerName: String(data.developerName || 'Independent Studio'),
        publisherName: data.publisherName ? String(data.publisherName) : undefined,
        title: String(data.title || 'Untitled Game'),
        slug: String(data.slug || d.id),
        summary: String(data.summary || ''),
        description: String(data.description || ''),
        releaseKind: data.releaseKind === 'app' ? 'app' : 'game',
        fileFormat: data.fileFormat ? String(data.fileFormat) : undefined,
        genre: data.genre || 'Indie',
        regionOrigin: data.regionOrigin ? String(data.regionOrigin) : undefined,
        isAfrican: Boolean(data.isAfrican),
        distributionType: data.distributionType || 'free',
        priceUsd: Number(data.priceUsd || 0),
        discountPercent: Number(data.discountPercent || 0),
        coverImage: String(data.coverImage || ''),
        bannerImage: String(data.bannerImage || data.coverImage || ''),
        logoUrl: data.logoUrl ? String(data.logoUrl) : undefined,
        trailerUrl: data.trailerUrl ? String(data.trailerUrl) : undefined,
        supportedOs: Array.isArray(data.supportedOs) ? data.supportedOs.map(String) : ['Windows 64-bit'],
        minSpecs: mapSpecs(data.minSpecs),
        recSpecs: mapSpecs(data.recSpecs),
        version: String(data.version || '1.0.0'),
        downloadMethod: data.downloadMethod || 'external',
        downloadUrl: data.downloadUrl ? String(data.downloadUrl) : undefined,
        downloadHost: data.downloadHost ? String(data.downloadHost) : undefined,
        checksumSha256: data.checksumSha256 ? String(data.checksumSha256) : undefined,
        fileSizeMb: Number(data.fileSizeMb || 0),
        isDirectPackage: Boolean(data.isDirectPackage),
        launcherOnly: data.launcherOnly === false ? false : true,
        approvalStatus: data.approvalStatus || 'approved',
        featured: Boolean(data.featured),
        releaseDate: data.releaseDate ? String(data.releaseDate) : '2026',
        source: 'firestore',
      } as GameRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'games');
  }
}

export async function fetchAllGamesForAdmin(): Promise<GameRecord[]> {
  try {
    const q = query(collection(db, 'games'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        developerUid: String(data.developerUid || ''),
        developerName: String(data.developerName || 'Studio'),
        title: String(data.title || 'Untitled'),
        slug: String(data.slug || d.id),
        summary: String(data.summary || ''),
        description: String(data.description || ''),
        releaseKind: data.releaseKind === 'app' ? 'app' : 'game',
        fileFormat: data.fileFormat ? String(data.fileFormat) : undefined,
        genre: data.genre || 'Indie',
        regionOrigin: data.regionOrigin ? String(data.regionOrigin) : undefined,
        isAfrican: Boolean(data.isAfrican),
        distributionType: data.distributionType || 'free',
        priceUsd: Number(data.priceUsd || 0),
        discountPercent: Number(data.discountPercent || 0),
        coverImage: String(data.coverImage || ''),
        bannerImage: String(data.bannerImage || data.coverImage || ''),
        logoUrl: data.logoUrl ? String(data.logoUrl) : undefined,
        trailerUrl: data.trailerUrl ? String(data.trailerUrl) : undefined,
        supportedOs: Array.isArray(data.supportedOs) ? data.supportedOs.map(String) : ['Windows 64-bit'],
        minSpecs: mapSpecs(data.minSpecs),
        recSpecs: mapSpecs(data.recSpecs),
        version: String(data.version || '1.0.0'),
        downloadMethod: data.downloadMethod || 'external',
        downloadUrl: data.downloadUrl ? String(data.downloadUrl) : undefined,
        downloadHost: data.downloadHost ? String(data.downloadHost) : undefined,
        checksumSha256: data.checksumSha256 ? String(data.checksumSha256) : undefined,
        fileSizeMb: Number(data.fileSizeMb || 0),
        isDirectPackage: Boolean(data.isDirectPackage),
        launcherOnly: data.launcherOnly === false ? false : true,
        approvalStatus: data.approvalStatus || 'pending',
        featured: Boolean(data.featured),
        releaseDate: data.releaseDate ? String(data.releaseDate) : 'Pending',
        source: 'firestore',
      } as GameRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'games');
  }
}

export async function fetchDeveloperGames(uid: string): Promise<GameRecord[]> {
  try {
    const q = query(collection(db, 'games'), where('developerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        developerUid: String(data.developerUid || uid),
        developerName: String(data.developerName || 'Studio'),
        title: String(data.title || 'Untitled'),
        slug: String(data.slug || d.id),
        summary: String(data.summary || ''),
        description: String(data.description || ''),
        releaseKind: data.releaseKind === 'app' ? 'app' : 'game',
        fileFormat: data.fileFormat ? String(data.fileFormat) : undefined,
        genre: data.genre || 'Indie',
        regionOrigin: data.regionOrigin ? String(data.regionOrigin) : undefined,
        isAfrican: Boolean(data.isAfrican),
        distributionType: data.distributionType || 'free',
        priceUsd: Number(data.priceUsd || 0),
        discountPercent: Number(data.discountPercent || 0),
        coverImage: String(data.coverImage || ''),
        bannerImage: String(data.bannerImage || data.coverImage || ''),
        logoUrl: data.logoUrl ? String(data.logoUrl) : undefined,
        trailerUrl: data.trailerUrl ? String(data.trailerUrl) : undefined,
        supportedOs: Array.isArray(data.supportedOs) ? data.supportedOs.map(String) : ['Windows 64-bit'],
        minSpecs: mapSpecs(data.minSpecs),
        recSpecs: mapSpecs(data.recSpecs),
        version: String(data.version || '1.0.0'),
        downloadMethod: data.downloadMethod || 'external',
        downloadUrl: data.downloadUrl ? String(data.downloadUrl) : undefined,
        downloadHost: data.downloadHost ? String(data.downloadHost) : undefined,
        checksumSha256: data.checksumSha256 ? String(data.checksumSha256) : undefined,
        fileSizeMb: Number(data.fileSizeMb || 0),
        isDirectPackage: Boolean(data.isDirectPackage),
        launcherOnly: data.launcherOnly === false ? false : true,
        approvalStatus: data.approvalStatus || 'pending',
        featured: Boolean(data.featured),
        releaseDate: data.releaseDate ? String(data.releaseDate) : 'Draft',
        source: 'firestore',
      } as GameRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'games');
  }
}

export async function submitGameListing(
  user: User,
  payload: Omit<GameRecord, 'id' | 'developerUid' | 'approvalStatus' | 'featured' | 'source' | 'priceUsd' | 'discountPercent'> & {
    priceUsd?: number;
    discountPercent?: number;
    featured?: boolean;
  },
  isAdminUser = false
): Promise<string> {
  const safeSlug = payload.slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const gameId = sanitizeId(`${safeSlug || 'game'}_${Date.now().toString(36)}`);
  const safePrice = Math.max(0, Math.min(299.99, Number(payload.priceUsd || 0)));
  const safeDiscount = Math.max(0, Math.min(100, Math.round(Number(payload.discountPercent || 0))));
  const docPayload: Record<string, unknown> = {
    developerUid: user.uid,
    developerName: payload.developerName.trim().slice(0, 80),
    title: payload.title.trim().slice(0, BLUEPRINT_LIMITS.titleMax),
    slug: safeSlug || 'exalt-game',
    summary: payload.summary.trim().slice(0, BLUEPRINT_LIMITS.summaryMax),
    description: payload.description.trim().slice(0, BLUEPRINT_LIMITS.descriptionMax),
    genre: payload.genre,
    isAfrican: Boolean(payload.isAfrican),
    distributionType: safePrice > 0 && payload.distributionType === 'free' ? 'paid' : payload.distributionType,
    priceUsd: Number(safePrice.toFixed(2)),
    discountPercent: safeDiscount,
    supportedOs: payload.supportedOs.slice(0, 4),
    version: payload.version.trim().slice(0, 32) || '1.0.0',
    downloadMethod: payload.downloadMethod,
    isDirectPackage: Boolean(payload.isDirectPackage),
    approvalStatus: isAdminUser ? 'approved' : 'pending',
    featured: isAdminUser ? Boolean(payload.featured) : false,
    releaseDate: (payload.releaseDate || '2026').slice(0, 32),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (payload.releaseKind) docPayload.releaseKind = payload.releaseKind;
  if (payload.fileFormat) docPayload.fileFormat = payload.fileFormat.slice(0, 16);
  if (payload.regionOrigin) docPayload.regionOrigin = payload.regionOrigin.slice(0, 60);
  if (payload.coverImage) docPayload.coverImage = payload.coverImage.slice(0, 500);
  if (payload.bannerImage) docPayload.bannerImage = payload.bannerImage.slice(0, 500);
  if (payload.logoUrl) docPayload.logoUrl = payload.logoUrl.slice(0, 500);
  if (payload.trailerUrl) docPayload.trailerUrl = payload.trailerUrl.slice(0, 500);
  const cleanMin = mapSpecs(payload.minSpecs);
  const cleanRec = mapSpecs(payload.recSpecs);
  if (cleanMin) docPayload.minSpecs = cleanMin;
  if (cleanRec) docPayload.recSpecs = cleanRec;
  docPayload.launcherOnly = payload.launcherOnly === false ? false : true;
  if (payload.downloadUrl) docPayload.downloadUrl = payload.downloadUrl.slice(0, 600);
  if (payload.downloadHost) docPayload.downloadHost = payload.downloadHost.slice(0, 120);
  if (payload.checksumSha256) docPayload.checksumSha256 = payload.checksumSha256.slice(0, 64);
  if (
    payload.downloadMethod === 'upload' &&
    typeof payload.fileSizeMb === 'number' &&
    payload.fileSizeMb > MAX_UPLOAD_SIZE_MB
  ) {
    throw new Error(`Maximum upload size is 4 GB (${MAX_UPLOAD_SIZE_MB} MB). Use an external download link for larger builds.`);
  }
  if (typeof payload.fileSizeMb === 'number' && payload.fileSizeMb >= 0) docPayload.fileSizeMb = payload.fileSizeMb;

  try {
    await setDoc(doc(db, 'games', gameId), docPayload);
    return gameId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `games/${gameId}`);
  }
}

export async function updateGameApproval(
  adminUid: string,
  gameId: string,
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended',
  featured: boolean,
  developerUid?: string,
  gameTitle?: string
) {
  try {
    await updateDoc(doc(db, 'games', gameId), {
      approvalStatus,
      featured,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      adminUid,
      `GAME_${approvalStatus.toUpperCase()}`,
      'game',
      gameId,
      `Updated game status to ${approvalStatus}${featured ? ' (featured)' : ''}`
    ).catch(() => undefined);
    if (developerUid && (approvalStatus === 'approved' || approvalStatus === 'rejected')) {
      await createNotification({
        userId: developerUid,
        fromUid: adminUid,
        fromName: 'EXALT Review Team',
        type: approvalStatus === 'approved' ? 'game_approved' : 'game_rejected',
        title: approvalStatus === 'approved' ? 'Release Approved!' : 'Release Needs Changes',
        body:
          approvalStatus === 'approved'
            ? `"${gameTitle || gameId}" is now live in the EXALT Store and Launcher.`
            : `"${gameTitle || gameId}" was not approved yet. Check your build metadata and resubmit.`,
        refId: gameId,
        gameId,
      }).catch(() => undefined);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `games/${gameId}`);
  }
}

export async function registerDeveloperStudio(
  user: User,
  studioName: string,
  country: string,
  website: string,
  bio: string
): Promise<string> {
  const id = sanitizeId(`dev_${user.uid}`);
  const payload: Record<string, unknown> = {
    ownerUid: user.uid,
    studioName: studioName.trim().slice(0, BLUEPRINT_LIMITS.studioNameMax),
    country: country.trim().slice(0, 60),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (website.trim()) payload.website = website.trim().slice(0, 300);
  if (bio.trim()) payload.bio = bio.trim().slice(0, 600);

  try {
    await setDoc(doc(db, 'developers', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `developers/${id}`);
  }
}

export async function fetchMyDeveloperStudio(uid: string): Promise<DeveloperStudioRecord | null> {
  const id = sanitizeId(`dev_${uid}`);
  try {
    const snap = await getDoc(doc(db, 'developers', id));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: snap.id,
      ownerUid: String(d.ownerUid),
      studioName: String(d.studioName),
      country: String(d.country),
      website: d.website ? String(d.website) : undefined,
      bio: d.bio ? String(d.bio) : undefined,
      status: d.status || 'pending',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `developers/${id}`);
  }
}

export async function fetchAllDevelopersForAdmin(): Promise<DeveloperStudioRecord[]> {
  try {
    const q = query(collection(db, 'developers'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        ownerUid: String(d.ownerUid),
        studioName: String(d.studioName),
        country: String(d.country),
        website: d.website ? String(d.website) : undefined,
        bio: d.bio ? String(d.bio) : undefined,
        status: d.status || 'pending',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'developers');
  }
}

export async function updateDeveloperStatus(
  adminUid: string,
  devId: string,
  status: 'approved' | 'rejected',
  ownerUid?: string,
  studioName?: string
) {
  try {
    await updateDoc(doc(db, 'developers', devId), { status, updatedAt: serverTimestamp() });
    await writeAuditLog(adminUid, `DEVELOPER_${status.toUpperCase()}`, 'developer', devId, `Developer studio marked ${status}`).catch(
      () => undefined
    );
    if (ownerUid) {
      await createNotification({
        userId: ownerUid,
        fromUid: adminUid,
        fromName: 'EXALT Admin',
        type: status === 'approved' ? 'dev_approved' : 'dev_rejected',
        title: status === 'approved' ? 'Developer Studio Approved!' : 'Studio Application Update',
        body:
          status === 'approved'
            ? `"${studioName || 'Your studio'}" is now verified. You can publish paid releases and send player update notifications.`
            : `"${studioName || 'Your studio'}" was not approved at this time. Update your studio profile and try again.`,
        refId: devId,
      }).catch(() => undefined);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `developers/${devId}`);
  }
}

export async function deleteDeveloperStudio(adminUid: string, devId: string, studioName?: string) {
  try {
    await deleteDoc(doc(db, 'developers', devId));
    await writeAuditLog(
      adminUid,
      'DEVELOPER_DELETED',
      'developer',
      devId,
      `Deleted developer studio ${studioName || devId}`
    ).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `developers/${devId}`);
  }
}

export async function fetchUserLibrary(uid: string): Promise<LibraryEntry[]> {
  try {
    const q = query(collection(db, 'libraryItems'), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        userId: String(d.userId),
        gameId: String(d.gameId),
        gameTitle: String(d.gameTitle),
        coverImage: d.coverImage ? String(d.coverImage) : undefined,
        logoUrl: d.logoUrl ? String(d.logoUrl) : undefined,
        checksumSha256: d.checksumSha256 ? String(d.checksumSha256) : undefined,
        version: d.version ? String(d.version) : undefined,
        lastVerifiedAt: d.lastVerifiedAt ? String(d.lastVerifiedAt) : undefined,
        ownershipStatus: d.ownershipStatus || 'owned',
        installed: Boolean(d.installed),
        favorite: Boolean(d.favorite),
        playtimeMinutes: Number(d.playtimeMinutes || 0),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'libraryItems');
  }
}

export async function upsertLibraryEntry(
  uid: string,
  game: GameRecord,
  ownershipStatus: 'owned' | 'wishlist',
  updates?: Partial<Pick<LibraryEntry, 'installed' | 'favorite' | 'playtimeMinutes' | 'lastVerifiedAt'>>
) {
  const itemId = sanitizeId(`${uid}_${game.id}`);
  try {
    const ref = doc(db, 'libraryItems', itemId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        userId: uid,
        gameId: game.id,
        gameTitle: game.title.slice(0, 100),
        coverImage: (game.coverImage || '').slice(0, 500),
        ownershipStatus,
        installed: Boolean(updates?.installed),
        favorite: Boolean(updates?.favorite),
        playtimeMinutes: Number(updates?.playtimeMinutes || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (game.logoUrl) payload.logoUrl = game.logoUrl.slice(0, 500);
      if (game.checksumSha256) payload.checksumSha256 = game.checksumSha256.slice(0, 64);
      if (game.version) payload.version = game.version.slice(0, 32);
      if (updates?.lastVerifiedAt) payload.lastVerifiedAt = updates.lastVerifiedAt.slice(0, 64);
      await setDoc(ref, payload);
    } else {
      const patch: Record<string, unknown> = {
        ownershipStatus,
        installed: updates?.installed ?? Boolean(snap.data().installed),
        favorite: updates?.favorite ?? Boolean(snap.data().favorite),
        playtimeMinutes: updates?.playtimeMinutes ?? Number(snap.data().playtimeMinutes || 0),
        updatedAt: serverTimestamp(),
      };
      if (game.logoUrl) patch.logoUrl = game.logoUrl.slice(0, 500);
      if (game.checksumSha256) patch.checksumSha256 = game.checksumSha256.slice(0, 64);
      if (game.version) patch.version = game.version.slice(0, 32);
      if (updates?.lastVerifiedAt) patch.lastVerifiedAt = updates.lastVerifiedAt.slice(0, 64);
      await updateDoc(ref, patch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `libraryItems/${itemId}`);
  }
}

export async function removeLibraryEntry(uid: string, gameId: string) {
  const itemId = sanitizeId(`${uid}_${gameId}`);
  try {
    await deleteDoc(doc(db, 'libraryItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `libraryItems/${itemId}`);
  }
}

export async function fetchReviews(gameId: string): Promise<ReviewRecord[]> {
  try {
    const q = query(collection(db, 'gameReviews'), where('gameId', '==', gameId), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        gameId: String(d.gameId),
        authorUid: String(d.authorUid),
        authorName: String(d.authorName || 'Player'),
        rating: Number(d.rating || 5),
        recommended: Boolean(d.recommended),
        title: String(d.title || ''),
        body: String(d.body || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'gameReviews');
  }
}

export async function submitReview(
  user: User,
  gameId: string,
  rating: number,
  recommended: boolean,
  title: string,
  body: string
) {
  const id = sanitizeId(`rev_${gameId}_${user.uid.slice(0, 8)}_${Date.now().toString(36)}`);
  try {
    await setDoc(doc(db, 'gameReviews', id), {
      gameId: sanitizeId(gameId),
      authorUid: user.uid,
      authorName: (user.displayName || 'EXALT Player').slice(0, 60),
      rating: Math.min(5, Math.max(1, Math.round(rating))),
      recommended,
      title: title.trim().slice(0, BLUEPRINT_LIMITS.reviewTitleMax),
      body: body.trim().slice(0, BLUEPRINT_LIMITS.reviewBodyMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `gameReviews/${id}`);
  }
}

export async function fetchCommunityPosts(gameId: string): Promise<CommunityPostRecord[]> {
  try {
    const q = query(collection(db, 'communityPosts'), where('gameId', '==', gameId), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        gameId: String(d.gameId),
        authorUid: String(d.authorUid),
        authorName: String(d.authorName || 'Player'),
        category: d.category || 'discussion',
        title: String(d.title || ''),
        body: String(d.body || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'communityPosts');
  }
}

export async function submitCommunityPost(
  user: User,
  gameId: string,
  category: CommunityPostRecord['category'],
  title: string,
  body: string
) {
  const id = sanitizeId(`post_${gameId}_${Date.now().toString(36)}`);
  try {
    await setDoc(doc(db, 'communityPosts', id), {
      gameId: sanitizeId(gameId),
      authorUid: user.uid,
      authorName: (user.displayName || 'EXALT Player').slice(0, 60),
      category,
      title: title.trim().slice(0, BLUEPRINT_LIMITS.postTitleMax),
      body: body.trim().slice(0, BLUEPRINT_LIMITS.postBodyMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `communityPosts/${id}`);
  }
}

export async function submitReport(
  user: User,
  targetType: ReportRecord['targetType'],
  targetId: string,
  reason: string,
  details: string
) {
  const id = sanitizeId(`rep_${Date.now().toString(36)}_${user.uid.slice(0, 6)}`);
  try {
    await setDoc(doc(db, 'reports', id), {
      reporterUid: user.uid,
      targetType,
      targetId: sanitizeId(targetId),
      reason: reason.trim().slice(0, 100),
      details: details.trim().slice(0, 1000),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reports/${id}`);
  }
}

export async function fetchAllReportsForAdmin(): Promise<ReportRecord[]> {
  try {
    const q = query(collection(db, 'reports'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        reporterUid: String(d.reporterUid),
        targetType: d.targetType || 'game',
        targetId: String(d.targetId),
        reason: String(d.reason),
        details: d.details ? String(d.details) : undefined,
        status: d.status || 'open',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reports');
  }
}

export async function updateReportStatus(adminUid: string, reportId: string, status: ReportRecord['status']) {
  try {
    await updateDoc(doc(db, 'reports', reportId), { status, updatedAt: serverTimestamp() });
    await writeAuditLog(adminUid, `REPORT_${status.toUpperCase()}`, 'report', reportId, `Moderation report set to ${status}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function fetchAnnouncements(): Promise<AnnouncementRecord[]> {
  try {
    const q = query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const created = d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined;
        return {
          id: docSnap.id,
          title: String(d.title || ''),
          body: String(d.body || ''),
          authorUid: String(d.authorUid || ''),
          authorName: d.authorName ? String(d.authorName) : undefined,
          category: (d.category as AnnouncementCategory) || 'news',
          mediaType: (d.mediaType as AnnouncementMediaType) || 'none',
          mediaUrl: d.mediaUrl ? String(d.mediaUrl) : undefined,
          ctaLabel: d.ctaLabel ? String(d.ctaLabel) : undefined,
          ctaUrl: d.ctaUrl ? String(d.ctaUrl) : undefined,
          pinned: Boolean(d.pinned),
          createdAt: created,
        } as AnnouncementRecord;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  } catch {
    return [];
  }
}

export async function createAnnouncement(
  adminUid: string,
  title: string,
  body: string,
  options?: {
    authorName?: string;
    category?: AnnouncementCategory;
    mediaType?: AnnouncementMediaType;
    mediaUrl?: string;
    ctaLabel?: string;
    ctaUrl?: string;
    pinned?: boolean;
  }
) {
  const id = sanitizeId(`ann_${Date.now().toString(36)}`);
  const cleanMediaUrl = options?.mediaUrl?.trim() || '';
  const mediaType: AnnouncementMediaType =
    cleanMediaUrl && (options?.mediaType === 'image' || options?.mediaType === 'video')
      ? options.mediaType
      : 'none';
  const payload: Record<string, unknown> = {
    title: title.trim().slice(0, 120),
    body: body.trim().slice(0, 2000),
    authorUid: adminUid,
    category: options?.category || 'news',
    mediaType,
    pinned: Boolean(options?.pinned),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (options?.authorName?.trim()) payload.authorName = options.authorName.trim().slice(0, 60);
  if (cleanMediaUrl && mediaType !== 'none') payload.mediaUrl = cleanMediaUrl.slice(0, 600);
  if (options?.ctaLabel?.trim()) payload.ctaLabel = options.ctaLabel.trim().slice(0, 40);
  if (options?.ctaUrl?.trim()) payload.ctaUrl = options.ctaUrl.trim().slice(0, 600);

  try {
    await setDoc(doc(db, 'announcements', id), payload);
    await writeAuditLog(
      adminUid,
      'NEWS_POSTED',
      'announcement',
      id,
      `Posted ${payload.category}: ${title.slice(0, 60)}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `announcements/${id}`);
  }
}

export async function toggleAnnouncementPinned(adminUid: string, id: string, pinned: boolean) {
  try {
    await updateDoc(doc(db, 'announcements', id), { pinned, updatedAt: serverTimestamp() });
    await writeAuditLog(adminUid, pinned ? 'NEWS_PINNED' : 'NEWS_UNPINNED', 'announcement', id, `Set post pinned=${pinned}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `announcements/${id}`);
  }
}

export async function deleteAnnouncement(adminUid: string, id: string) {
  try {
    await deleteDoc(doc(db, 'announcements', id));
    await writeAuditLog(adminUid, 'NEWS_DELETED', 'announcement', id, `Deleted post ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `announcements/${id}`);
  }
}

export async function updateGamePricing(
  adminUid: string,
  gameId: string,
  priceUsd: number,
  discountPercent: number
) {
  const safePrice = Math.max(0, Math.min(299.99, Number(priceUsd) || 0));
  const safeDiscount = Math.max(0, Math.min(100, Math.round(Number(discountPercent) || 0)));
  try {
    await updateDoc(doc(db, 'games', gameId), {
      priceUsd: Number(safePrice.toFixed(2)),
      discountPercent: safeDiscount,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      adminUid,
      'GAME_SALE_UPDATED',
      'game',
      gameId,
      `Updated pricing to $${safePrice.toFixed(2)} (${safeDiscount}% off)`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `games/${gameId}`);
  }
}

export async function deleteGameListing(adminUid: string, gameId: string, gameTitle?: string) {
  try {
    await deleteDoc(doc(db, 'games', gameId));
    await writeAuditLog(
      adminUid,
      'GAME_DELETED',
      'game',
      gameId,
      `Deleted listing ${gameTitle || gameId} from store`
    ).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `games/${gameId}`);
  }
}

export async function fetchAllUsersForAdmin(): Promise<AdminUserSummary[]> {
  try {
    const [usersSnap, walletsSnap, devWalletsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(100))),
      getDocs(query(collection(db, 'wallets'), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'developerWallets'), limit(100))).catch(() => null),
    ]);
    const walletMap = new Map<string, { balanceUsd: number; pointsBalance: number; lifetimePointsEarned: number }>();
    if (walletsSnap) {
      walletsSnap.docs.forEach((docSnap) => {
        const w = docSnap.data();
        walletMap.set(docSnap.id, {
          balanceUsd: Number(w.balanceUsd || 0),
          pointsBalance: Number(w.pointsBalance || 0),
          lifetimePointsEarned: Number(w.lifetimePointsEarned || 0),
        });
      });
    }
    const devCoinMap = new Map<string, number>();
    if (devWalletsSnap) {
      devWalletsSnap.docs.forEach((docSnap) => {
        devCoinMap.set(docSnap.id, Number(docSnap.data().coinsBalance || 0));
      });
    }
    return usersSnap.docs.map((docSnap) => {
      const u = docSnap.data();
      const w = walletMap.get(docSnap.id);
      const created = u.createdAt?.toDate ? u.createdAt.toDate().toISOString().slice(0, 10) : undefined;
      return {
        uid: docSnap.id,
        displayName: String(u.displayName || 'EXALT Player'),
        handle: String(u.handle || docSnap.id.slice(0, 8)),
        avatarUrl: u.avatarUrl ? String(u.avatarUrl) : undefined,
        bio: u.bio ? String(u.bio) : undefined,
        region: (u.region as RegionCode) || 'GLOBAL',
        visibility: (u.visibility as 'public' | 'friends' | 'private') || 'public',
        createdAt: created,
        walletBalanceUsd: w?.balanceUsd ?? 0,
        pointsBalance: w?.pointsBalance ?? 0,
        lifetimePointsEarned: w?.lifetimePointsEarned ?? 0,
        developerCoinsBalance: devCoinMap.get(docSnap.id) ?? 0,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function fetchUserPrivateInfoForAdmin(uid: string): Promise<{ email?: string; preferredCurrency?: string }> {
  try {
    const snap = await getDoc(doc(db, 'users', sanitizeId(uid), 'private', 'info'));
    if (!snap.exists()) return {};
    const d = snap.data();
    return {
      email: d.email ? String(d.email) : undefined,
      preferredCurrency: d.preferredCurrency ? String(d.preferredCurrency) : undefined,
    };
  } catch {
    return {};
  }
}

export async function adminAdjustUserWallet(
  adminUid: string,
  targetUid: string,
  deltaUsd: number,
  deltaPoints: number,
  reason: string
): Promise<void> {
  const safeUid = sanitizeId(targetUid);
  const safeUsd = Number(Math.max(-1000, Math.min(500, deltaUsd || 0)).toFixed(2));
  const safePts = Math.round(Math.max(-100000, Math.min(100000, deltaPoints || 0)));
  if (safeUsd === 0 && safePts === 0) {
    throw new Error('Enter a non-zero USD or points adjustment.');
  }
  const cleanReason = reason.trim().slice(0, 160) || 'Admin wallet adjustment';
  const walletRef = doc(db, 'wallets', safeUid);
  const txId = sanitizeId(`tx_adm_${Date.now().toString(36)}_${safeUid.slice(0, 6)}`);
  const txRef = doc(db, 'walletTransactions', txId);

  try {
    const snap = await getDoc(walletRef);
    if (!snap.exists()) {
      await setDoc(walletRef, {
        userId: safeUid,
        balanceUsd: Math.max(0, safeUsd),
        pointsBalance: Math.max(0, safePts),
        lifetimePointsEarned: Math.max(0, safePts),
        currency: 'USD',
        depositsEnabled: false,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
    } else {
      const w = snap.data();
      const nextUsd = Math.max(0, Number((Number(w.balanceUsd || 0) + safeUsd).toFixed(2)));
      const nextPts = Math.max(0, Number(w.pointsBalance || 0) + safePts);
      const nextLifetime = Number(w.lifetimePointsEarned || 0) + Math.max(0, safePts);
      await updateDoc(walletRef, {
        balanceUsd: nextUsd,
        pointsBalance: nextPts,
        lifetimePointsEarned: nextLifetime,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
    }

    await setDoc(txRef, {
      txId,
      userId: safeUid,
      txType: 'admin_adjust',
      amountUsd: safeUsd,
      points: safePts,
      description: cleanReason,
      refId: adminUid,
      createdAt: serverTimestamp(),
    });
    await writeAuditLog(
      adminUid,
      'WALLET_ADJUSTED',
      'wallet',
      safeUid,
      `Adjusted wallet ($${safeUsd >= 0 ? '+' : ''}${safeUsd.toFixed(2)}, ${safePts >= 0 ? '+' : ''}${safePts} pts): ${cleanReason}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `wallets/${safeUid}`);
  }
}

export async function fetchAllPromotionsForAdmin(): Promise<PromotionRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'promotions'), limit(100)));
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        code: String(d.code || docSnap.id),
        discountPercent: Number(d.discountPercent || 0),
        active: Boolean(d.active),
        label: d.label ? String(d.label) : undefined,
        expiresAt: d.expiresAt?.toDate ? d.expiresAt.toDate().toISOString().slice(0, 10) : undefined,
        createdBy: String(d.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'promotions');
  }
}

export async function fetchActivePromotions(): Promise<PromotionRecord[]> {
  try {
    const q = query(collection(db, 'promotions'), where('active', '==', true), limit(10));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        code: String(d.code || docSnap.id),
        discountPercent: Number(d.discountPercent || 0),
        active: true,
        label: d.label ? String(d.label) : undefined,
        expiresAt: d.expiresAt?.toDate ? d.expiresAt.toDate().toISOString().slice(0, 10) : undefined,
        createdBy: String(d.createdBy || ''),
      };
    });
  } catch {
    return [];
  }
}

export async function createPromotion(
  adminUid: string,
  payload: { code: string; discountPercent: number; label?: string; expiresDate?: string }
): Promise<string> {
  const cleanCode = payload.code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  if (cleanCode.length < 3) throw new Error('Promo code must be at least 3 characters.');
  const pct = Math.max(1, Math.min(95, Math.round(Number(payload.discountPercent) || 10)));
  const docData: Record<string, unknown> = {
    code: cleanCode,
    discountPercent: pct,
    active: true,
    createdBy: adminUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (payload.label?.trim()) docData.label = payload.label.trim().slice(0, 80);
  if (payload.expiresDate?.trim()) {
    const dt = new Date(`${payload.expiresDate.trim()}T23:59:59Z`);
    if (!Number.isNaN(dt.getTime())) docData.expiresAt = Timestamp.fromDate(dt);
  }
  try {
    await setDoc(doc(db, 'promotions', cleanCode), docData);
    await writeAuditLog(adminUid, 'PROMO_CREATED', 'promotion', cleanCode, `Created ${pct}% off promo code ${cleanCode}`);
    return cleanCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `promotions/${cleanCode}`);
  }
}

export async function togglePromotionActive(adminUid: string, code: string, active: boolean) {
  try {
    await updateDoc(doc(db, 'promotions', code), { active, updatedAt: serverTimestamp() });
    await writeAuditLog(adminUid, active ? 'PROMO_ENABLED' : 'PROMO_DISABLED', 'promotion', code, `Set promo ${code} active=${active}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `promotions/${code}`);
  }
}

export async function deletePromotion(adminUid: string, code: string) {
  try {
    await deleteDoc(doc(db, 'promotions', code));
    await writeAuditLog(adminUid, 'PROMO_DELETED', 'promotion', code, `Deleted promo ${code}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `promotions/${code}`);
  }
}

export async function writeAuditLog(actorUid: string, action: string, targetType: string, targetId: string, summary: string) {
  try {
    await addDoc(collection(db, 'auditLogs'), {
      actorUid,
      action: action.slice(0, 80),
      targetType: targetType.slice(0, 40),
      targetId: targetId.slice(0, 128),
      summary: summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'auditLogs');
  }
}

export async function fetchAuditLogs(): Promise<AuditLogRecord[]> {
  try {
    const q = query(collection(db, 'auditLogs'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        actorUid: String(d.actorUid),
        action: String(d.action),
        targetType: String(d.targetType),
        targetId: String(d.targetId),
        summary: String(d.summary),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

export async function fetchFriendRequests(uid: string): Promise<FriendRequestRecord[]> {
  try {
    const qOut = query(collection(db, 'friendRequests'), where('fromUid', '==', uid), limit(30));
    const qIn = query(collection(db, 'friendRequests'), where('toUid', '==', uid), limit(30));
    const [outSnap, inSnap] = await Promise.all([getDocs(qOut), getDocs(qIn)]);
    const map = new Map<string, FriendRequestRecord>();
    [...outSnap.docs, ...inSnap.docs].forEach((docSnap) => {
      const d = docSnap.data();
      map.set(docSnap.id, {
        id: docSnap.id,
        fromUid: String(d.fromUid),
        fromName: String(d.fromName),
        toUid: String(d.toUid),
        toName: String(d.toName),
        status: d.status || 'pending',
      });
    });
    return Array.from(map.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'friendRequests');
  }
}

export async function sendFriendRequest(user: User, toUid: string, toName: string) {
  const safeTo = sanitizeId(toUid);
  const id = sanitizeId(`fr_${user.uid.slice(0, 8)}_${safeTo.slice(0, 8)}`);
  try {
    await setDoc(doc(db, 'friendRequests', id), {
      fromUid: user.uid,
      fromName: (user.displayName || 'Player').slice(0, 60),
      toUid: safeTo,
      toName: toName.trim().slice(0, 60) || 'Player',
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await createNotification({
      userId: safeTo,
      fromUid: user.uid,
      fromName: (user.displayName || 'Player').slice(0, 60),
      type: 'friend_request',
      title: 'New Friend Request',
      body: `${user.displayName || 'A player'} sent you a friend request on EXALT.`,
      refId: id,
    }).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `friendRequests/${id}`);
  }
}

export async function respondToFriendRequest(user: User, requestId: string, status: 'accepted' | 'declined') {
  try {
    await updateDoc(doc(db, 'friendRequests', sanitizeId(requestId)), {
      status,
      updatedAt: serverTimestamp(),
    });
    void user;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `friendRequests/${requestId}`);
  }
}

// ---------- Steam-like Player Search, Game Invites & Notifications ----------

export async function searchPlayersByUsername(searchTerm: string): Promise<PublicPlayerSummary[]> {
  const qText = searchTerm.trim().toLowerCase().replace(/^@/, '');
  try {
    const q = query(collection(db, 'users'), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          uid: docSnap.id,
          displayName: String(d.displayName || 'EXALT Player'),
          handle: String(d.handle || docSnap.id.slice(0, 8)),
          avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
          region: (d.region as RegionCode) || 'GLOBAL',
          bio: d.bio ? String(d.bio) : undefined,
          visibility: String(d.visibility || 'public'),
        };
      })
      .filter((p) => {
        if (p.visibility === 'private') return false;
        if (!qText) return true;
        return `${p.handle} ${p.displayName}`.toLowerCase().includes(qText);
      })
      .slice(0, 20)
      .map(({ visibility: _v, ...rest }) => rest);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function fetchGameInvites(uid: string): Promise<GameInviteRecord[]> {
  try {
    const qIn = query(collection(db, 'gameInvites'), where('toUid', '==', uid), limit(30));
    const qOut = query(collection(db, 'gameInvites'), where('fromUid', '==', uid), limit(30));
    const [inSnap, outSnap] = await Promise.all([getDocs(qIn), getDocs(qOut)]);
    const map = new Map<string, GameInviteRecord>();
    [...inSnap.docs, ...outSnap.docs].forEach((docSnap) => {
      const d = docSnap.data();
      const created = d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined;
      map.set(docSnap.id, {
        id: docSnap.id,
        fromUid: String(d.fromUid),
        fromName: String(d.fromName || 'Player'),
        fromHandle: d.fromHandle ? String(d.fromHandle) : undefined,
        toUid: String(d.toUid),
        toName: String(d.toName || 'Player'),
        gameId: String(d.gameId),
        gameTitle: String(d.gameTitle || 'Game'),
        message: d.message ? String(d.message) : undefined,
        status: d.status || 'pending',
        createdAt: created,
      });
    });
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'gameInvites');
  }
}

export async function sendGameInvite(
  user: User,
  toPlayer: { uid: string; displayName: string },
  game: { id: string; title: string },
  message?: string
): Promise<string> {
  const safeTo = sanitizeId(toPlayer.uid);
  const safeGame = sanitizeId(game.id);
  const id = sanitizeId(`inv_${Date.now().toString(36)}_${user.uid.slice(0, 6)}`);
  const payload: Record<string, unknown> = {
    fromUid: user.uid,
    fromName: (user.displayName || 'EXALT Player').slice(0, 60),
    toUid: safeTo,
    toName: toPlayer.displayName.slice(0, 60) || 'Player',
    gameId: safeGame,
    gameTitle: game.title.slice(0, 100),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (user.email) payload.fromHandle = sanitizeId(user.email.split('@')[0].toLowerCase()).slice(0, 32);
  if (message?.trim()) payload.message = message.trim().slice(0, 200);
  try {
    await setDoc(doc(db, 'gameInvites', id), payload);
    await createNotification({
      userId: safeTo,
      fromUid: user.uid,
      fromName: (user.displayName || 'EXALT Player').slice(0, 60),
      type: 'game_invite',
      title: `Invite to play ${game.title.slice(0, 60)}`,
      body: message?.trim()
        ? `${user.displayName || 'A player'}: "${message.trim().slice(0, 160)}"`
        : `${user.displayName || 'A player'} invited you to join them in ${game.title.slice(0, 60)}.`,
      refId: id,
      gameId: safeGame,
    }).catch(() => undefined);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `gameInvites/${id}`);
  }
}

export async function respondToGameInvite(inviteId: string, status: 'accepted' | 'declined') {
  try {
    await updateDoc(doc(db, 'gameInvites', sanitizeId(inviteId)), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `gameInvites/${inviteId}`);
  }
}

export async function createNotification(payload: {
  userId: string;
  fromUid?: string;
  fromName?: string;
  type: NotificationType;
  title: string;
  body: string;
  refId?: string;
  gameId?: string;
}): Promise<string> {
  const id = sanitizeId(`ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`);
  const docData: Record<string, unknown> = {
    userId: sanitizeId(payload.userId),
    type: payload.type,
    title: payload.title.trim().slice(0, 120),
    body: payload.body.trim().slice(0, 400),
    read: false,
    createdAt: serverTimestamp(),
  };
  if (payload.fromUid) docData.fromUid = sanitizeId(payload.fromUid);
  if (payload.fromName) docData.fromName = payload.fromName.trim().slice(0, 60);
  if (payload.refId) docData.refId = sanitizeId(payload.refId);
  if (payload.gameId) docData.gameId = sanitizeId(payload.gameId);

  try {
    await setDoc(doc(db, 'notifications', id), docData);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function fetchNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const q = query(collection(db, 'notifications'), where('userId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const created = d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined;
        return {
          id: docSnap.id,
          userId: String(d.userId),
          fromUid: d.fromUid ? String(d.fromUid) : undefined,
          fromName: d.fromName ? String(d.fromName) : undefined,
          type: (d.type as NotificationType) || 'system',
          title: String(d.title || ''),
          body: String(d.body || ''),
          refId: d.refId ? String(d.refId) : undefined,
          gameId: d.gameId ? String(d.gameId) : undefined,
          read: Boolean(d.read),
          createdAt: created,
        };
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(id: string) {
  try {
    await updateDoc(doc(db, 'notifications', sanitizeId(id)), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function markAllNotificationsRead(ids: string[]) {
  await Promise.allSettled(ids.slice(0, 30).map((id) => markNotificationRead(id)));
}

export async function sendDeveloperAnnouncementNotification(
  user: User,
  studioName: string,
  title: string,
  body: string,
  gameId?: string
): Promise<number> {
  // Sends a gated dev_announcement notification to registered public users (max 25 per broadcast)
  const usersSnap = await getDocs(query(collection(db, 'users'), limit(25)));
  const targets = usersSnap.docs.map((d) => d.id).filter((uid) => uid !== user.uid);
  const finalTargets = targets.length > 0 ? targets : [user.uid];
  let sent = 0;
  for (const targetUid of finalTargets) {
    await createNotification({
      userId: targetUid,
      fromUid: user.uid,
      fromName: studioName.slice(0, 60) || 'Verified Studio',
      type: 'dev_announcement',
      title,
      body,
      gameId,
    });
    sent += 1;
  }
  return sent;
}

// ---------- Wallet (no deposits for now), Points, Vouchers, Playtime & Achievements ----------

export async function fetchOrInitWallet(user: User): Promise<WalletRecord> {
  const walletRef = doc(db, 'wallets', user.uid);
  try {
    const snap = await getDoc(walletRef);
    if (snap.exists()) {
      const d = snap.data();
      return {
        userId: user.uid,
        balanceUsd: Number(d.balanceUsd || 0),
        pointsBalance: Number(d.pointsBalance || 0),
        lifetimePointsEarned: Number(d.lifetimePointsEarned || 0),
        currency: 'USD',
        depositsEnabled: false,
        lastTxId: d.lastTxId ? String(d.lastTxId) : undefined,
      };
    }
    if (user.emailVerified) {
      await setDoc(walletRef, {
        userId: user.uid,
        balanceUsd: 0,
        pointsBalance: 0,
        lifetimePointsEarned: 0,
        currency: 'USD',
        depositsEnabled: false,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      userId: user.uid,
      balanceUsd: 0,
      pointsBalance: 0,
      lifetimePointsEarned: 0,
      currency: 'USD',
      depositsEnabled: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `wallets/${user.uid}`);
  }
}

export async function fetchWalletTransactions(userId: string): Promise<WalletTransactionRecord[]> {
  try {
    const q = query(collection(db, 'walletTransactions'), where('userId', '==', userId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const created = d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined;
        return {
          id: docSnap.id,
          txId: String(d.txId || docSnap.id),
          userId: String(d.userId || userId),
          txType: d.txType || 'voucher',
          amountUsd: Number(d.amountUsd || 0),
          points: Number(d.points || 0),
          description: String(d.description || ''),
          refId: String(d.refId || ''),
          createdAt: created,
        } as WalletTransactionRecord;
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'walletTransactions');
  }
}

export async function fetchUserAchievements(userId: string): Promise<UserAchievementRecord[]> {
  try {
    const q = query(collection(db, 'userAchievements'), where('userId', '==', userId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        userId: String(d.userId || userId),
        achievementId: String(d.achievementId || ''),
        title: String(d.title || ''),
        pointsReward: Number(d.pointsReward || 0),
        gameId: d.gameId ? String(d.gameId) : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'userAchievements');
  }
}

export async function unlockAchievement(
  user: User,
  achievementId: string,
  gameId?: string
): Promise<boolean> {
  if (!user.emailVerified) return false;
  const def = PLATFORM_ACHIEVEMENTS.find((a) => a.id === achievementId);
  if (!def) return false;
  const achDocId = sanitizeId(`${user.uid}_${def.id}`);
  const achRef = doc(db, 'userAchievements', achDocId);
  const walletRef = doc(db, 'wallets', user.uid);
  const txId = sanitizeId(`tx_a_${def.id}_${user.uid.slice(0, 12)}`);
  const txRef = doc(db, 'walletTransactions', txId);

  try {
    // Ensure wallet doc exists before running transaction
    const existingWallet = await getDoc(walletRef);
    if (!existingWallet.exists()) {
      await setDoc(walletRef, {
        userId: user.uid,
        balanceUsd: 0,
        pointsBalance: 0,
        lifetimePointsEarned: 0,
        currency: 'USD',
        depositsEnabled: false,
        updatedAt: serverTimestamp(),
      });
    }

    const unlocked = await runTransaction(db, async (tx) => {
      const achSnap = await tx.get(achRef);
      if (achSnap.exists()) return false;
      const wSnap = await tx.get(walletRef);
      const wData = wSnap.exists() ? wSnap.data() : { balanceUsd: 0, pointsBalance: 0, lifetimePointsEarned: 0 };

      const achPayload: Record<string, unknown> = {
        userId: user.uid,
        achievementId: def.id,
        title: def.title,
        pointsReward: def.pointsReward,
        unlockedAt: serverTimestamp(),
      };
      if (gameId) achPayload.gameId = sanitizeId(gameId);

      tx.set(achRef, achPayload);
      tx.set(txRef, {
        txId,
        userId: user.uid,
        txType: 'achievement',
        amountUsd: 0,
        points: def.pointsReward,
        description: `Achievement unlocked: ${def.title}`,
        refId: achDocId,
        createdAt: serverTimestamp(),
      });
      tx.update(walletRef, {
        balanceUsd: Number(wData.balanceUsd || 0),
        pointsBalance: Number(wData.pointsBalance || 0) + def.pointsReward,
        lifetimePointsEarned: Number(wData.lifetimePointsEarned || 0) + def.pointsReward,
        lastTxId: txId,
        updatedAt: serverTimestamp(),
      });
      return true;
    });
    return unlocked;
  } catch {
    return false;
  }
}

export async function addPlaytimeMinutes(user: User, gameId: string, minutesToAdd: number): Promise<void> {
  if (!user.emailVerified || minutesToAdd <= 0) return;
  const itemId = sanitizeId(`${user.uid}_${gameId}`);
  const ref = doc(db, 'libraryItems', itemId);
  try {
    await updateDoc(ref, {
      playtimeMinutes: increment(Math.min(Math.round(minutesToAdd), 1440)),
      updatedAt: serverTimestamp(),
    });
    const lib = await fetchUserLibrary(user.uid);
    const totalMinutes = lib.reduce((sum, item) => sum + (item.playtimeMinutes || 0), 0);
    if (totalMinutes >= 60) {
      await unlockAchievement(user, 'hour_club', gameId);
    }
    if (totalMinutes >= 600) {
      await unlockAchievement(user, 'marathoner', gameId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `libraryItems/${itemId}`);
  }
}

export async function fetchAllVouchersForAdmin(): Promise<VoucherRecord[]> {
  try {
    const q = query(collection(db, 'vouchers'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        code: String(d.code || docSnap.id),
        rewardType: d.rewardType || 'wallet',
        walletAmountUsd: Number(d.walletAmountUsd || 0),
        pointsAmount: Number(d.pointsAmount || 0),
        maxUses: Number(d.maxUses || 1),
        usedCount: Number(d.usedCount || 0),
        active: Boolean(d.active),
        note: d.note ? String(d.note) : undefined,
        expiresAt: d.expiresAt?.toDate ? d.expiresAt.toDate().toISOString().slice(0, 10) : undefined,
        cardTheme: (d.cardTheme as VoucherCardTheme) || 'lime',
        createdBy: String(d.createdBy || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'vouchers');
  }
}

export async function createVoucher(
  adminUid: string,
  payload: {
    code: string;
    rewardType: 'wallet' | 'points' | 'both';
    walletAmountUsd: number;
    pointsAmount: number;
    maxUses: number;
    note?: string;
    expiresDate?: string;
    cardTheme?: VoucherCardTheme;
  }
): Promise<string> {
  const cleanCode = payload.code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
  if (cleanCode.length < 6) {
    throw new Error('Voucher code must be at least 6 uppercase letters, numbers, or hyphens.');
  }
  const walletAmt = payload.rewardType === 'points' ? 0 : Math.max(0, Math.min(500, Number(payload.walletAmountUsd) || 0));
  const pointsAmt = payload.rewardType === 'wallet' ? 0 : Math.max(0, Math.min(100000, Math.round(Number(payload.pointsAmount) || 0)));
  if (walletAmt === 0 && pointsAmt === 0) {
    throw new Error('Voucher must grant a wallet USD amount, points, or both.');
  }
  const maxUses = Math.max(1, Math.min(10000, Math.round(Number(payload.maxUses) || 1)));

  const docData: Record<string, unknown> = {
    code: cleanCode,
    rewardType: payload.rewardType,
    walletAmountUsd: Number(walletAmt.toFixed(2)),
    pointsAmount: pointsAmt,
    maxUses,
    usedCount: 0,
    active: true,
    cardTheme: payload.cardTheme || 'lime',
    createdBy: adminUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (payload.note?.trim()) docData.note = payload.note.trim().slice(0, 120);
  if (payload.expiresDate?.trim()) {
    const dt = new Date(`${payload.expiresDate.trim()}T23:59:59Z`);
    if (!Number.isNaN(dt.getTime())) docData.expiresAt = Timestamp.fromDate(dt);
  }

  try {
    await setDoc(doc(db, 'vouchers', cleanCode), docData);
    await writeAuditLog(
      adminUid,
      'VOUCHER_CREATED',
      'voucher',
      cleanCode,
      `Created voucher ${cleanCode} ($${walletAmt.toFixed(2)}, ${pointsAmt} pts, max ${maxUses})`
    );
    return cleanCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `vouchers/${cleanCode}`);
  }
}

export async function toggleVoucherActive(adminUid: string, code: string, active: boolean) {
  try {
    await updateDoc(doc(db, 'vouchers', code), {
      active,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(adminUid, active ? 'VOUCHER_ENABLED' : 'VOUCHER_DISABLED', 'voucher', code, `Set voucher ${code} active=${active}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `vouchers/${code}`);
  }
}

export async function deleteVoucher(adminUid: string, code: string) {
  try {
    await deleteDoc(doc(db, 'vouchers', code));
    await writeAuditLog(adminUid, 'VOUCHER_DELETED', 'voucher', code, `Deleted voucher ${code}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `vouchers/${code}`);
  }
}

export async function redeemVoucher(
  user: User,
  rawCode: string
): Promise<{ code: string; walletAmountUsd: number; pointsAmount: number }> {
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before redeeming vouchers.');
  }
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (code.length < 6 || code.length > 32) {
    throw new Error('Enter a valid EXALT voucher code (e.g. EXLT-XXXX-XXXX).');
  }

  const walletRef = doc(db, 'wallets', user.uid);
  const existingWallet = await getDoc(walletRef);
  if (!existingWallet.exists()) {
    await setDoc(walletRef, {
      userId: user.uid,
      balanceUsd: 0,
      pointsBalance: 0,
      lifetimePointsEarned: 0,
      currency: 'USD',
      depositsEnabled: false,
      updatedAt: serverTimestamp(),
    });
  }

  const voucherRef = doc(db, 'vouchers', code);
  const redemptionId = sanitizeId(`${code}_${user.uid}`);
  const redemptionRef = doc(db, 'voucherRedemptions', redemptionId);
  const txId = sanitizeId(`tx_v_${code}_${user.uid.slice(0, 12)}`);
  const txRef = doc(db, 'walletTransactions', txId);

  const result = await runTransaction(db, async (tx) => {
    const vSnap = await tx.get(voucherRef);
    if (!vSnap.exists()) {
      throw new Error('Voucher code not found. Double-check the spelling and try again.');
    }
    const v = vSnap.data();
    if (!v.active) throw new Error('This voucher code is disabled.');
    if (v.expiresAt?.toDate && v.expiresAt.toDate().getTime() < Date.now()) {
      throw new Error('This voucher code has expired.');
    }
    if (Number(v.usedCount || 0) >= Number(v.maxUses || 1)) {
      throw new Error('This voucher code has reached its maximum redemptions.');
    }

    const rSnap = await tx.get(redemptionRef);
    if (rSnap.exists()) {
      throw new Error('You have already redeemed this voucher code.');
    }

    const wSnap = await tx.get(walletRef);
    const wData = wSnap.exists() ? wSnap.data() : { balanceUsd: 0, pointsBalance: 0, lifetimePointsEarned: 0 };
    const walletAmt = Number(v.walletAmountUsd || 0);
    const pointsAmt = Number(v.pointsAmount || 0);

    tx.update(voucherRef, {
      usedCount: Number(v.usedCount || 0) + 1,
      updatedAt: serverTimestamp(),
    });
    tx.set(redemptionRef, {
      userId: user.uid,
      voucherCode: code,
      walletAmountUsd: walletAmt,
      pointsAmount: pointsAmt,
      createdAt: serverTimestamp(),
    });
    tx.set(txRef, {
      txId,
      userId: user.uid,
      txType: 'voucher',
      amountUsd: walletAmt,
      points: pointsAmt,
      description: `Redeemed voucher ${code}`,
      refId: redemptionId,
      createdAt: serverTimestamp(),
    });
    tx.update(walletRef, {
      balanceUsd: Number((Number(wData.balanceUsd || 0) + walletAmt).toFixed(2)),
      pointsBalance: Number(wData.pointsBalance || 0) + pointsAmt,
      lifetimePointsEarned: Number(wData.lifetimePointsEarned || 0) + pointsAmt,
      lastTxId: txId,
      updatedAt: serverTimestamp(),
    });
    return { code, walletAmountUsd: walletAmt, pointsAmount: pointsAmt };
  });

  await unlockAchievement(user, 'voucher_redeemed');
  return result;
}

// ---------- Developer Coins & Paid Game Purchases via Wallet Balance ----------

export async function fetchPromotionByCode(rawCode: string): Promise<PromotionRecord | null> {
  const cleanCode = rawCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (cleanCode.length < 3) return null;
  try {
    const snap = await getDoc(doc(db, 'promotions', cleanCode));
    if (!snap.exists()) return null;
    const d = snap.data();
    if (!d.active) return null;
    if (d.expiresAt?.toDate && d.expiresAt.toDate().getTime() < Date.now()) return null;
    return {
      code: String(d.code || snap.id),
      discountPercent: Number(d.discountPercent || 0),
      active: true,
      label: d.label ? String(d.label) : undefined,
      expiresAt: d.expiresAt?.toDate ? d.expiresAt.toDate().toISOString().slice(0, 10) : undefined,
      createdBy: String(d.createdBy || ''),
    };
  } catch {
    return null;
  }
}

export async function fetchDeveloperWallet(developerUid: string): Promise<DeveloperWalletRecord> {
  const ref = doc(db, 'developerWallets', sanitizeId(developerUid));
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return {
        developerUid,
        coinsBalance: 0,
        lifetimeCoinsEarned: 0,
        totalSalesCount: 0,
        grossRevenueUsd: 0,
      };
    }
    const d = snap.data();
    return {
      developerUid: String(d.developerUid || developerUid),
      coinsBalance: Number(d.coinsBalance || 0),
      lifetimeCoinsEarned: Number(d.lifetimeCoinsEarned || 0),
      totalSalesCount: Number(d.totalSalesCount || 0),
      grossRevenueUsd: Number(d.grossRevenueUsd || 0),
      lastOrderId: d.lastOrderId ? String(d.lastOrderId) : undefined,
    };
  } catch {
    return {
      developerUid,
      coinsBalance: 0,
      lifetimeCoinsEarned: 0,
      totalSalesCount: 0,
      grossRevenueUsd: 0,
    };
  }
}

export async function fetchDeveloperCoinEvents(developerUid: string): Promise<DeveloperCoinEventRecord[]> {
  try {
    const q = query(collection(db, 'developerCoinEvents'), where('developerUid', '==', developerUid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const created = d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined;
        return {
          id: docSnap.id,
          orderId: String(d.orderId || docSnap.id),
          developerUid: String(d.developerUid || developerUid),
          buyerUid: String(d.buyerUid || ''),
          gameId: String(d.gameId || ''),
          gameTitle: String(d.gameTitle || ''),
          amountUsd: Number(d.amountUsd || 0),
          coinsEarned: Number(d.coinsEarned || 0),
          createdAt: created,
        };
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch {
    return [];
  }
}

export function getEffectivePriceUsd(game: Pick<GameRecord, 'priceUsd' | 'discountPercent'>, promoDiscountPercent = 0): number {
  const base = Math.max(0, Number(game.priceUsd || 0));
  const salePct = Math.max(0, Math.min(100, Number(game.discountPercent || 0)));
  const promoPct = Math.max(0, Math.min(95, Number(promoDiscountPercent || 0)));
  const afterSale = base * (1 - salePct / 100);
  const afterPromo = afterSale * (1 - promoPct / 100);
  return Number(Math.max(0, afterPromo).toFixed(2));
}

export async function purchaseGameWithWallet(
  user: User,
  game: GameRecord,
  rawPromoCode?: string
): Promise<{ orderId: string; amountUsd: number; coinsAwarded: number }> {
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before purchasing games.');
  }
  const cleanPromoCode = rawPromoCode?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || '';
  const requestId = crypto.randomUUID().replace(/-/g, '');
  const response = await postStoreApi(user, 'purchases', {
    gameId: sanitizeId(game.id),
    requestId,
    ...(cleanPromoCode ? { promoCode: cleanPromoCode } : {}),
  });
  const orderId = typeof response.orderId === 'string' ? response.orderId : '';
  const amountUsd = Number(response.amountUsd);
  const coinsAwarded = Number(response.coinsAwarded);
  if (!orderId || !Number.isFinite(amountUsd) || !Number.isFinite(coinsAwarded)) {
    throw new Error('Store API returned an invalid purchase confirmation.');
  }

  await unlockAchievement(user, 'first_claim', game.id);
  if (game.releaseKind === 'app' || game.genre === 'App' || game.genre === 'Tools') {
    await unlockAchievement(user, 'app_runner', game.id);
  }
  return { orderId, amountUsd, coinsAwarded };
}

export async function fetchLauncherReleaseConfig(): Promise<LauncherReleaseConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'launcher'));
    if (!snap.exists()) return null;
    const d = snap.data();
    const installerUrl = String(d.installerUrl || '').trim();
    if (!installerUrl.startsWith('https://')) return null;
    return {
      installerUrl,
      version: d.version ? String(d.version) : undefined,
      releaseNotes: d.releaseNotes ? String(d.releaseNotes) : undefined,
      updatedBy: d.updatedBy ? String(d.updatedBy) : undefined,
      updatedAt:
        d.updatedAt && typeof d.updatedAt.toDate === 'function'
          ? d.updatedAt.toDate().toISOString()
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveLauncherReleaseConfig(
  adminUid: string,
  input: { installerUrl: string; version?: string; releaseNotes?: string }
): Promise<LauncherReleaseConfig> {
  const cleanUrl = input.installerUrl.trim();
  if (!cleanUrl.startsWith('https://') || cleanUrl.length < 8 || cleanUrl.length > 600) {
    throw new Error('Provide a valid HTTPS GitHub Release download URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error('Malformed GitHub Release URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS release URLs are permitted.');
  }
  const cleanVersion = (input.version || '').trim().slice(0, 32);
  const cleanNotes = (input.releaseNotes || '').trim().slice(0, 240);
  const payload: Record<string, unknown> = {
    installerUrl: cleanUrl,
    updatedBy: adminUid,
    updatedAt: serverTimestamp(),
  };
  if (cleanVersion) payload.version = cleanVersion;
  if (cleanNotes) payload.releaseNotes = cleanNotes;
  try {
    await setDoc(doc(db, 'platformSettings', 'launcher'), payload);
    await writeAuditLog(
      adminUid,
      'LAUNCHER_RELEASE_UPDATED',
      'platformSetting',
      'launcher',
      `Updated launcher setup URL${cleanVersion ? ` (${cleanVersion})` : ''}`
    ).catch(() => undefined);
    return {
      installerUrl: cleanUrl,
      version: cleanVersion || undefined,
      releaseNotes: cleanNotes || undefined,
      updatedBy: adminUid,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'platformSettings/launcher');
  }
}

// ---------- Friends, Direct Chat, Wishlists, Family Sharing & Game Gifting ----------

export function getAcceptedFriends(requests: FriendRequestRecord[], currentUid: string): AcceptedFriendSummary[] {
  const map = new Map<string, AcceptedFriendSummary>();
  for (const r of requests) {
    if (r.status !== 'accepted') continue;
    if (r.fromUid === currentUid && r.toUid !== currentUid) {
      map.set(r.toUid, { requestId: r.id, uid: r.toUid, displayName: r.toName });
    } else if (r.toUid === currentUid && r.fromUid !== currentUid) {
      map.set(r.fromUid, { requestId: r.id, uid: r.fromUid, displayName: r.fromName });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function removeFriendRelation(requestId: string): Promise<void> {
  const safeId = sanitizeId(requestId);
  try {
    await deleteDoc(doc(db, 'friendRequests', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `friendRequests/${safeId}`);
  }
}

export function getChatThreadId(uidA: string, uidB: string): string {
  const pair = [sanitizeId(uidA), sanitizeId(uidB)].sort();
  return sanitizeId(`${pair[0]}_${pair[1]}`);
}

export async function fetchChatThreads(uid: string): Promise<ChatThreadRecord[]> {
  try {
    const q = query(collection(db, 'chatThreads'), where('participants', 'array-contains', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const namesRaw = (d.participantNames && typeof d.participantNames === 'object' ? d.participantNames : {}) as Record<string, unknown>;
        const participantNames: Record<string, string> = {};
        Object.entries(namesRaw).forEach(([k, v]) => {
          participantNames[k] = String(v || 'Player');
        });
        return {
          id: docSnap.id,
          participants: Array.isArray(d.participants) ? d.participants.map(String) : [],
          participantNames,
          lastMessage: String(d.lastMessage || ''),
          lastSenderUid: String(d.lastSenderUid || ''),
          createdAt: d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined,
          updatedAt: d.updatedAt?.toDate ? d.updatedAt.toDate().toISOString() : undefined,
        };
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'chatThreads');
  }
}

export function subscribeToChatMessages(
  threadId: string,
  onMessages: (msgs: ChatMessageRecord[]) => void,
  onError?: () => void
): () => void {
  const safeThreadId = sanitizeId(threadId);
  const q = query(
    collection(db, 'chatThreads', safeThreadId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: ChatMessageRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          threadId: String(d.threadId || safeThreadId),
          senderUid: String(d.senderUid || ''),
          senderName: String(d.senderName || 'Player'),
          body: String(d.body || ''),
          createdAt: d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined,
        };
      });
      onMessages(items);
    },
    () => {
      onError?.();
    }
  );
}

export async function sendChatMessage(
  user: User,
  friendUid: string,
  friendName: string,
  rawBody: string
): Promise<string> {
  const body = rawBody.trim().slice(0, 1000);
  if (!body) throw new Error('Enter a message first.');
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before sending messages.');
  }
  const safeFriendUid = sanitizeId(friendUid);
  const threadId = getChatThreadId(user.uid, safeFriendUid);
  const myName = (user.displayName || 'Player').slice(0, 60);
  const peerName = (friendName || 'Player').slice(0, 60);
  const participants = [user.uid, safeFriendUid].sort();
  const threadRef = doc(db, 'chatThreads', threadId);
  const preview = body.slice(0, 240);

  try {
    const existing = await getDoc(threadRef);
    const participantNames = {
      [user.uid]: myName,
      [safeFriendUid]: peerName,
    };
    if (!existing.exists()) {
      await setDoc(threadRef, {
        threadId,
        participants,
        participantNames,
        lastMessage: preview,
        lastSenderUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(threadRef, {
        participantNames,
        lastMessage: preview,
        lastSenderUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }

    const msgDoc = await addDoc(collection(db, 'chatThreads', threadId, 'messages'), {
      threadId,
      senderUid: user.uid,
      senderName: myName,
      body,
      createdAt: serverTimestamp(),
    });

    await createNotification({
      userId: safeFriendUid,
      fromUid: user.uid,
      fromName: myName,
      type: 'chat_message',
      title: `New message from ${myName}`,
      body: preview.slice(0, 180),
      refId: threadId,
    }).catch(() => undefined);

    return msgDoc.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `chatThreads/${threadId}`);
  }
}

export async function fetchFriendWishlist(friendUid: string): Promise<LibraryEntry[]> {
  const safeUid = sanitizeId(friendUid);
  try {
    const q = query(
      collection(db, 'libraryItems'),
      where('userId', '==', safeUid),
      where('ownershipStatus', '==', 'wishlist'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        userId: String(d.userId || safeUid),
        gameId: String(d.gameId || ''),
        gameTitle: String(d.gameTitle || 'Game'),
        coverImage: String(d.coverImage || ''),
        logoUrl: d.logoUrl ? String(d.logoUrl) : undefined,
        ownershipStatus: 'wishlist',
        installed: Boolean(d.installed),
        favorite: Boolean(d.favorite),
        playtimeMinutes: Number(d.playtimeMinutes || 0),
        version: d.version ? String(d.version) : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'libraryItems');
  }
}

function mapFamilyGroup(docSnap: { id: string; data: () => Record<string, unknown> }): FamilyGroupRecord {
  const d = docSnap.data();
  const namesRaw = (d.memberNames && typeof d.memberNames === 'object' ? d.memberNames : {}) as Record<string, unknown>;
  const memberNames: Record<string, string> = {};
  Object.entries(namesRaw).forEach(([k, v]) => {
    memberNames[k] = String(v || 'Player');
  });
  const createdTs = d.createdAt as { toDate?: () => Date } | undefined;
  const updatedTs = d.updatedAt as { toDate?: () => Date } | undefined;
  return {
    id: docSnap.id,
    ownerUid: String(d.ownerUid || ''),
    ownerName: String(d.ownerName || 'Player'),
    name: String(d.name || 'Family Group'),
    memberUids: Array.isArray(d.memberUids) ? d.memberUids.map(String) : [],
    memberNames,
    createdAt: createdTs?.toDate ? createdTs.toDate().toISOString() : undefined,
    updatedAt: updatedTs?.toDate ? updatedTs.toDate().toISOString() : undefined,
  };
}

export async function fetchMyFamilyGroups(uid: string): Promise<FamilyGroupRecord[]> {
  try {
    const q = query(collection(db, 'familyGroups'), where('memberUids', 'array-contains', uid), limit(10));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => mapFamilyGroup({ id: docSnap.id, data: () => docSnap.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'familyGroups');
  }
}

export async function createFamilyGroup(user: User, rawName: string): Promise<FamilyGroupRecord> {
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before creating a family group.');
  }
  const name = rawName.trim().slice(0, 60);
  if (name.length < 2) throw new Error('Enter a family group name (at least 2 characters).');
  const ownerName = (user.displayName || 'Player').slice(0, 60);
  const id = sanitizeId(`fam_${Date.now().toString(36)}_${user.uid.slice(0, 6)}`);
  try {
    await setDoc(doc(db, 'familyGroups', id), {
      ownerUid: user.uid,
      ownerName,
      name,
      memberUids: [user.uid],
      memberNames: { [user.uid]: ownerName },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerUid: user.uid,
      ownerName,
      name,
      memberUids: [user.uid],
      memberNames: { [user.uid]: ownerName },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `familyGroups/${id}`);
  }
}

export async function addFamilyMember(
  currentUser: User,
  group: FamilyGroupRecord,
  memberUid: string,
  memberName: string
): Promise<void> {
  const safeUid = sanitizeId(memberUid);
  if (group.memberUids.includes(safeUid)) {
    throw new Error('This player is already in your family group.');
  }
  if (group.memberUids.length >= 5) {
    throw new Error('Family groups support up to 5 members.');
  }
  const nextUids = [...group.memberUids, safeUid];
  const nextNames = { ...group.memberNames, [safeUid]: (memberName || 'Player').slice(0, 60) };
  try {
    await updateDoc(doc(db, 'familyGroups', sanitizeId(group.id)), {
      memberUids: nextUids,
      memberNames: nextNames,
      updatedAt: serverTimestamp(),
    });
    await createNotification({
      userId: safeUid,
      fromUid: currentUser.uid,
      fromName: (currentUser.displayName || 'Player').slice(0, 60),
      type: 'family_invite',
      title: `Added to ${group.name}`,
      body: `${currentUser.displayName || 'A friend'} added you to the "${group.name}" Family Sharing group.`,
      refId: group.id,
    }).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `familyGroups/${group.id}`);
  }
}

export async function removeFamilyMember(group: FamilyGroupRecord, memberUid: string): Promise<void> {
  const safeUid = sanitizeId(memberUid);
  const nextUids = group.memberUids.filter((u) => u !== safeUid);
  const nextNames = { ...group.memberNames };
  delete nextNames[safeUid];
  try {
    await updateDoc(doc(db, 'familyGroups', sanitizeId(group.id)), {
      memberUids: nextUids,
      memberNames: nextNames,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `familyGroups/${group.id}`);
  }
}

export async function deleteFamilyGroup(groupId: string): Promise<void> {
  const safeId = sanitizeId(groupId);
  try {
    await deleteDoc(doc(db, 'familyGroups', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `familyGroups/${safeId}`);
  }
}

export async function fetchFamilyShares(groupId: string): Promise<FamilyShareRecord[]> {
  const safeGroupId = sanitizeId(groupId);
  try {
    const q = query(collection(db, 'familyGroups', safeGroupId, 'shares'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        groupId: String(d.groupId || safeGroupId),
        ownerUid: String(d.ownerUid || ''),
        ownerName: String(d.ownerName || 'Player'),
        gameId: String(d.gameId || docSnap.id),
        gameTitle: String(d.gameTitle || 'Game'),
        coverImage: d.coverImage ? String(d.coverImage) : undefined,
        version: d.version ? String(d.version) : undefined,
        createdAt: d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `familyGroups/${safeGroupId}/shares`);
  }
}

export async function shareGameWithFamily(
  user: User,
  groupId: string,
  entry: { gameId: string; gameTitle: string; coverImage?: string; version?: string }
): Promise<void> {
  const safeGroupId = sanitizeId(groupId);
  const safeGameId = sanitizeId(entry.gameId);
  const payload: Record<string, unknown> = {
    groupId: safeGroupId,
    ownerUid: user.uid,
    ownerName: (user.displayName || 'Player').slice(0, 60),
    gameId: safeGameId,
    gameTitle: entry.gameTitle.slice(0, 100),
    createdAt: serverTimestamp(),
  };
  if (entry.coverImage) payload.coverImage = entry.coverImage.slice(0, 500);
  if (entry.version) payload.version = entry.version.slice(0, 32);
  try {
    await setDoc(doc(db, 'familyGroups', safeGroupId, 'shares', safeGameId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `familyGroups/${safeGroupId}/shares/${safeGameId}`);
  }
}

export async function unshareGameFromFamily(groupId: string, gameId: string): Promise<void> {
  const safeGroupId = sanitizeId(groupId);
  const safeGameId = sanitizeId(gameId);
  try {
    await deleteDoc(doc(db, 'familyGroups', safeGroupId, 'shares', safeGameId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `familyGroups/${safeGroupId}/shares/${safeGameId}`);
  }
}

export async function fetchGameGifts(uid: string): Promise<GameGiftRecord[]> {
  try {
    const qIn = query(collection(db, 'gameGifts'), where('toUid', '==', uid), limit(40));
    const qOut = query(collection(db, 'gameGifts'), where('fromUid', '==', uid), limit(40));
    const [inSnap, outSnap] = await Promise.all([getDocs(qIn), getDocs(qOut)]);
    const map = new Map<string, GameGiftRecord>();
    [...inSnap.docs, ...outSnap.docs].forEach((docSnap) => {
      const d = docSnap.data();
      map.set(docSnap.id, {
        id: docSnap.id,
        fromUid: String(d.fromUid || ''),
        fromName: String(d.fromName || 'Player'),
        toUid: String(d.toUid || ''),
        toName: String(d.toName || 'Player'),
        gameId: String(d.gameId || ''),
        gameTitle: String(d.gameTitle || 'Game'),
        coverImage: d.coverImage ? String(d.coverImage) : undefined,
        logoUrl: d.logoUrl ? String(d.logoUrl) : undefined,
        message: d.message ? String(d.message) : undefined,
        amountUsd: Number(d.amountUsd || 0),
        paymentMethod: d.paymentMethod === 'wallet_balance' ? 'wallet_balance' : 'free',
        orderId: d.orderId ? String(d.orderId) : undefined,
        status: d.status === 'accepted' || d.status === 'declined' ? d.status : 'pending',
        createdAt: d.createdAt?.toDate ? d.createdAt.toDate().toISOString() : undefined,
        updatedAt: d.updatedAt?.toDate ? d.updatedAt.toDate().toISOString() : undefined,
      });
    });
    return Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'gameGifts');
  }
}

export async function sendGameGift(
  user: User,
  recipient: { uid: string; displayName: string },
  game: GameRecord,
  rawMessage?: string
): Promise<{ giftId: string; amountUsd: number; paymentMethod: 'free' | 'wallet_balance' }> {
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before sending gifts.');
  }
  const toUid = sanitizeId(recipient.uid);
  if (toUid === user.uid) {
    throw new Error('Pick a friend to send this gift to.');
  }
  const fromName = (user.displayName || 'Player').slice(0, 60);
  const toName = (recipient.displayName || 'Player').slice(0, 60);
  const cleanMessage = (rawMessage || '').trim().slice(0, 240);
  const safeGameId = sanitizeId(game.id);
  const response = await postStoreApi(user, 'gifts', {
    gameId: safeGameId,
    recipientUid: toUid,
    requestId: crypto.randomUUID().replace(/-/g, ''),
    ...(cleanMessage ? { message: cleanMessage } : {}),
  });
  const giftId = typeof response.giftId === 'string' ? response.giftId : '';
  const amountUsd = Number(response.amountUsd);
  const paymentMethod = response.paymentMethod === 'wallet_balance' ? 'wallet_balance' : 'free';
  if (!giftId || !Number.isFinite(amountUsd) || (response.paymentMethod !== 'free' && response.paymentMethod !== 'wallet_balance')) {
    throw new Error('Store API returned an invalid gift confirmation.');
  }

  await createNotification({
    userId: toUid,
    fromUid: user.uid,
    fromName,
    type: 'game_gift',
    title: `Gift from ${fromName}`,
    body: cleanMessage
      ? `${fromName} gifted you ${game.title.slice(0, 60)}: "${cleanMessage.slice(0, 140)}"`
      : `${fromName} gifted you ${game.title.slice(0, 60)} on EXALT!`,
    refId: giftId,
    gameId: safeGameId,
  }).catch(() => undefined);

  return { giftId, amountUsd, paymentMethod };
}

export async function respondToGameGift(
  user: User,
  gift: GameGiftRecord,
  status: 'accepted' | 'declined'
): Promise<void> {
  const giftRef = doc(db, 'gameGifts', sanitizeId(gift.id));
  try {
    await updateDoc(giftRef, {
      status,
      updatedAt: serverTimestamp(),
    });
    if (status === 'accepted') {
      const libRef = doc(db, 'libraryItems', sanitizeId(`${user.uid}_${gift.gameId}`));
      const existing = await getDoc(libRef);
      if (!existing.exists()) {
        await setDoc(libRef, {
          userId: user.uid,
          gameId: sanitizeId(gift.gameId),
          gameTitle: gift.gameTitle.slice(0, 100),
          coverImage: (gift.coverImage || '').slice(0, 500),
          ...(gift.logoUrl ? { logoUrl: gift.logoUrl.slice(0, 500) } : {}),
          ownershipStatus: 'owned',
          installed: false,
          favorite: false,
          playtimeMinutes: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const patch: Record<string, unknown> = {
          ownershipStatus: 'owned',
          updatedAt: serverTimestamp(),
        };
        if (gift.logoUrl) patch.logoUrl = gift.logoUrl.slice(0, 500);
        await updateDoc(libRef, patch);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `gameGifts/${gift.id}`);
  }
}
