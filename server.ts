import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData, Firestore, Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { AfricaNewsItem, LauncherMirror, LinkVerificationResult } from './shared/types.ts';
import { presignR2Request } from './shared/r2.ts';
import {
  DEVELOPER_COINS_PER_USD,
  DEVELOPER_REVENUE_SHARE_PERCENT,
  formatKsh,
  MAX_UPLOAD_SIZE_BYTES,
} from './shared/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const DIRECT_EXTENSIONS = ['.zip', '.exe', '.msi', '.7z', '.rar', '.tar.gz', '.tgz', '.appimage', '.deb', '.dmg', '.pak'];
const APPROVED_HOSTS = [
  'github.com',
  'objects.githubusercontent.com',
  'releases.githubusercontent.com',
  'itch.io',
  'archive.org',
  'cloudflarestorage.com',
  'r2.dev',
  's3.amazonaws.com',
  'storage.googleapis.com',
  'cdn.exalt.gg',
];

const PACKAGE_CONTENT_TYPES = [
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  'application/x-msdownload',
  'application/x-msi',
  'application/x-7z-compressed',
  'application/gzip',
  'application/x-tar',
  'binary/octet-stream',
];

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const a = parts[0];
    const b = parts[1];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<{ parsed: URL; host: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed URL format.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Internal or loopback hosts are blocked.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Private or link-local IP addresses are blocked.');
    }
    return { parsed, host };
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Host could not be resolved.');
  }

  if (!addresses.length) {
    throw new Error('Host returned no DNS records.');
  }

  for (const addr of addresses) {
    if (isPrivateOrBlockedIp(addr.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }

  return { parsed, host };
}

function detectExtension(urlStr: string, disposition?: string): string | undefined {
  const haystack = `${urlStr} ${disposition || ''}`.toLowerCase();
  for (const ext of DIRECT_EXTENSIONS) {
    const cleanPath = haystack.split('?')[0];
    if (cleanPath.endsWith(ext) || haystack.includes(`filename="${ext}`) || haystack.includes(`${ext}"`)) {
      return ext;
    }
  }
  return undefined;
}

function isApprovedHost(host: string): boolean {
  return APPROVED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and try again.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

const verifyLinkSchema = z.object({
  url: z.string().trim().min(8).max(600),
});

const hashCheckSchema = z.object({
  sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/, 'Checksum must be a valid 64-character hex SHA-256 digest.'),
});

const googleOAuthExchangeSchema = z.object({
  authorizationCode: z.string().min(1).max(4096),
  codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  redirectUri: z.string().url().max(256),
});

function isLoopbackOAuthRedirectUri(value: string): boolean {
  try {
    const url = new URL(value);
    const port = Number(url.port);
    return (
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535
    );
  } catch {
    return false;
  }
}

const requestIdSchema = z.string().regex(/^[a-fA-F0-9]{32}$/);
const gameIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const purchaseSchema = z.object({
  gameId: gameIdSchema,
  requestId: requestIdSchema,
  promoCode: z.string().trim().max(24).regex(/^[a-zA-Z0-9-]+$/).optional(),
});
const gameGiftSchema = z.object({
  gameId: gameIdSchema,
  requestId: requestIdSchema,
  recipientUid: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  message: z.string().max(240).optional(),
});
const launcherPairApprovalSchema = z.object({
  code: z.string().regex(/^[A-Z0-9]{12}$/),
  firebaseRefreshToken: z.string().min(20).max(4096),
});
const launcherPairPollSchema = z.object({
  deviceCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  includeRefreshToken: z.boolean().optional(),
});

class StoreRequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
    this.name = 'StoreRequestError';
  }
}

interface WalletSaleInput {
  orderId: string;
  transactionId: string;
  buyerUid: string;
  sellerUid: string;
  gameId: string;
  gameTitle: string;
  amountUsd: number;
  receiptCode: string;
  description: string;
  discountCode?: string;
  wallet: DocumentData;
  developerWallet?: DocumentData;
  createdAt: Timestamp;
}

function getServerFirestore(): Firestore {
  return getAdminFirestore(
    getAdminApp(),
    getServerFirebaseConfig()?.databaseId || '(default)',
  );
}

function writeWalletSale(transaction: Transaction, firestore: Firestore, sale: WalletSaleInput): number {
  const amountUsd = Number(sale.amountUsd.toFixed(2));
  const developerShareUsd = Number((amountUsd * DEVELOPER_REVENUE_SHARE_PERCENT / 100).toFixed(2));
  const coinsEarned = Math.round(developerShareUsd * DEVELOPER_COINS_PER_USD);
  const previousWallet = sale.wallet;
  const previousDeveloperWallet = sale.developerWallet || {};

  const order: DocumentData = {
    userId: sale.buyerUid,
    gameId: sale.gameId,
    gameTitle: sale.gameTitle.slice(0, 100),
    amountUsd,
    currency: 'USD',
    localAmount: amountUsd,
    paymentMethod: 'wallet_balance',
    paymentStatus: 'paid',
    sellerUid: sale.sellerUid,
    developerCoinsEarned: coinsEarned,
    receiptCode: sale.receiptCode,
    createdAt: sale.createdAt,
    updatedAt: sale.createdAt,
  };
  if (sale.discountCode) order.discountCode = sale.discountCode;

  transaction.set(firestore.collection('orders').doc(sale.orderId), order);
  transaction.set(firestore.collection('walletTransactions').doc(sale.transactionId), {
    txId: sale.transactionId,
    userId: sale.buyerUid,
    txType: 'purchase',
    amountUsd: Number((-amountUsd).toFixed(2)),
    points: 0,
    description: sale.description.slice(0, 160),
    refId: sale.orderId,
    createdAt: sale.createdAt,
  });
  transaction.set(firestore.collection('wallets').doc(sale.buyerUid), {
    userId: sale.buyerUid,
    balanceUsd: Number((Number(previousWallet.balanceUsd || 0) - amountUsd).toFixed(2)),
    pointsBalance: Number(previousWallet.pointsBalance || 0),
    lifetimePointsEarned: Number(previousWallet.lifetimePointsEarned || 0),
    currency: 'USD',
    depositsEnabled: false,
    lastTxId: sale.transactionId,
    updatedAt: sale.createdAt,
  }, { merge: true });
  transaction.set(firestore.collection('developerCoinEvents').doc(sale.orderId), {
    orderId: sale.orderId,
    developerUid: sale.sellerUid,
    buyerUid: sale.buyerUid,
    gameId: sale.gameId,
    gameTitle: sale.gameTitle.slice(0, 100),
    amountUsd,
    coinsEarned,
    createdAt: sale.createdAt,
  });
  transaction.set(firestore.collection('developerWallets').doc(sale.sellerUid), {
    developerUid: sale.sellerUid,
    coinsBalance: Number(previousDeveloperWallet.coinsBalance || 0) + coinsEarned,
    lifetimeCoinsEarned: Number(previousDeveloperWallet.lifetimeCoinsEarned || 0) + coinsEarned,
    totalSalesCount: Number(previousDeveloperWallet.totalSalesCount || 0) + 1,
    grossRevenueUsd: Number((Number(previousDeveloperWallet.grossRevenueUsd || 0) + amountUsd).toFixed(2)),
    lastOrderId: sale.orderId,
    updatedAt: sale.createdAt,
  }, { merge: true });

  return coinsEarned;
}

function effectiveStorePrice(game: DocumentData, promoDiscountPercent = 0): number {
  const basePrice = Number(game.priceUsd);
  const saleDiscountPercent = Number(game.discountPercent || 0);
  if (
    !Number.isFinite(basePrice) ||
    basePrice < 0 ||
    basePrice > 299.99 ||
    !Number.isFinite(saleDiscountPercent) ||
    saleDiscountPercent < 0 ||
    saleDiscountPercent > 100 ||
    !Number.isFinite(promoDiscountPercent) ||
    promoDiscountPercent < 0 ||
    promoDiscountPercent > 95
  ) {
    throw new StoreRequestError(409, 'This release has invalid pricing and cannot be purchased.');
  }
  return Number((basePrice * (1 - saleDiscountPercent / 100) * (1 - promoDiscountPercent / 100)).toFixed(2));
}

function respondToStoreError(res: Response, error: unknown, action: string): void {
  if (error instanceof StoreRequestError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  console.error(`${action} failed:`, error);
  res.status(503).json({ error: `${action} could not be completed. Please try again.` });
}

// ---- Server-only Firebase config loader (never exposed to clients or launcher) ----
interface ServerFirebaseConfig {
  apiKey: string;
  projectId: string;
  databaseId: string;
}

let cachedServerFbConfig: ServerFirebaseConfig | null = null;
function getServerFirebaseConfig(): ServerFirebaseConfig | null {
  if (cachedServerFbConfig) return cachedServerFbConfig;
  const envKey = (process.env.FIREBASE_WEB_API_KEY || '').trim();
  const envProj = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const envDb = (process.env.FIREBASE_DATABASE_ID || '').trim();
  let fileConfig: Record<string, unknown> = {};
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      fileConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
    }
  } catch {
    // Config missing or unreadable
  }
  const apiKey = envKey || String(fileConfig.apiKey || '');
  const projectId = envProj || String(fileConfig.projectId || '');
  if (!apiKey || !projectId) return null;

  cachedServerFbConfig = {
    apiKey,
    projectId,
    databaseId: envDb || String(fileConfig.firestoreDatabaseId || '(default)'),
  };
  return cachedServerFbConfig;
}

interface VerifiedAuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  emailVerified: boolean;
  idToken: string;
}

function getAdminApp() {
  const existing = getApps()[0];
  if (existing) return existing;

  const projectId = process.env.FIREBASE_PROJECT_ID || getServerFirebaseConfig()?.projectId;
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (serviceAccountJson) {
    let serviceAccount: Record<string, unknown>;
    try {
      serviceAccount = JSON.parse(serviceAccountJson) as Record<string, unknown>;
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');
    }
    return initializeApp({ credential: cert(serviceAccount as Parameters<typeof cert>[0]), projectId });
  }
  return initializeApp({ credential: applicationDefault(), projectId });
}

async function verifyFirebaseIdToken(reqOrToken: Request | string): Promise<VerifiedAuthUser | null> {
  const authHeader = typeof reqOrToken === 'string'
    ? reqOrToken
    : String(reqOrToken.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const idToken = match[1].trim();
  if (!idToken || idToken.startsWith('gl_') || idToken.length > 4096) return null;
  try {
    const adminApp = getAdminApp();
    const decoded = await getAdminAuth(adminApp).verifyIdToken(idToken, true);
    const user = await getAdminAuth(adminApp).getUser(decoded.uid);
    return {
      uid: user.uid,
      email: (user.email || decoded.email || '').slice(0, 180),
      displayName: (user.displayName || user.email?.split('@')[0] || 'EXALT Player').slice(0, 60),
      photoURL: (user.photoURL || '').slice(0, 500),
      emailVerified: user.emailVerified,
      idToken,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code && [
      'auth/argument-error',
      'auth/id-token-expired',
      'auth/id-token-revoked',
      'auth/invalid-id-token',
      'auth/user-disabled',
      'auth/user-not-found',
    ].includes(code)) {
      return null;
    }
    console.error('Firebase Admin token verification failed:', error);
    return null;
  }
}

interface ExaltPlayerProfile {
  playerId: string;
  firebaseUid: string;
  username: string;
  displayName: string;
  email: string;
  photoURL: string;
  createdAt: string;
  lastLoginAt: string;
}

function profileTimestamp(value: unknown, fallback: Timestamp): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return fallback.toDate().toISOString();
}

function defaultPlayerUsername(user: VerifiedAuthUser): string {
  const requested = (user.email.split('@')[0] || user.displayName)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
  return requested.length >= 2 ? requested : `player_${user.uid.slice(0, 8)}`;
}

async function upsertExaltPlayerProfile(
  user: VerifiedAuthUser,
  updateLastLogin: boolean,
): Promise<ExaltPlayerProfile> {
  const firestore = getAdminFirestore(
    getAdminApp(),
    getServerFirebaseConfig()?.databaseId || '(default)',
  );
  const profileRef = firestore.collection('playerProfiles').doc(user.uid);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(profileRef);
    const existing = snapshot.data() || {};
    const now = Timestamp.now();
    const createdAt = existing.createdAt instanceof Timestamp ? existing.createdAt : now;
    const lastLoginAt = updateLastLogin || !(existing.lastLoginAt instanceof Timestamp)
      ? now
      : existing.lastLoginAt;
    const profile = {
      playerId: typeof existing.playerId === 'string'
        ? existing.playerId
        : `EX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      firebaseUid: user.uid,
      username: typeof existing.username === 'string' ? existing.username : defaultPlayerUsername(user),
      displayName: user.displayName || String(existing.displayName || 'EXALT Player'),
      email: user.email || String(existing.email || ''),
      photoURL: user.photoURL || String(existing.photoURL || ''),
      createdAt,
      lastLoginAt,
      updatedAt: now,
    };
    transaction.set(profileRef, profile, { merge: true });
    return {
      playerId: profile.playerId,
      firebaseUid: profile.firebaseUid,
      username: profile.username,
      displayName: profile.displayName,
      email: profile.email,
      photoURL: profile.photoURL,
      createdAt: profileTimestamp(profile.createdAt, now),
      lastLoginAt: profileTimestamp(profile.lastLoginAt, now),
    };
  });
}

// ---- Launcher Google Sign-In Pairing & Opaque Sessions (zero Firebase keys in launcher) ----
interface LauncherSession {
  token: string;
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  emailVerified: boolean;
  idToken: string;
  createdAt: number;
  expiresAt: number;
  profile?: ExaltPlayerProfile;
}

const downloadTickets = new Map<string, { gameId: string; uid: string; expiresAt: number; used: boolean }>();

interface EncryptedLauncherPayload {
  version: 1;
  iv: string;
  authTag: string;
  ciphertext: string;
}

function getLauncherPairingEncryptionKey(): Buffer {
  const encodedKey = (process.env.EXALT_LAUNCHER_PAIRING_ENCRYPTION_KEY || '').trim();
  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encodedKey) {
    throw new Error('EXALT_LAUNCHER_PAIRING_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

function encryptLauncherPayload(value: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getLauncherPairingEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  const payload: EncryptedLauncherPayload = {
    version: 1,
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
  return JSON.stringify(payload);
}

function decryptLauncherPayload<T>(encodedPayload: string): T {
  const parsed: unknown = JSON.parse(encodedPayload);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('version' in parsed) ||
    parsed.version !== 1 ||
    !('iv' in parsed) ||
    typeof parsed.iv !== 'string' ||
    !('authTag' in parsed) ||
    typeof parsed.authTag !== 'string' ||
    !('ciphertext' in parsed) ||
    typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('Stored launcher authentication data is malformed.');
  }
  const payload = parsed as EncryptedLauncherPayload;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getLauncherPairingEncryptionKey(),
    Buffer.from(payload.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

function storedTimestampMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  return typeof value === 'number' ? value : 0;
}

function cleanupEphemeralMaps() {
  const now = Date.now();
  for (const [k, v] of downloadTickets.entries()) {
    if (now > v.expiresAt || v.used) downloadTickets.delete(k);
  }
}

async function getLauncherSession(req: Request): Promise<LauncherSession | null> {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(gl_[a-zA-Z0-9_-]+)$/i);
  if (!match) return null;
  const sessionToken = match[1];
  const sessionRef = getServerFirestore().collection('launcherSessions').doc(sessionToken);
  const snapshot = await sessionRef.get();
  const storedPayload = snapshot.data()?.encryptedSession;
  if (!snapshot.exists || typeof storedPayload !== 'string') return null;
  const session = decryptLauncherPayload<LauncherSession>(storedPayload);
  if (session.token !== sessionToken) {
    throw new Error('Stored launcher session token does not match its record.');
  }
  if (Date.now() > session.expiresAt) {
    await sessionRef.delete();
    return null;
  }
  return session;
}

async function authenticateWebOrLauncher(req: Request): Promise<{ uid: string; emailVerified: boolean; idToken?: string; viaLauncher: boolean } | null> {
  const launcherSession = await getLauncherSession(req);
  if (launcherSession) {
    return {
      uid: launcherSession.uid,
      emailVerified: launcherSession.emailVerified,
      idToken: launcherSession.idToken,
      viaLauncher: true,
    };
  }
  const webUser = await verifyFirebaseIdToken(req);
  if (webUser) {
    return {
      uid: webUser.uid,
      emailVerified: webUser.emailVerified,
      idToken: webUser.idToken,
      viaLauncher: false,
    };
  }
  return null;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// ---- SSRF-safe Africa Gaming News RSS/Atom Aggregator ----
const AFRICA_NEWS_ALLOWED_HOSTS = [
  'news.google.com',
  'techcabal.com',
  'techpoint.africa',
  'disruptafrica.com',
  'itnewsafrica.com',
  'gamesindustry.biz',
];

const AFRICA_NEWS_FEEDS: Array<{ url: string; source: string; region: string; category: string }> = [
  {
    url: 'https://news.google.com/rss/search?q=Africa+video+games+OR+esports+OR+game+studios&hl=en-KE&gl=KE&ceid=KE:en',
    source: 'Africa Gaming Wire',
    region: 'Pan-Africa',
    category: 'Industry',
  },
  {
    url: 'https://news.google.com/rss/search?q=Kenya+OR+Nigeria+OR+South+Africa+gaming+studio+indie+game&hl=en&gl=US&ceid=US:en',
    source: 'Indie Africa',
    region: 'KE / NG / ZA',
    category: 'Studios',
  },
  {
    url: 'https://techcabal.com/feed/',
    source: 'TechCabal',
    region: 'Africa',
    category: 'Tech & Games',
  },
  {
    url: 'https://disruptafrica.com/feed/',
    source: 'Disrupt Africa',
    region: 'Africa',
    category: 'Ecosystem',
  },
];

let africaNewsCache: { fetchedAt: number; items: AfricaNewsItem[]; live: boolean; warning?: string } | null = null;
const NEWS_CACHE_TTL_MS = 30 * 60 * 1000;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16) || 32))
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code) || 32))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

const FALLBACK_NEWS_IMAGES: Array<{ match: RegExp; image: string }> = [
  { match: /esport|tournament|arena|championship|league|valorant|fifa|fc\s?\d+|cup|finals/i, image: '/news/esports.jpg' },
  { match: /expo|event|summit|conference|festival|showcase|week|award|comic con/i, image: '/news/expo.jpg' },
  { match: /studio|indie|dev|developer|unity|unreal|godot|launch|funding|raise|seed/i, image: '/news/indie_dev.jpg' },
  { match: /.*/, image: '/news/console_mobile.jpg' },
];

function pickNewsFallbackImage(text: string, index = 0): string {
  for (const rule of FALLBACK_NEWS_IMAGES) {
    if (rule.match.test(text) && rule.image !== '/news/console_mobile.jpg') return rule.image;
  }
  const pool = ['/news/esports.jpg', '/news/indie_dev.jpg', '/news/console_mobile.jpg', '/news/expo.jpg'];
  return pool[index % pool.length];
}

function extractImageUrl(rawBlock: string): string | undefined {
  const candidates: string[] = [];
  const mediaContent = rawBlock.match(/<media:content[^>]+url=["']([^"']+)["']/i);
  if (mediaContent) candidates.push(mediaContent[1]);
  const mediaThumb = rawBlock.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
  if (mediaThumb) candidates.push(mediaThumb[1]);
  const enclosure = rawBlock.match(/<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["']/i)
    || rawBlock.match(/<enclosure[^>]+url=["']([^"']+)["'][^>]+type=["']image\/[^"']+["']/i);
  if (enclosure) candidates.push(enclosure[1]);
  const imgTag = rawBlock.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgTag) candidates.push(imgTag[1]);
  const encoded = rawBlock.match(/<(?:content:encoded|description)[^>]*>([\s\S]*?)<\/(?:content:encoded|description)>/i);
  if (encoded) {
    const decoded = encoded[1]
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
    const nestedImg = decoded.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (nestedImg) candidates.push(nestedImg[1]);
  }
  for (const raw of candidates) {
    const cleaned = decodeXmlEntities(raw).trim();
    if (isSafeHttpUrl(cleaned) && !/pixel|tracker|1x1|gravatar|avatar/i.test(cleaned)) {
      return cleaned;
    }
  }
  return undefined;
}

const EDITORIAL_AFRICA_HIGHLIGHTS: AfricaNewsItem[] = [
  {
    id: 'ed_africa_indie',
    title: 'Independent Studios Building Next-Gen PC Games Across Nairobi, Lagos & Cape Town',
    summary: 'Follow African creators shipping verified PC games and Windows .exe tools directly to players through the EXALT Store and Launcher.',
    url: 'https://techcabal.com',
    source: 'EXALT Spotlight',
    publishedAt: '2026-12-29T08:00:00.000Z',
    region: 'East & West Africa',
    category: 'Indie Studios',
    imageUrl: '/news/indie_dev.jpg',
    isEditorial: true,
  },
  {
    id: 'ed_africa_esports',
    title: 'Competitive Esports Arenas & Campus Leagues Driving Growth Across the Continent',
    summary: 'LAN tournaments, community cups, and regional qualifiers continue to connect competitive PC and console players across Kenya, Nigeria, Ghana, and South Africa.',
    url: 'https://disruptafrica.com',
    source: 'EXALT Spotlight',
    publishedAt: '2026-12-28T16:00:00.000Z',
    region: 'Pan-Africa',
    category: 'Esports',
    imageUrl: '/news/esports.jpg',
    isEditorial: true,
  },
  {
    id: 'ed_africa_expo',
    title: 'Showcases, Playtests & Developer Meetups Connecting African Gaming Communities',
    summary: 'Demo booths, indie playtest sessions, and creator showcases give emerging studios direct player feedback before launch day.',
    url: 'https://techcabal.com',
    source: 'EXALT Spotlight',
    publishedAt: '2026-12-27T12:00:00.000Z',
    region: 'Africa',
    category: 'Events & Expos',
    imageUrl: '/news/expo.jpg',
    isEditorial: true,
  },
  {
    id: 'ed_africa_setup',
    title: 'KSh Local Pricing & Direct Launcher Installs Built for African PC Players',
    summary: 'Every game uploaded on EXALT supports KSh wallet pricing, SHA-256 file verification, and fast desktop launcher installs up to 4 GB.',
    url: 'https://disruptafrica.com',
    source: 'EXALT Spotlight',
    publishedAt: '2026-12-26T10:00:00.000Z',
    region: 'Kenya & Beyond',
    category: 'Ecosystem',
    imageUrl: '/news/console_mobile.jpg',
    isEditorial: true,
  },
];

function parseRssOrAtom(xml: string, meta: { source: string; region: string; category: string }): AfricaNewsItem[] {
  const items: AfricaNewsItem[] = [];
  const itemMatches = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) || [];
  const gamingRelevance = /game|gaming|esport|studio|indie|playstation|xbox|nintendo|steam|unity|unreal|mobile gaming|console|developer|tech|startup|ai|kenya|nigeria|africa|south africa|ghana|egypt/i;

  let idx = 0;
  for (const rawBlock of itemMatches.slice(0, 18)) {
    const title = extractTag(rawBlock, 'title').slice(0, 180);
    if (!title) continue;
    let link = extractTag(rawBlock, 'link');
    if (!link) {
      const hrefMatch = rawBlock.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefMatch) link = decodeXmlEntities(hrefMatch[1]);
    }
    if (!isSafeHttpUrl(link)) continue;
    const summary = (extractTag(rawBlock, 'description') || extractTag(rawBlock, 'summary') || '').slice(0, 260);
    if (meta.source === 'TechCabal' || meta.source === 'Disrupt Africa') {
      if (!/game|gaming|esport|studio|console|steam|indie|play|app/i.test(`${title} ${summary}`)) continue;
    } else if (!gamingRelevance.test(`${title} ${summary}`)) {
      continue;
    }
    const pubRaw = extractTag(rawBlock, 'pubDate') || extractTag(rawBlock, 'published') || extractTag(rawBlock, 'updated');
    const pubDate = pubRaw && !Number.isNaN(Date.parse(pubRaw)) ? new Date(pubRaw).toISOString() : new Date().toISOString();
    const id = crypto.createHash('sha1').update(`${meta.source}:${link}`).digest('hex').slice(0, 16);
    const extractedImg = extractImageUrl(rawBlock);
    items.push({
      id,
      title,
      summary: summary || `Latest gaming update from ${meta.source}.`,
      url: link,
      source: meta.source,
      publishedAt: pubDate,
      region: meta.region,
      category: meta.category,
      imageUrl: extractedImg || pickNewsFallbackImage(`${title} ${summary} ${meta.category}`, idx),
    });
    idx += 1;
  }
  return items;
}

async function fetchAfricaGamingNews(forceRefresh = false): Promise<{ items: AfricaNewsItem[]; live: boolean; fetchedAt: string; warning?: string }> {
  const now = Date.now();
  if (!forceRefresh && africaNewsCache && now - africaNewsCache.fetchedAt < NEWS_CACHE_TTL_MS) {
    return {
      items: africaNewsCache.items,
      live: africaNewsCache.live,
      fetchedAt: new Date(africaNewsCache.fetchedAt).toISOString(),
      warning: africaNewsCache.warning,
    };
  }

  const results = await Promise.allSettled(
    AFRICA_NEWS_FEEDS.map(async (feed) => {
      const { parsed, host } = await assertSafeExternalUrl(feed.url);
      if (parsed.protocol !== 'https:' || !AFRICA_NEWS_ALLOWED_HOSTS.includes(host)) {
        throw new Error('News feed host not on allowlist.');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'EXALT-NewsWire/1.0 (+https://exalt.gg)',
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
          },
        });
        clearTimeout(timer);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const text = await resp.text();
        return parseRssOrAtom(text.slice(0, 500_000), feed);
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    })
  );

  const merged: AfricaNewsItem[] = [];
  const seenUrls = new Set<string>();
  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const item of r.value) {
        if (seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        merged.push(item);
      }
    }
  }
  merged.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const capped = merged.slice(0, 18);

  if (capped.length > 0) {
    africaNewsCache = { fetchedAt: now, items: capped, live: true };
    return { items: capped, live: true, fetchedAt: new Date(now).toISOString() };
  }

  const warning = 'Showing curated African gaming highlights while external RSS feeds are temporarily unreachable.';
  africaNewsCache = { fetchedAt: now, items: EDITORIAL_AFRICA_HIGHLIGHTS, live: false, warning };
  return { items: EDITORIAL_AFRICA_HIGHLIGHTS, live: false, fetchedAt: new Date(now).toISOString(), warning };
}

// ---- Safe uploads directory helpers (4 GB max, path traversal confined) ----
const UPLOADS_ROOT = path.resolve(__dirname, 'uploads', 'packages');
const ALLOWED_UPLOAD_EXTENSIONS = ['.exe', '.zip', '.msi', '.7z', '.tgz', '.gz'];

function ensureUploadsDir() {
  if (!fs.existsSync(UPLOADS_ROOT)) {
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
  }
}

function resolveInsideUploads(fileName: string): string {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(UPLOADS_ROOT, safeBase);
  if (!resolved.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  return resolved;
}

const MEDIA_ROOT = path.resolve(__dirname, 'uploads', 'media');
const ALLOWED_IMAGE_EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const ALLOWED_VIDEO_EXT_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.m4v': 'video/mp4',
};
const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_TRAILER_UPLOAD_BYTES = 45 * 1024 * 1024;

function ensureMediaDir() {
  if (!fs.existsSync(MEDIA_ROOT)) {
    fs.mkdirSync(MEDIA_ROOT, { recursive: true });
  }
}

function resolveInsideMedia(fileName: string): string {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(MEDIA_ROOT, safeBase);
  if (!resolved.startsWith(MEDIA_ROOT + path.sep)) {
    throw new Error('Invalid media path.');
  }
  return resolved;
}

function isValidImageMagic(buf: Buffer, ext: string): boolean {
  if (buf.length < 12) return false;
  if (ext === '.png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.gif') {
    return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  }
  if (ext === '.webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function getRequestPublicOrigin(req: Request): string {
  const envOrigin = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envOrigin && /^https?:\/\//i.test(envOrigin)) return envOrigin;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (host) return `${proto}://${host}`;
  return `http://127.0.0.1:${PORT}`;
}

// ---- Firestore REST helpers for server-proxied launcher calls ----
function fsFieldString(f: Record<string, unknown> | undefined, key: string): string {
  const v = f?.[key] as { stringValue?: string } | undefined;
  return typeof v?.stringValue === 'string' ? v.stringValue : '';
}
function fsFieldNumber(f: Record<string, unknown> | undefined, key: string): number {
  const v = f?.[key] as { integerValue?: string | number; doubleValue?: number } | undefined;
  return Number(v?.integerValue ?? v?.doubleValue ?? 0);
}
function fsFieldBool(f: Record<string, unknown> | undefined, key: string): boolean {
  const v = f?.[key] as { booleanValue?: boolean } | undefined;
  return Boolean(v?.booleanValue);
}
function fsFieldSpecs(f: Record<string, unknown> | undefined, key: string) {
  const v = f?.[key] as { mapValue?: { fields?: Record<string, unknown> } } | undefined;
  const mf = v?.mapValue?.fields;
  if (!mf) return undefined;
  return {
    os: fsFieldString(mf, 'os'),
    cpu: fsFieldString(mf, 'cpu'),
    ram: fsFieldString(mf, 'ram'),
    gpu: fsFieldString(mf, 'gpu'),
    storage: fsFieldString(mf, 'storage'),
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (
      req.path.startsWith('/api/launcher/') ||
      req.path.startsWith('/api/store/') ||
      req.path.startsWith('/api/profiles/') ||
      req.path.startsWith('/api/uploads/') ||
      req.path.startsWith('/api/news/') ||
      req.path === '/api/verify-link' ||
      req.path === '/api/hash-check' ||
      /^\/api\/games\/[^/]+\/(launcher-ticket|download)$/.test(req.path)
    ) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-File-Name');
      res.setHeader('Access-Control-Expose-Headers', 'X-EXALT-SHA256, Content-Disposition, Content-Length');
      if (req.path.startsWith('/api/launcher/auth/')) {
        res.setHeader('Cache-Control', 'no-store');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'exalt-api',
      mode: 'free-games-production',
    });
  });

  // SSRF-safe external download URL verifier
  app.post('/api/verify-link', rateLimit(20, 60_000), async (req, res) => {
    const parsedBody = verifyLinkSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Provide a valid HTTP/HTTPS download URL (8–600 characters).' });
      return;
    }

    let currentUrl = parsedBody.data.url;
    const checkedAt = new Date().toISOString();

    try {
      let hops = 0;
      let finalResponse: globalThis.Response | null = null;
      let finalHost = '';

      while (hops <= 3) {
        const { parsed, host } = await assertSafeExternalUrl(currentUrl);
        finalHost = host;
        currentUrl = parsed.toString();

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const resp = await fetch(currentUrl, {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'EXALT-LinkVerifier/1.0 (+https://exalt.gg)',
            },
          });
          clearTimeout(timer);

          if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc) {
              finalResponse = resp;
              break;
            }
            currentUrl = new URL(loc, currentUrl).toString();
            hops += 1;
            continue;
          }

          finalResponse = resp;
          break;
        } catch (fetchErr) {
          clearTimeout(timer);
          throw fetchErr;
        }
      }

      if (!finalResponse) {
        const blocked: LinkVerificationResult = {
          valid: false,
          isDirectPackage: false,
          classification: 'unreachable',
          finalUrl: currentUrl,
          host: finalHost,
          reason: 'Too many redirects or no response from host.',
          checkedAt,
        };
        res.json(blocked);
        return;
      }

      const contentType = (finalResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const disposition = finalResponse.headers.get('content-disposition') || undefined;
      const contentLengthHeader = finalResponse.headers.get('content-length');
      const contentLengthBytes = contentLengthHeader ? Number(contentLengthHeader) : undefined;
      const ext = detectExtension(currentUrl, disposition);
      const isHtml = contentType === 'text/html' || contentType === 'application/xhtml+xml';
      const isAttachment = Boolean(disposition && disposition.toLowerCase().includes('attachment'));
      const isPkgMime = PACKAGE_CONTENT_TYPES.includes(contentType);
      const isDirect = !isHtml && (isAttachment || isPkgMime || Boolean(ext));
      const trustedHost = isApprovedHost(finalHost);

      const result: LinkVerificationResult = {
        valid: finalResponse.ok && isDirect,
        isDirectPackage: isDirect,
        classification: isHtml ? 'webpage' : isDirect ? 'direct_package' : 'unreachable',
        finalUrl: currentUrl,
        host: finalHost,
        statusCode: finalResponse.status,
        contentType: contentType || 'unknown',
        contentLengthBytes: Number.isFinite(contentLengthBytes) ? contentLengthBytes : undefined,
        contentDisposition: disposition,
        detectedExtension: ext,
        reason: isHtml
          ? 'URL points to a webpage (text/html), not a direct downloadable game package.'
          : isDirect
            ? `Direct downloadable package detected${trustedHost ? ' on an approved mirror host' : ''}.`
            : `Host responded HTTP ${finalResponse.status} without a recognized package signature.`,
        checkedAt,
      };

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify URL.';
      const isBlocked = /blocked|restricted|loopback|only http|malformed/i.test(msg);
      const payload: LinkVerificationResult = {
        valid: false,
        isDirectPackage: false,
        classification: isBlocked ? 'blocked' : 'unreachable',
        finalUrl: currentUrl,
        host: (() => {
          try {
            return new URL(currentUrl).hostname;
          } catch {
            return '';
          }
        })(),
        reason: isBlocked
          ? msg
          : 'Remote host did not answer HEAD inspection from this network. Direct package URLs can still be reviewed manually by admins.',
        checkedAt,
      };
      res.json(payload);
    }
  });

  app.post('/api/hash-check', rateLimit(40, 60_000), (req, res) => {
    const parsed = hashCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ valid: false, error: parsed.error.issues[0]?.message || 'Invalid SHA-256 checksum.' });
      return;
    }
    res.json({ valid: true, normalized: parsed.data.sha256.toLowerCase() });
  });

  app.get('/api/launcher/manifest/:gameId', rateLimit(60, 60_000), (req, res) => {
    const gameId = String(req.params.gameId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(gameId)) {
      res.status(400).json({ error: 'Invalid game identifier.' });
      return;
    }
    res.json({
      schemaVersion: '1.0',
      gameId,
      launcherMinVersion: '0.5.0',
      supportedPlatforms: ['windows-x64', 'linux-x64'],
      verification: 'sha256',
      launcherOnlyDownload: true,
    });
  });

  // ---- Automatic Africa Gaming News feed ----
  app.get('/api/news/africa', rateLimit(30, 60_000), async (req, res) => {
    const force = req.query.refresh === '1';
    try {
      const payload = await fetchAfricaGamingNews(force);
      res.json(payload);
    } catch {
      res.json({
        items: [],
        live: false,
        fetchedAt: new Date().toISOString(),
        warning: 'Could not refresh Africa gaming news right now.',
      });
    }
  });

  // ---- Launcher Google Sign-In Pairing (zero Firebase keys in launcher) ----
  app.post('/api/launcher/auth/start', rateLimit(20, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    try {
      getLauncherPairingEncryptionKey();
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      const bytes = crypto.randomBytes(12);
      for (let i = 0; i < 12; i += 1) {
        code += alphabet[bytes[i] % alphabet.length];
      }
      const deviceCode = crypto.randomBytes(32).toString('base64url');
      const now = Date.now();
      const expiresAt = now + 15 * 60_000;
      await getServerFirestore().collection('launcherPairings').doc(code).create({
        deviceCodeHash: crypto.createHash('sha256').update(deviceCode).digest('hex'),
        createdAt: now,
        expiresAt: Timestamp.fromMillis(expiresAt),
        status: 'pending',
      });
      const proto = req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : req.protocol;
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`);
      const verifyPath = `/?launcherCode=${code}&autoGoogle=1`;
      const webAppBase = (process.env.EXALT_LAUNCHER_WEB_URL || '').trim().replace(/\/+$/, '');
      res.json({
        code,
        deviceCode,
        expiresAt: new Date(expiresAt).toISOString(),
        verifyPath,
        verifyUrl: webAppBase
          ? `${webAppBase}${verifyPath}`
          : `${proto}://${host}${verifyPath}`,
      });
    } catch (error) {
      console.error('Could not start launcher pairing:', error);
      res.status(503).json({ error: 'Device sign-in is temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/approve', rateLimit(20, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    try {
      const parsedBody = launcherPairApprovalSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Invalid device approval request.' });
        return;
      }
      const user = await verifyFirebaseIdToken(req);
      if (!user) {
        res.status(401).json({ error: 'Sign in with Google on the web app first.' });
        return;
      }
      getLauncherPairingEncryptionKey();
      const rawCode = parsedBody.data.code;
      const firestore = getServerFirestore();
      const pairingRef = firestore.collection('launcherPairings').doc(rawCode);
      const pairingSnapshot = await pairingRef.get();
      const pairing = pairingSnapshot.data();
      if (!pairingSnapshot.exists || !pairing || Date.now() > storedTimestampMillis(pairing.expiresAt)) {
        res.status(404).json({ error: 'Pairing code expired or not found. Generate a new code in the launcher.' });
        return;
      }
      if (pairing.status !== 'pending') {
        res.status(409).json({ error: 'This pairing code has already been used.' });
        return;
      }

      const firebaseConfig = getServerFirebaseConfig();
      if (!firebaseConfig) {
        res.status(503).json({ error: 'Device sign-in is not configured on EXALT.' });
        return;
      }
      const refreshResponse = await fetch(
        `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: parsedBody.data.firebaseRefreshToken,
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!refreshResponse.ok) {
        res.status(401).json({ error: 'Could not verify the approved Google account. Please sign in again.' });
        return;
      }
      const refreshedTokens: unknown = await refreshResponse.json();
      if (
        !refreshedTokens ||
        typeof refreshedTokens !== 'object' ||
        !('user_id' in refreshedTokens) ||
        refreshedTokens.user_id !== user.uid ||
        !('id_token' in refreshedTokens) ||
        typeof refreshedTokens.id_token !== 'string' ||
        !('refresh_token' in refreshedTokens) ||
        typeof refreshedTokens.refresh_token !== 'string'
      ) {
        res.status(401).json({ error: 'The approved session did not match the signed-in account.' });
        return;
      }
      const refreshedUser = await verifyFirebaseIdToken(`Bearer ${refreshedTokens.id_token}`);
      if (!refreshedUser || refreshedUser.uid !== user.uid || !refreshedUser.emailVerified) {
        res.status(401).json({ error: 'The approved Google account could not be verified.' });
        return;
      }

      const profile = await upsertExaltPlayerProfile(refreshedUser, true);
      const sessionToken = `gl_${crypto.randomBytes(24).toString('base64url')}`;
      const now = Date.now();
      const session: LauncherSession = {
        token: sessionToken,
        uid: refreshedUser.uid,
        email: refreshedUser.email,
        displayName: refreshedUser.displayName,
        photoURL: refreshedUser.photoURL,
        emailVerified: refreshedUser.emailVerified,
        idToken: refreshedUser.idToken,
        createdAt: now,
        expiresAt: now + 7 * 24 * 60 * 60_000,
        profile,
      };
      const sessionRef = firestore.collection('launcherSessions').doc(sessionToken);
      const approvalState = await firestore.runTransaction(async (transaction) => {
        const latestPairingSnapshot = await transaction.get(pairingRef);
        const latestPairing = latestPairingSnapshot.data();
        if (
          !latestPairingSnapshot.exists ||
          !latestPairing ||
          Date.now() > storedTimestampMillis(latestPairing.expiresAt)
        ) {
          return 'expired';
        }
        if (latestPairing.status !== 'pending') return 'used';
        transaction.create(sessionRef, {
          encryptedSession: encryptLauncherPayload(session),
          expiresAt: Timestamp.fromMillis(session.expiresAt),
          createdAt: session.createdAt,
        });
        transaction.update(pairingRef, {
          status: 'approved',
          sessionToken,
          encryptedSession: encryptLauncherPayload(session),
          encryptedRefreshToken: encryptLauncherPayload(refreshedTokens.refresh_token),
          approvedAt: now,
        });
        return 'approved';
      });
      if (approvalState === 'expired') {
        res.status(404).json({ error: 'Pairing code expired. Generate a new code in the launcher.' });
        return;
      }
      if (approvalState !== 'approved') {
        res.status(409).json({ error: 'This pairing code has already been used.' });
        return;
      }
      res.json({ approved: true, displayName: refreshedUser.displayName, email: refreshedUser.email });
    } catch (error) {
      console.error('Could not approve launcher sign-in:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/google/exchange', rateLimit(10, 60_000), async (req, res) => {
    const parsedBody = googleOAuthExchangeSchema.safeParse(req.body);
    if (!parsedBody.success || !isLoopbackOAuthRedirectUri(parsedBody.data.redirectUri)) {
      res.status(400).json({ error: 'Invalid Google sign-in request.' });
      return;
    }

    const clientId = (process.env.EXALT_GOOGLE_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = (process.env.EXALT_GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
    if (!clientId.endsWith('.apps.googleusercontent.com') || !clientSecret) {
      console.error('Google OAuth exchange is missing server-side client configuration.');
      res.status(503).json({ error: 'Google sign-in is not configured on EXALT.' });
      return;
    }

    let tokenResponse: globalThis.Response;
    try {
      tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code: parsedBody.data.authorizationCode,
          code_verifier: parsedBody.data.codeVerifier,
          grant_type: 'authorization_code',
          redirect_uri: parsedBody.data.redirectUri,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      console.error('Could not reach Google for launcher sign-in:', error);
      res.status(502).json({ error: 'Google sign-in is temporarily unavailable.' });
      return;
    }

    if (!tokenResponse.ok) {
      console.error(`Google rejected a launcher token exchange (HTTP ${tokenResponse.status}).`);
      res.status(401).json({ error: 'Google could not verify the sign-in. Please try again.' });
      return;
    }

    let tokenPayload: unknown;
    try {
      tokenPayload = await tokenResponse.json();
    } catch (error) {
      console.error('Google returned invalid launcher token data:', error);
      res.status(502).json({ error: 'Google returned an invalid sign-in response.' });
      return;
    }

    if (
      !tokenPayload ||
      typeof tokenPayload !== 'object' ||
      !('id_token' in tokenPayload) ||
      typeof tokenPayload.id_token !== 'string' ||
      !tokenPayload.id_token
    ) {
      console.error('Google token response did not contain an ID token.');
      res.status(502).json({ error: 'Google returned an invalid sign-in response.' });
      return;
    }

    res.json({ idToken: tokenPayload.id_token });
  });

  app.post('/api/store/purchases', rateLimit(12, 60_000), async (req, res) => {
    const parsedBody = purchaseSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid purchase request.' });
      return;
    }

    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in again before purchasing.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before purchasing games.' });
      return;
    }

    const { gameId, requestId } = parsedBody.data;
    const promoCode = parsedBody.data.promoCode?.trim().toUpperCase();
    const userKey = crypto.createHash('sha256').update(user.uid).digest('hex');
    const orderId = `ord_${userKey}_${requestId.toLowerCase()}`;
    const transactionId = `tx_${orderId}`;
    const firestore = getServerFirestore();
    const gameRef = firestore.collection('games').doc(gameId);
    const buyerWalletRef = firestore.collection('wallets').doc(user.uid);
    const sellerWalletRef = firestore.collection('developerWallets');
    const libraryItemId = `${user.uid}_${gameId}`.slice(0, 128);
    const libraryRef = firestore.collection('libraryItems').doc(libraryItemId);
    const orderRef = firestore.collection('orders').doc(orderId);
    const receiptCode = `EXLT-ORD-${requestId.slice(0, 16).toUpperCase()}`;

    try {
      const result = await firestore.runTransaction(async (transaction) => {
        const existingOrder = await transaction.get(orderRef);
        if (existingOrder.exists) {
          const existing = existingOrder.data() || {};
          if (existing.userId !== user.uid || existing.gameId !== gameId || existing.paymentMethod !== 'wallet_balance') {
            throw new StoreRequestError(409, 'This purchase request could not be verified.');
          }
          return {
            orderId,
            amountUsd: Number(existing.amountUsd || 0),
            coinsAwarded: Number(existing.developerCoinsEarned || 0),
          };
        }

        const gameSnapshot = await transaction.get(gameRef);
        if (!gameSnapshot.exists) {
          throw new StoreRequestError(404, 'This release is no longer available.');
        }
        const game = gameSnapshot.data() || {};
        if (game.approvalStatus !== 'approved') {
          throw new StoreRequestError(409, 'This release is not available for purchase.');
        }
        const sellerUid = String(game.developerUid || '');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sellerUid)) {
          throw new StoreRequestError(409, 'This release has invalid seller information.');
        }

        const walletSnapshot = await transaction.get(buyerWalletRef);
        const sellerWalletSnapshot = await transaction.get(sellerWalletRef.doc(sellerUid));
        const librarySnapshot = await transaction.get(libraryRef);
        let promoDiscountPercent = 0;
        let validPromoCode = '';
        if (promoCode) {
          const promotionSnapshot = await transaction.get(firestore.collection('promotions').doc(promoCode));
          const promotion = promotionSnapshot.data();
          const expiresAt = promotion?.expiresAt;
          const expiryMillis = expiresAt && typeof expiresAt.toMillis === 'function'
            ? expiresAt.toMillis()
            : expiresAt instanceof Date
              ? expiresAt.getTime()
              : Number.NaN;
          if (
            !promotionSnapshot.exists ||
            promotion?.active !== true ||
            (Number.isFinite(expiryMillis) && expiryMillis < Date.now())
          ) {
            throw new StoreRequestError(400, 'Promo code is invalid, paused, or expired.');
          }
          promoDiscountPercent = Number(promotion.discountPercent || 0);
          validPromoCode = promoCode;
        }

        const amountUsd = effectiveStorePrice(game, promoDiscountPercent);
        if (amountUsd <= 0) {
          throw new StoreRequestError(409, 'This release is free — use Claim free instead.');
        }
        if (librarySnapshot.exists && librarySnapshot.data()?.ownershipStatus === 'owned') {
          throw new StoreRequestError(409, 'You already own this release in your library.');
        }

        const wallet = walletSnapshot.data() || {};
        const currentBalance = Number(wallet.balanceUsd || 0);
        if (!Number.isFinite(currentBalance) || currentBalance < 0) {
          throw new StoreRequestError(409, 'Your wallet balance could not be verified.');
        }
        if (currentBalance < amountUsd) {
          throw new StoreRequestError(402, `Insufficient wallet balance (${formatKsh(currentBalance)}). Redeem a EXALT voucher to add funds.`);
        }

        const sellerWalletData = sellerWalletSnapshot.data();
        const gameTitle = String(game.title || 'Game').slice(0, 100);
        const createdAt = Timestamp.now();
        const coinsAwarded = writeWalletSale(transaction, firestore, {
          orderId,
          transactionId,
          buyerUid: user.uid,
          sellerUid,
          gameId,
          gameTitle,
          amountUsd,
          receiptCode,
          description: `Purchased ${gameTitle.slice(0, 90)}${validPromoCode ? ` (${validPromoCode})` : ''}`,
          discountCode: validPromoCode || undefined,
          wallet,
          developerWallet: sellerWalletData,
          createdAt,
        });

        const libraryItem = {
          userId: user.uid,
          gameId,
          gameTitle,
          coverImage: String(game.coverImage || '').slice(0, 500),
          ...(typeof game.logoUrl === 'string' && game.logoUrl ? { logoUrl: game.logoUrl.slice(0, 500) } : {}),
          ownershipStatus: 'owned',
          installed: false,
          favorite: false,
          playtimeMinutes: 0,
          updatedAt: createdAt,
        };
        if (librarySnapshot.exists) {
          transaction.set(libraryRef, { ownershipStatus: 'owned', updatedAt: createdAt }, { merge: true });
        } else {
          transaction.set(libraryRef, { ...libraryItem, createdAt });
        }

        return { orderId, amountUsd, coinsAwarded };
      });

      res.json(result);
    } catch (error) {
      respondToStoreError(res, error, 'Purchase');
    }
  });

  app.post('/api/store/gifts', rateLimit(12, 60_000), async (req, res) => {
    const parsedBody = gameGiftSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid game gift request.' });
      return;
    }

    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in again before sending a gift.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before sending gifts.' });
      return;
    }
    const { gameId, requestId, recipientUid } = parsedBody.data;
    if (recipientUid === user.uid) {
      res.status(400).json({ error: 'Pick another player to send this gift to.' });
      return;
    }

    const cleanMessage = String(parsedBody.data.message || '').trim().slice(0, 240);
    const userKey = crypto.createHash('sha256').update(user.uid).digest('hex');
    const giftId = `gft_${userKey}_${requestId.toLowerCase()}`;
    const orderId = `ord_${userKey}_${requestId.toLowerCase()}`;
    const transactionId = `tx_${orderId}`;
    const firestore = getServerFirestore();
    const gameRef = firestore.collection('games').doc(gameId);
    const recipientRef = firestore.collection('users').doc(recipientUid);
    const giftRef = firestore.collection('gameGifts').doc(giftId);
    const libraryItemId = `${recipientUid}_${gameId}`.slice(0, 128);
    const libraryRef = firestore.collection('libraryItems').doc(libraryItemId);
    const buyerWalletRef = firestore.collection('wallets').doc(user.uid);
    const receiptCode = `EXLT-GFT-${requestId.slice(0, 16).toUpperCase()}`;

    try {
      const result = await firestore.runTransaction(async (transaction) => {
        const existingGift = await transaction.get(giftRef);
        if (existingGift.exists) {
          const existing = existingGift.data() || {};
          if (existing.fromUid !== user.uid || existing.toUid !== recipientUid || existing.gameId !== gameId) {
            throw new StoreRequestError(409, 'This gift request could not be verified.');
          }
          return {
            giftId,
            amountUsd: Number(existing.amountUsd || 0),
            paymentMethod: existing.paymentMethod === 'wallet_balance' ? 'wallet_balance' as const : 'free' as const,
          };
        }

        const gameSnapshot = await transaction.get(gameRef);
        const recipientSnapshot = await transaction.get(recipientRef);
        const librarySnapshot = await transaction.get(libraryRef);
        if (!gameSnapshot.exists || !recipientSnapshot.exists) {
          throw new StoreRequestError(404, 'This game or recipient is no longer available.');
        }
        const game = gameSnapshot.data() || {};
        if (game.approvalStatus !== 'approved') {
          throw new StoreRequestError(409, 'This game is not available for gifting.');
        }
        if (librarySnapshot.exists && librarySnapshot.data()?.ownershipStatus === 'owned') {
          throw new StoreRequestError(409, 'That player already owns this game.');
        }

        const amountUsd = effectiveStorePrice(game);
        const paymentMethod = amountUsd > 0 ? 'wallet_balance' as const : 'free' as const;
        const gameTitle = String(game.title || 'Game').slice(0, 100);
        const fromName = user.displayName || 'Player';
        const toName = String(recipientSnapshot.data()?.displayName || 'Player').slice(0, 60);
        const createdAt = Timestamp.now();
        const gift: DocumentData = {
          fromUid: user.uid,
          fromName: fromName.slice(0, 60),
          toUid: recipientUid,
          toName,
          gameId,
          gameTitle,
          amountUsd,
          paymentMethod,
          status: 'pending',
          createdAt,
          updatedAt: createdAt,
        };
        if (game.coverImage) gift.coverImage = String(game.coverImage).slice(0, 500);
        if (game.logoUrl) gift.logoUrl = String(game.logoUrl).slice(0, 500);
        if (cleanMessage) gift.message = cleanMessage;

        if (paymentMethod === 'wallet_balance') {
          const sellerUid = String(game.developerUid || '');
          if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sellerUid)) {
            throw new StoreRequestError(409, 'This game has invalid seller information.');
          }
          const walletSnapshot = await transaction.get(buyerWalletRef);
          const sellerWalletSnapshot = await transaction.get(firestore.collection('developerWallets').doc(sellerUid));
          const wallet = walletSnapshot.data() || {};
          const currentBalance = Number(wallet.balanceUsd || 0);
          if (!Number.isFinite(currentBalance) || currentBalance < 0) {
            throw new StoreRequestError(409, 'Your wallet balance could not be verified.');
          }
          if (currentBalance < amountUsd) {
            throw new StoreRequestError(402, `Insufficient wallet balance (${formatKsh(currentBalance)}). Redeem a voucher to top up.`);
          }

          gift.orderId = orderId;
          writeWalletSale(transaction, firestore, {
            orderId,
            transactionId,
            buyerUid: user.uid,
            sellerUid,
            gameId,
            gameTitle,
            amountUsd,
            receiptCode,
            description: `Gift: ${gameTitle.slice(0, 60)} for ${toName.slice(0, 30)}`,
            wallet,
            developerWallet: sellerWalletSnapshot.data(),
            createdAt,
          });
        }

        transaction.create(giftRef, gift);
        return { giftId, amountUsd, paymentMethod };
      });

      res.json(result);
    } catch (error) {
      respondToStoreError(res, error, 'Game gift');
    }
  });

  app.get('/api/profiles/:uid', rateLimit(60, 60_000), async (req, res) => {
    const uid = String(req.params.uid || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      res.status(400).json({ error: 'Invalid player profile URL.' });
      return;
    }

    let viewer: VerifiedAuthUser | null = null;
    if (req.headers.authorization) {
      viewer = await verifyFirebaseIdToken(req);
      if (!viewer) {
        res.status(401).json({ error: 'Your sign-in has expired. Please sign in again.' });
        return;
      }
    }

    try {
      const firestore = getServerFirestore();
      const profileSnapshot = await firestore.collection('users').doc(uid).get();
      if (!profileSnapshot.exists) {
        res.status(404).json({ error: 'Player profile not found.' });
        return;
      }
      const profile = profileSnapshot.data() || {};
      const isOwner = viewer?.uid === uid;
      let friendStatus: 'none' | 'pending_sent' | 'pending_received' | 'accepted' = 'none';

      if (viewer && !isOwner) {
        const outgoingId = `fr_${viewer.uid.slice(0, 8)}_${uid.slice(0, 8)}`;
        const incomingId = `fr_${uid.slice(0, 8)}_${viewer.uid.slice(0, 8)}`;
        const [outgoing, incoming] = await Promise.all([
          firestore.collection('friendRequests').doc(outgoingId).get(),
          firestore.collection('friendRequests').doc(incomingId).get(),
        ]);
        if (outgoing.data()?.status === 'accepted' || incoming.data()?.status === 'accepted') {
          friendStatus = 'accepted';
        } else if (outgoing.data()?.status === 'pending') {
          friendStatus = 'pending_sent';
        } else if (incoming.data()?.status === 'pending') {
          friendStatus = 'pending_received';
        }
      }

      const visibility = profile.visibility === 'friends' || profile.visibility === 'private'
        ? profile.visibility
        : 'public';
      if (!isOwner && (visibility === 'private' || (visibility === 'friends' && friendStatus !== 'accepted'))) {
        res.status(404).json({ error: 'This player profile is not available.' });
        return;
      }

      const showOwnedGames = profile.showOwnedGames !== false;
      const showWishlist = profile.showWishlist !== false;
      const showAchievements = profile.showAchievements !== false;
      const showCurrentlyPlaying = profile.showCurrentlyPlaying !== false;
      const showSocialLinks = profile.showSocialLinks !== false;
      const librarySnapshot = showOwnedGames || showWishlist || showCurrentlyPlaying
        ? await firestore.collection('libraryItems').where('userId', '==', uid).limit(120).get()
        : null;
      const libraryItems = librarySnapshot?.docs
        .map((item) => {
          const data = item.data();
          return {
            id: String(data.gameId || ''),
            title: String(data.gameTitle || 'Game').slice(0, 100),
            coverImage: typeof data.coverImage === 'string' ? data.coverImage.slice(0, 500) : undefined,
            logoUrl: typeof data.logoUrl === 'string' ? data.logoUrl.slice(0, 500) : undefined,
            ownershipStatus: data.ownershipStatus === 'owned' ? 'owned' : 'wishlist',
          };
        })
        .filter((item) => item.id) || [];
      const profileGames = (status: 'owned' | 'wishlist') => libraryItems
        .filter((item) => item.ownershipStatus === status)
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, 12)
        .map(({ id, title, coverImage, logoUrl }) => ({ id, title, coverImage, logoUrl }));
      const ownedGames = showOwnedGames ? profileGames('owned') : [];
      const wishlist = showWishlist ? profileGames('wishlist') : [];

      const achievementSnapshot = showAchievements
        ? await firestore.collection('userAchievements').where('userId', '==', uid).limit(100).get()
        : null;
      const achievements = achievementSnapshot?.docs
        .map((achievement) => {
          const data = achievement.data();
          return {
            id: String(data.achievementId || achievement.id),
            title: String(data.title || 'Achievement').slice(0, 80),
            pointsReward: Number(data.pointsReward || 0),
          };
        })
        .sort((a, b) => b.pointsReward - a.pointsReward)
        .slice(0, 24) || [];

      const currentlyPlayingGameId = showCurrentlyPlaying && typeof profile.currentlyPlayingGameId === 'string'
        ? profile.currentlyPlayingGameId
        : '';
      const currentlyPlaying = currentlyPlayingGameId
        ? libraryItems.find((item) => item.id === currentlyPlayingGameId && item.ownershipStatus === 'owned')
        : undefined;

      const allowedSocialLinkKeys = ['website', 'discord', 'twitch', 'youtube'] as const;
      const socialLinks: Record<string, string> = {};
      const rawSocialLinks = profile.socialLinks;
      if (showSocialLinks && rawSocialLinks && typeof rawSocialLinks === 'object' && !Array.isArray(rawSocialLinks)) {
        for (const key of allowedSocialLinkKeys) {
          const value = (rawSocialLinks as Record<string, unknown>)[key];
          if (typeof value !== 'string' || value.length > 300) continue;
          try {
            if (new URL(value).protocol === 'https:') socialLinks[key] = value;
          } catch {
            // Ignore malformed legacy profile links.
          }
        }
      }

      res.json({
        uid,
        displayName: String(profile.displayName || 'EXALT Player').slice(0, 60),
        handle: String(profile.handle || uid.slice(0, 8)).slice(0, 32),
        avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl.slice(0, 500) : undefined,
        bio: typeof profile.bio === 'string' ? profile.bio.slice(0, 400) : undefined,
        region: String(profile.region || 'GLOBAL'),
        visibility,
        socialLinks,
        currentlyPlayingGameId: currentlyPlaying?.id,
        currentlyPlaying: currentlyPlaying
          ? { id: currentlyPlaying.id, title: currentlyPlaying.title, coverImage: currentlyPlaying.coverImage, logoUrl: currentlyPlaying.logoUrl }
          : undefined,
        showOwnedGames,
        showWishlist,
        showAchievements,
        showCurrentlyPlaying,
        showSocialLinks,
        ownedGames,
        wishlist,
        achievements,
        friendStatus,
      });
    } catch (error) {
      console.error('Could not load player profile:', error);
      res.status(503).json({ error: 'Player profiles are temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/direct', rateLimit(20, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    try {
      const user = await verifyFirebaseIdToken(req);
      if (!user) {
        res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
        return;
      }
      const profile = await upsertExaltPlayerProfile(user, true);
      const sessionToken = `gl_${crypto.randomBytes(24).toString('base64url')}`;
      const now = Date.now();
      const session: LauncherSession = {
        token: sessionToken,
        uid: user.uid,
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL,
        emailVerified: user.emailVerified,
        idToken: user.idToken,
        createdAt: now,
        expiresAt: now + 7 * 24 * 60 * 60_000,
        profile,
      };
      await getServerFirestore().collection('launcherSessions').doc(sessionToken).create({
        encryptedSession: encryptLauncherPayload(session),
        expiresAt: Timestamp.fromMillis(session.expiresAt),
        createdAt: session.createdAt,
      });
      res.json({ session: { ...session, idToken: undefined } });
    } catch (error) {
      console.error('Could not create launcher session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
    }
  });

  app.get('/api/launcher/auth/me', rateLimit(60, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    try {
      const session = await getLauncherSession(req);
      if (!session) {
        res.status(401).json({ error: 'Session expired. Please sign in with Google again.' });
        return;
      }
      res.json({
        user: {
          uid: session.uid,
          displayName: session.displayName,
          email: session.email,
          photoURL: session.photoURL,
          emailVerified: session.emailVerified,
          profile: session.profile,
        },
      });
    } catch (error) {
      console.error('Could not load launcher session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/refresh', rateLimit(30, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    try {
      const session = await getLauncherSession(req);
      if (!session) {
        res.status(401).json({ error: 'Session expired. Please sign in again.' });
        return;
      }
      const user = await verifyFirebaseIdToken(`Bearer ${String(req.body?.idToken || '')}`);
      if (!user) {
        res.status(401).json({ error: 'Firebase session expired. Please sign in again.' });
        return;
      }
      if (user.uid !== session.uid) {
        res.status(409).json({ error: 'The saved Google account changed. Refreshing your launcher account.' });
        return;
      }
      const profile = await upsertExaltPlayerProfile(user, false);
      session.email = user.email;
      session.displayName = user.displayName;
      session.photoURL = user.photoURL;
      session.emailVerified = user.emailVerified;
      session.idToken = user.idToken;
      session.expiresAt = Date.now() + 7 * 24 * 60 * 60_000;
      session.profile = profile;
      await getServerFirestore().collection('launcherSessions').doc(session.token).set({
        encryptedSession: encryptLauncherPayload(session),
        expiresAt: Timestamp.fromMillis(session.expiresAt),
        updatedAt: Date.now(),
      });
      res.json({ session: { ...session, idToken: undefined } });
    } catch (error) {
      console.error('Could not refresh launcher session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/poll', rateLimit(90, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    const parsedBody = launcherPairPollSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid device polling request.' });
      return;
    }
    try {
      const firestore = getServerFirestore();
      const deviceCodeHash = crypto.createHash('sha256').update(parsedBody.data.deviceCode).digest('hex');
      const query = await firestore.collection('launcherPairings')
        .where('deviceCodeHash', '==', deviceCodeHash)
        .limit(1)
        .get();
      if (query.empty) {
        res.json({ status: 'expired' });
        return;
      }
      const pairingRef = query.docs[0].ref;
      const result = await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(pairingRef);
        const pairing = snapshot.data();
        if (!snapshot.exists || !pairing || Date.now() > storedTimestampMillis(pairing.expiresAt)) {
          if (snapshot.exists) transaction.delete(pairingRef);
          return { status: 'expired' as const };
        }
        if (pairing.status === 'pending') return { status: 'pending' as const };
        if (pairing.status !== 'approved' || typeof pairing.encryptedSession !== 'string') {
          transaction.delete(pairingRef);
          return { status: 'expired' as const };
        }
        const session = decryptLauncherPayload<LauncherSession>(pairing.encryptedSession);
        const firebaseRefreshToken = parsedBody.data.includeRefreshToken
          ? decryptLauncherPayload<string>(String(pairing.encryptedRefreshToken || ''))
          : undefined;
        transaction.delete(pairingRef);
        return { status: 'approved' as const, session, firebaseRefreshToken };
      });
      if (result.status !== 'approved') {
        res.json({ status: result.status });
        return;
      }
      res.json({
        status: 'approved',
        session: {
          token: result.session.token,
          uid: result.session.uid,
          displayName: result.session.displayName,
          email: result.session.email,
          photoURL: result.session.photoURL,
          emailVerified: result.session.emailVerified,
          profile: result.session.profile,
        },
        ...(result.firebaseRefreshToken ? { firebaseRefreshToken: result.firebaseRefreshToken } : {}),
      });
    } catch (error) {
      console.error('Could not poll launcher pairing:', error);
      res.status(503).json({ error: 'Device sign-in is temporarily unavailable.' });
    }
  });

  app.post('/api/launcher/auth/logout', rateLimit(30, 60_000), async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(gl_[a-zA-Z0-9_-]+)$/i);
    try {
      if (match) {
        await getServerFirestore().collection('launcherSessions').doc(match[1]).delete();
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Could not revoke launcher session:', error);
      res.status(503).json({ error: 'Could not revoke the launcher session.' });
    }
  });

  app.get('/api/launcher/friends', rateLimit(40, 60_000), async (req, res) => {
    let session: LauncherSession | null;
    try {
      session = await getLauncherSession(req);
    } catch (error) {
      console.error('Could not load launcher friends session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!session) {
      res.status(401).json({ error: 'Sign in with Google to view your friends.' });
      return;
    }
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.json({ friends: [], pendingRequests: [] });
      return;
    }
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:runQuery`;
      const querySide = async (field: 'fromUid' | 'toUid') => {
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'friendRequests' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: field },
                  op: 'EQUAL',
                  value: { stringValue: session.uid },
                },
              },
              limit: 40,
            },
          }),
        });
        if (!resp.ok) return [];
        return (await resp.json()) as Array<{ document?: { name: string; fields?: Record<string, unknown> } }>;
      };
      const [outRows, inRows] = await Promise.all([querySide('fromUid'), querySide('toUid')]);
      const friendsMap = new Map<string, { uid: string; displayName: string }>();
      const pendingRequests: Array<{ id: string; fromName: string }> = [];
      for (const row of [...outRows, ...inRows]) {
        const doc = row.document;
        if (!doc?.fields) continue;
        const f = doc.fields;
        const status = fsFieldString(f, 'status');
        const fromUid = fsFieldString(f, 'fromUid');
        const toUid = fsFieldString(f, 'toUid');
        const fromName = fsFieldString(f, 'fromName') || 'Player';
        const toName = fsFieldString(f, 'toName') || 'Player';
        if (status === 'accepted') {
          if (fromUid === session.uid && toUid) friendsMap.set(toUid, { uid: toUid, displayName: toName });
          else if (toUid === session.uid && fromUid) friendsMap.set(fromUid, { uid: fromUid, displayName: fromName });
        } else if (status === 'pending' && toUid === session.uid) {
          pendingRequests.push({ id: doc.name.split('/').pop() || '', fromName });
        }
      }
      res.json({ friends: Array.from(friendsMap.values()), pendingRequests });
    } catch {
      res.json({ friends: [], pendingRequests: [] });
    }
  });

  // ---- Server-proxied Launcher Catalog, Library & Notifications (zero Firebase keys in launcher) ----
  app.get('/api/launcher/catalog', rateLimit(40, 60_000), async (_req, res) => {
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.json({ games: [] });
      return;
    }
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:runQuery`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'games' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'approvalStatus' },
                op: 'EQUAL',
                value: { stringValue: 'approved' },
              },
            },
            limit: 60,
          },
        }),
      });
      if (!resp.ok) {
        res.json({ games: [] });
        return;
      }
      const rows = (await resp.json()) as Array<{ document?: { name: string; fields?: Record<string, unknown> } }>;
      const games = [];
      for (const row of rows || []) {
        const doc = row.document;
        if (!doc?.fields) continue;
        const f = doc.fields;
        const id = doc.name.split('/').pop() || '';
        const priceUsd = fsFieldNumber(f, 'priceUsd');
        const discountPercent = fsFieldNumber(f, 'discountPercent');
        games.push({
          id,
          title: fsFieldString(f, 'title') || 'Untitled',
          developer: fsFieldString(f, 'developerName') || 'Independent Studio',
          origin: fsFieldString(f, 'regionOrigin') || 'Global',
          isAfrican: fsFieldBool(f, 'isAfrican'),
          genre: fsFieldString(f, 'genre') || 'Indie',
          releaseKind: fsFieldString(f, 'releaseKind') === 'app' ? 'app' : 'game',
          priceUsd,
          discountPercent,
          isFree: priceUsd <= 0,
          priceLabel: priceUsd <= 0 ? 'Free' : `KSh ${Math.round(priceUsd * (1 - discountPercent / 100) * 129).toLocaleString('en-KE')}`,
          version: fsFieldString(f, 'version') || '1.0.0',
          sizeBytes: Math.round(fsFieldNumber(f, 'fileSizeMb') * 1048576),
          cover: fsFieldString(f, 'coverImage'),
          logoUrl: fsFieldString(f, 'logoUrl'),
          trailerUrl: fsFieldString(f, 'trailerUrl'),
          summary: fsFieldString(f, 'summary'),
          downloadUrl: fsFieldString(f, 'downloadUrl'),
          sha256: fsFieldString(f, 'checksumSha256'),
          launcherOnly: fsFieldBool(f, 'launcherOnly'),
          minSpecs: fsFieldSpecs(f, 'minSpecs'),
          recSpecs: fsFieldSpecs(f, 'recSpecs'),
        });
      }
      res.json({ games });
    } catch {
      res.json({ games: [] });
    }
  });

  app.get('/api/launcher/library', rateLimit(40, 60_000), async (req, res) => {
    let session: LauncherSession | null;
    try {
      session = await getLauncherSession(req);
    } catch (error) {
      console.error('Could not load launcher library session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!session) {
      res.status(401).json({ error: 'Sign in with Google to load your personal library.' });
      return;
    }
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.json({ items: [] });
      return;
    }
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:runQuery`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'libraryItems' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'userId' },
                op: 'EQUAL',
                value: { stringValue: session.uid },
              },
            },
            limit: 100,
          },
        }),
      });
      if (!resp.ok) {
        res.status(resp.status === 401 ? 401 : 502).json({ error: 'Could not load account library. Try signing in again.' });
        return;
      }
      const rows = (await resp.json()) as Array<{ document?: { name: string; fields?: Record<string, unknown> } }>;
      const items = [];
      for (const row of rows || []) {
        const doc = row.document;
        if (!doc?.fields) continue;
        const f = doc.fields;
        const gameId = fsFieldString(f, 'gameId');
        if (!gameId) continue;
        items.push({
          id: gameId,
          title: fsFieldString(f, 'gameTitle') || 'Untitled',
          cover: fsFieldString(f, 'coverImage'),
          logoUrl: fsFieldString(f, 'logoUrl'),
          sha256: fsFieldString(f, 'checksumSha256'),
          version: fsFieldString(f, 'version') || '1.0.0',
          lastVerifiedAt: fsFieldString(f, 'lastVerifiedAt') || null,
          ownershipStatus: fsFieldString(f, 'ownershipStatus') || 'owned',
          installed: fsFieldBool(f, 'installed'),
          favorite: fsFieldBool(f, 'favorite'),
          playtimeSeconds: Math.max(0, Math.round(fsFieldNumber(f, 'playtimeMinutes') * 60)),
        });
      }
      res.json({ items });
    } catch {
      res.status(502).json({ error: 'Unable to reach library service.' });
    }
  });

  app.post('/api/launcher/library/sync', rateLimit(20, 60_000), async (req, res) => {
    let session: LauncherSession | null;
    try {
      session = await getLauncherSession(req);
    } catch (error) {
      console.error('Could not load launcher sync session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!session) {
      res.status(401).json({ error: 'Sign in with Google before syncing.' });
      return;
    }
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.status(500).json({ error: 'Server cloud sync unavailable.' });
      return;
    }
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
    const writes = rawItems
      .map((item: Record<string, unknown>) => {
        const safeGameId = String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        if (!safeGameId) return null;
        const docId = `${session.uid}_${safeGameId}`.slice(0, 120);
        const name = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/libraryItems/${docId}`;
        const fields: Record<string, unknown> = {
          userId: { stringValue: session.uid },
          gameId: { stringValue: safeGameId },
          gameTitle: { stringValue: String(item.title || 'Game').slice(0, 100) },
          ownershipStatus: { stringValue: 'owned' },
          installed: { booleanValue: Boolean(item.installed) },
          favorite: { booleanValue: Boolean(item.favorite) },
          playtimeMinutes: { integerValue: String(Math.max(0, Math.min(1000000, Math.round(Number(item.playtimeSeconds || 0) / 60)))) },
        };
        if (typeof item.cover === 'string' && isSafeHttpUrl(item.cover)) fields.coverImage = { stringValue: item.cover.slice(0, 500) };
        if (typeof item.logoUrl === 'string' && isSafeHttpUrl(item.logoUrl)) fields.logoUrl = { stringValue: item.logoUrl.slice(0, 500) };
        if (typeof item.sha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(item.sha256)) fields.checksumSha256 = { stringValue: item.sha256.toLowerCase() };
        if (typeof item.version === 'string' && item.version.trim()) fields.version = { stringValue: item.version.trim().slice(0, 32) };
        if (typeof item.lastVerifiedAt === 'string' && item.lastVerifiedAt.trim()) fields.lastVerifiedAt = { stringValue: item.lastVerifiedAt.trim().slice(0, 64) };
        return {
          update: { name, fields },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        };
      })
      .filter(Boolean);

    if (writes.length === 0) {
      res.json({ synced: 0 });
      return;
    }

    try {
      const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:commit`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes }),
      });
      if (!resp.ok) {
        res.status(resp.status === 401 ? 401 : 502).json({ error: 'Library sync failed. Please sign in again.' });
        return;
      }
      res.json({ synced: writes.length });
    } catch {
      res.status(502).json({ error: 'Unable to sync library right now.' });
    }
  });

  app.get('/api/launcher/notifications', rateLimit(40, 60_000), async (req, res) => {
    let session: LauncherSession | null;
    try {
      session = await getLauncherSession(req);
    } catch (error) {
      console.error('Could not load launcher notifications session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!session) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.json({ notifications: [] });
      return;
    }
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:runQuery`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'notifications' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'userId' },
                op: 'EQUAL',
                value: { stringValue: session.uid },
              },
            },
            limit: 40,
          },
        }),
      });
      if (!resp.ok) {
        res.json({ notifications: [] });
        return;
      }
      const rows = (await resp.json()) as Array<{ document?: { name: string; fields?: Record<string, unknown> } }>;
      const notifications = (rows || [])
        .map((row) => {
          const doc = row.document;
          if (!doc?.fields) return null;
          const f = doc.fields;
          const id = doc.name.split('/').pop() || '';
          const created = (f.createdAt as { timestampValue?: string } | undefined)?.timestampValue || '';
          return {
            id,
            type: fsFieldString(f, 'type') || 'system',
            title: fsFieldString(f, 'title'),
            body: fsFieldString(f, 'body'),
            fromName: fsFieldString(f, 'fromName'),
            gameId: fsFieldString(f, 'gameId'),
            read: fsFieldBool(f, 'read'),
            createdAt: created,
          };
        })
        .filter((n): n is NonNullable<typeof n> => Boolean(n && n.title))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      res.json({ notifications });
    } catch {
      res.json({ notifications: [] });
    }
  });

  app.post('/api/launcher/notifications/:id/read', rateLimit(40, 60_000), async (req, res) => {
    let session: LauncherSession | null;
    try {
      session = await getLauncherSession(req);
    } catch (error) {
      console.error('Could not load launcher notification session:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!session) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    const cfg = getServerFirebaseConfig();
    if (!cfg) {
      res.status(500).json({ error: 'Unavailable.' });
      return;
    }
    try {
      const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents/notifications/${encodeURIComponent(id)}?updateMask.fieldPaths=read`;
      const resp = await fetch(endpoint, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: { read: { booleanValue: true } } }),
      });
      res.json({ ok: resp.ok });
    } catch {
      res.status(502).json({ ok: false });
    }
  });

  app.post('/api/r2/upload-policy', rateLimit(20, 60_000), async (req, res) => {
    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in with a verified account to upload builds.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before uploading builds.' });
      return;
    }

    const slug = String(req.body?.gameSlug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
    const fileName = String(req.body?.fileName || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 96);
    const fileSizeBytes = Number(req.body?.fileSizeBytes);
    const extension = ALLOWED_UPLOAD_EXTENSIONS.find((ext) => fileName.toLowerCase().endsWith(ext));
    if (!slug || !fileName || fileName.includes('..') || !extension) {
      res.status(400).json({ error: 'Invalid game slug or unsupported build file extension.' });
      return;
    }
    if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_UPLOAD_SIZE_BYTES) {
      res.status(413).json({ error: 'Build files must be between 1 byte and 4 GB.' });
      return;
    }

    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const bucket = (process.env.R2_BUCKET_NAME || 'exalt-builds').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
      res.status(503).json({ error: 'Cloudflare R2 upload credentials are not configured.' });
      return;
    }

    try {
      const uploadId = `pkg_${crypto.randomBytes(16).toString('hex')}`;
      const objectKey = `builds/${user.uid}/${slug}/${uploadId}-${fileName}`;
      const uploadUrl = await presignR2Request({
        credentials: { accountId, accessKeyId, secretAccessKey },
        bucket,
        key: objectKey,
        method: 'PUT',
        expiresSeconds: 900,
        contentType: 'application/octet-stream',
      });
      res.json({ uploadId, objectKey, uploadUrl, fileName });
    } catch (error) {
      console.error('Could not sign a Cloudflare R2 package upload:', error);
      res.status(503).json({ error: 'Cloudflare R2 uploads are temporarily unavailable.' });
    }
  });

  // ---- Legacy local package uploads (max 4 GB, SHA-256 hashed on stream) ----
  app.post('/api/uploads/package', rateLimit(15, 60_000), async (req, res) => {
    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in with a verified account to upload builds.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before uploading builds.' });
      return;
    }
    const rawFileName = String(req.headers['x-file-name'] || 'build.exe');
    const cleanFileName = path.basename(rawFileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'build.exe';
    const lowerName = cleanFileName.toLowerCase();
    const matchedExt = ALLOWED_UPLOAD_EXTENSIONS.find((ext) => lowerName.endsWith(ext));
    if (!matchedExt) {
      res.status(400).json({ error: 'Only .exe, .zip, .msi, .7z, .tgz, or .gz build files are accepted.' });
      return;
    }
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > MAX_UPLOAD_SIZE_BYTES) {
      res.status(413).json({ error: 'Maximum upload size is 4 GB (4096 MB).' });
      return;
    }

    ensureUploadsDir();
    const uploadId = `pkg_${crypto.randomBytes(10).toString('hex')}`;
    const storedName = `${uploadId}${matchedExt}`;
    const targetPath = resolveInsideUploads(storedName);
    const metaPath = resolveInsideUploads(`${uploadId}.meta.json`);
    const hash = crypto.createHash('sha256');
    let totalBytes = 0;
    let aborted = false;

    const writeStream = fs.createWriteStream(targetPath);

    await new Promise<void>((resolve) => {
      const fail = (status: number, message: string) => {
        if (aborted) return;
        aborted = true;
        writeStream.destroy();
        fs.rm(targetPath, { force: true }, () => undefined);
        if (!res.headersSent) res.status(status).json({ error: message });
        resolve();
      };

      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_UPLOAD_SIZE_BYTES) {
          fail(413, 'Upload exceeded the 4 GB maximum limit.');
          req.destroy();
          return;
        }
        hash.update(chunk);
        if (!writeStream.write(chunk)) {
          req.pause();
          writeStream.once('drain', () => req.resume());
        }
      });

      req.on('end', () => {
        if (aborted) return;
        writeStream.end(() => {
          if (totalBytes <= 0) {
            fail(400, 'Uploaded file was empty.');
            return;
          }
          const sha256 = hash.digest('hex');
          const fileSizeMb = Math.max(0.1, Number((totalBytes / (1024 * 1024)).toFixed(2)));
          const meta = {
            uploadId,
            storedName,
            originalName: cleanFileName,
            ext: matchedExt,
            totalBytes,
            fileSizeMb,
            sha256,
            uploadedBy: user.uid,
            uploadedAt: new Date().toISOString(),
          };
          try {
            fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
          } catch {
            fail(500, 'Failed to save upload metadata.');
            return;
          }
          res.json({
            uploadId,
            fileName: cleanFileName,
            fileFormat: matchedExt,
            fileSizeBytes: totalBytes,
            fileSizeMb,
            sha256,
            downloadPath: `/api/games/${uploadId}/download`,
          });
          resolve();
        });
      });

      req.on('error', () => fail(500, 'Upload interrupted.'));
      writeStream.on('error', () => fail(507, 'Server storage write failed or disk is full.'));
    });
  });

  // ---- Real Image Uploads (cover art, logos, announcement banners — max 10 MB) ----
  app.post('/api/uploads/image', rateLimit(40, 60_000), async (req, res) => {
    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in with a verified account to upload images.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before uploading images.' });
      return;
    }
    const rawName = String(req.headers['x-file-name'] || 'image.png');
    const cleanName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'image.png';
    const rawContentType = String(req.headers['content-type'] || '').toLowerCase();
    let ext = path.extname(cleanName).toLowerCase();
    if (!ALLOWED_IMAGE_EXT_MIME[ext]) {
      if (rawContentType.includes('png')) ext = '.png';
      else if (rawContentType.includes('jpeg') || rawContentType.includes('jpg')) ext = '.jpg';
      else if (rawContentType.includes('webp')) ext = '.webp';
      else if (rawContentType.includes('gif')) ext = '.gif';
      else {
        res.status(400).json({ error: 'Only PNG, JPG, WEBP, or GIF images are supported.' });
        return;
      }
    }
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > MAX_IMAGE_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Image must be 10 MB or smaller.' });
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;

    await new Promise<void>((resolve) => {
      const fail = (status: number, error: string) => {
        if (aborted) return;
        aborted = true;
        if (!res.headersSent) res.status(status).json({ error });
        resolve();
      };
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_IMAGE_UPLOAD_BYTES) {
          fail(413, 'Image exceeded the 10 MB limit.');
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (aborted) return;
        if (totalBytes < 16) {
          fail(400, 'Uploaded image was empty.');
          return;
        }
        const buf = Buffer.concat(chunks);
        if (!isValidImageMagic(buf, ext)) {
          fail(400, 'The selected file is not a valid PNG, JPG, WEBP, or GIF image.');
          return;
        }
        try {
          ensureMediaDir();
          const mediaId = `img_${crypto.randomBytes(10).toString('hex')}${ext}`;
          const targetPath = resolveInsideMedia(mediaId);
          fs.writeFileSync(targetPath, buf);
          const mediaPath = `/api/uploads/media/${mediaId}`;
          const url = `${getRequestPublicOrigin(req)}${mediaPath}`;
          res.json({
            mediaId,
            path: mediaPath,
            url,
            mimeType: ALLOWED_IMAGE_EXT_MIME[ext],
            sizeBytes: totalBytes,
          });
          resolve();
        } catch {
          fail(500, 'Failed to store uploaded image.');
        }
      });
      req.on('error', () => fail(500, 'Image upload interrupted.'));
    });
  });

  // ---- Real Short Trailer Video Uploads (MP4, WebM, OGG — max 45 MB) ----
  app.post('/api/uploads/trailer', rateLimit(15, 60_000), async (req, res) => {
    const user = await verifyFirebaseIdToken(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in with a verified account to upload trailers.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Please verify your email address before uploading trailers.' });
      return;
    }
    const rawName = String(req.headers['x-file-name'] || 'trailer.mp4');
    const cleanName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'trailer.mp4';
    const rawContentType = String(req.headers['content-type'] || '').toLowerCase();
    let ext = path.extname(cleanName).toLowerCase();
    if (!ALLOWED_VIDEO_EXT_MIME[ext]) {
      if (rawContentType.includes('webm')) ext = '.webm';
      else if (rawContentType.includes('ogg')) ext = '.ogg';
      else if (rawContentType.includes('mp4')) ext = '.mp4';
      else {
        res.status(400).json({ error: 'Only MP4, WebM, M4V, or OGG video trailers are accepted.' });
        return;
      }
    }
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > MAX_TRAILER_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Short trailer must be 45 MB or smaller. Paste a YouTube link for longer trailers.' });
      return;
    }

    ensureMediaDir();
    const mediaId = `vid_${crypto.randomBytes(10).toString('hex')}${ext}`;
    const targetPath = resolveInsideMedia(mediaId);
    const writeStream = fs.createWriteStream(targetPath);
    let totalBytes = 0;
    let aborted = false;

    await new Promise<void>((resolve) => {
      const fail = (status: number, error: string) => {
        if (aborted) return;
        aborted = true;
        writeStream.destroy();
        fs.rm(targetPath, { force: true }, () => undefined);
        if (!res.headersSent) res.status(status).json({ error });
        resolve();
      };
      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_TRAILER_UPLOAD_BYTES) {
          fail(413, 'Short trailer exceeded the 45 MB limit. Paste a YouTube link for longer trailers.');
          req.destroy();
          return;
        }
        if (!writeStream.write(chunk)) {
          req.pause();
          writeStream.once('drain', () => req.resume());
        }
      });
      req.on('end', () => {
        if (aborted) return;
        writeStream.end(() => {
          if (totalBytes < 64) {
            fail(400, 'Uploaded trailer was empty.');
            return;
          }
          const mediaPath = `/api/uploads/media/${mediaId}`;
          const url = `${getRequestPublicOrigin(req)}${mediaPath}`;
          res.json({
            mediaId,
            path: mediaPath,
            url,
            mimeType: ALLOWED_VIDEO_EXT_MIME[ext],
            sizeBytes: totalBytes,
          });
          resolve();
        });
      });
      req.on('error', () => fail(500, 'Trailer upload interrupted.'));
      writeStream.on('error', () => fail(507, 'Failed to save uploaded trailer.'));
    });
  });

  // ---- Serve Uploaded Images & Trailers (with HTTP Range streaming for video) ----
  app.get('/api/uploads/media/:fileName', (req, res) => {
    const fileName = String(req.params.fileName || '');
    if (!/^(img|vid)_[a-f0-9]{20}\.(png|jpg|jpeg|webp|gif|mp4|webm|ogg|m4v)$/i.test(fileName)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    try {
      ensureMediaDir();
      const filePath = resolveInsideMedia(fileName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Media file not found.' });
        return;
      }
      const ext = path.extname(fileName).toLowerCase();
      const mimeType = ALLOWED_IMAGE_EXT_MIME[ext] || ALLOWED_VIDEO_EXT_MIME[ext] || 'application/octet-stream';
      const stat = fs.statSync(filePath);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      if (ALLOWED_VIDEO_EXT_MIME[ext]) {
        res.setHeader('Accept-Ranges', 'bytes');
        const range = req.headers.range;
        if (range) {
          const match = /bytes=(\d+)-(\d*)/.exec(range);
          if (match) {
            const start = parseInt(match[1], 10);
            const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
            if (start >= stat.size || start > end) {
              res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
              return;
            }
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
            res.setHeader('Content-Length', String(end - start + 1));
            res.setHeader('Content-Type', mimeType);
            fs.createReadStream(filePath, { start, end }).pipe(res);
            return;
          }
        }
      }

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(filePath).pipe(res);
    } catch {
      res.status(400).json({ error: 'Invalid media request.' });
    }
  });

  // ---- Launcher-Only Download Tickets & Gated File Delivery ----
  app.post('/api/games/:gameId/launcher-ticket', rateLimit(30, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    let auth: Awaited<ReturnType<typeof authenticateWebOrLauncher>>;
    try {
      auth = await authenticateWebOrLauncher(req);
    } catch (error) {
      console.error('Could not authenticate launcher download request:', error);
      res.status(503).json({ error: 'EXALT authentication is temporarily unavailable.' });
      return;
    }
    if (!auth) {
      res.status(401).json({ error: 'Sign in with Google to launch or download games.' });
      return;
    }
    const gameId = String(req.params.gameId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(gameId)) {
      res.status(400).json({ error: 'Invalid game identifier.' });
      return;
    }
    const ticket = `tkt_${crypto.randomBytes(18).toString('base64url')}`;
    const expiresAt = Date.now() + 5 * 60_000;
    downloadTickets.set(ticket, { gameId, uid: auth.uid, expiresAt, used: false });
    res.json({
      ticket,
      gameId,
      expiresAt: new Date(expiresAt).toISOString(),
      deepLink: `exalt://install/${encodeURIComponent(gameId)}?ticket=${encodeURIComponent(ticket)}`,
      launcherDownloadUrl: `/api/games/${encodeURIComponent(gameId)}/download?ticket=${encodeURIComponent(ticket)}`,
    });
  });

  app.get('/api/games/:gameId/download', rateLimit(30, 60_000), async (req, res) => {
    cleanupEphemeralMaps();
    const gameId = String(req.params.gameId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(gameId)) {
      res.status(400).json({ error: 'Invalid game identifier.' });
      return;
    }
    const ticketParam = String(req.query.ticket || '').trim();
    const ticketEntry = ticketParam ? downloadTickets.get(ticketParam) : undefined;
    if (!ticketEntry || ticketEntry.used || ticketEntry.gameId !== gameId || Date.now() > ticketEntry.expiresAt) {
      res.status(403).json({
        error: 'Games on EXALT can only be downloaded through the EXALT Desktop Launcher.',
        launcherRequired: true,
        mirrorsUrl: '/api/launcher/mirrors',
      });
      return;
    }
    ticketEntry.used = true;
    downloadTickets.delete(ticketParam);

    try {
      const uploadedPackageSnapshot = await getServerFirestore().collection('uploadedPackages').doc(gameId).get();
      if (uploadedPackageSnapshot.exists) {
        const uploadedPackage = uploadedPackageSnapshot.data() || {};
        const ownerUid = String(uploadedPackage.ownerUid || '');
        const objectKey = String(uploadedPackage.objectKey || '');
        const originalName = path.basename(String(uploadedPackage.originalName || 'build.exe'))
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 96);
        if (
          !/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid) ||
          !objectKey.startsWith(`builds/${ownerUid}/`) ||
          !/^pkg_[a-f0-9]{32}$/.test(gameId)
        ) {
          res.status(400).json({ error: 'Invalid Cloudflare R2 package metadata.' });
          return;
        }

        const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
        const bucket = (process.env.R2_BUCKET_NAME || 'exalt-builds').trim();
        const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
        const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
        if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
          res.status(503).json({ error: 'Cloudflare R2 downloads are not configured.' });
          return;
        }
        const headUrl = await presignR2Request({
          credentials: { accountId, accessKeyId, secretAccessKey },
          bucket,
          key: objectKey,
          method: 'HEAD',
          expiresSeconds: 60,
        });
        const headResponse = await fetch(headUrl, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
        if (!headResponse.ok) {
          res.status(404).json({ error: 'Uploaded package is not available in Cloudflare R2.' });
          return;
        }
        const actualSize = Number(headResponse.headers.get('content-length') || 0);
        const recordedSize = Number(uploadedPackage.fileSizeBytes);
        if (
          !Number.isSafeInteger(actualSize) ||
          actualSize <= 0 ||
          actualSize > MAX_UPLOAD_SIZE_BYTES ||
          actualSize !== recordedSize
        ) {
          res.status(409).json({ error: 'Uploaded package size does not match its verified record.' });
          return;
        }

        const downloadUrl = await presignR2Request({
          credentials: { accountId, accessKeyId, secretAccessKey },
          bucket,
          key: objectKey,
          method: 'GET',
          expiresSeconds: 60,
          query: {
            'response-content-disposition': `attachment; filename="${originalName}"`,
            'response-content-type': 'application/octet-stream',
          },
        });
        res.redirect(302, downloadUrl);
        return;
      }

      ensureUploadsDir();
      const metaPath = resolveInsideUploads(`${gameId}.meta.json`);
      if (!fs.existsSync(metaPath)) {
        res.status(404).json({ error: 'Build file not hosted directly on this server. Open it in EXALT Launcher using its verified mirror.' });
        return;
      }
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { storedName: string; originalName: string; sha256: string };
      const filePath = resolveInsideUploads(meta.storedName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Uploaded package file is no longer available.' });
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(meta.originalName).replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
      res.setHeader('X-EXALT-SHA256', meta.sha256);
      res.sendFile(filePath);
    } catch (error) {
      console.error('Could not prepare a launcher package download:', error);
      if (!res.headersSent) res.status(503).json({ error: 'Package download is temporarily unavailable.' });
    }
  });

  // Minimal zero-dependency ZIP builder for self-contained launcher downloads
  function crc32(buf: Buffer): number {
    let c = -1;
    for (let i = 0; i < buf.length; i += 1) {
      c ^= buf[i];
      for (let k = 0; k < 8; k += 1) {
        c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
    }
    return (c ^ -1) >>> 0;
  }

  function collectFiles(rootDir: string, currentDir = rootDir): Array<{ rel: string; full: string }> {
    const out: Array<{ rel: string; full: string }> = [];
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'target' || entry.name.startsWith('.')) continue;
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectFiles(rootDir, full));
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        out.push({ rel, full });
      }
    }
    return out;
  }

  function buildZipBuffer(files: Array<{ name: string; data: Buffer }>): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset = 0;

    for (const file of files) {
      const nameBuf = Buffer.from(file.name, 'utf8');
      const crc = crc32(file.data);
      const compressed = zlib.deflateRawSync(file.data, { level: 6 });

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0, 6);
      localHeader.writeUInt16LE(8, 8); // deflate
      localHeader.writeUInt16LE(0, 10);
      localHeader.writeUInt16LE(0, 12);
      localHeader.writeUInt32LE(crc, 14);
      localHeader.writeUInt32LE(compressed.length, 18);
      localHeader.writeUInt32LE(file.data.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);

      localParts.push(localHeader, nameBuf, compressed);

      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE(20, 4);
      centralHeader.writeUInt16LE(20, 6);
      centralHeader.writeUInt16LE(0, 8);
      centralHeader.writeUInt16LE(8, 10);
      centralHeader.writeUInt16LE(0, 12);
      centralHeader.writeUInt16LE(0, 14);
      centralHeader.writeUInt32LE(crc, 16);
      centralHeader.writeUInt32LE(compressed.length, 20);
      centralHeader.writeUInt32LE(file.data.length, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30);
      centralHeader.writeUInt16LE(0, 32);
      centralHeader.writeUInt16LE(0, 34);
      centralHeader.writeUInt16LE(0, 36);
      centralHeader.writeUInt32LE(0, 38);
      centralHeader.writeUInt32LE(offset, 42);

      centralParts.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + compressed.length;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
  }

  // CORS-safe status check so the frontend knows if a compiled standalone .exe is ready
  app.get('/api/launcher/status', rateLimit(40, 60_000), (_req, res) => {
    const localExe = path.resolve(__dirname, 'launcher', 'dist', 'EXALT-Setup.exe');
    if (fs.existsSync(localExe)) {
      res.json({ exeAvailable: true, mode: 'local' });
      return;
    }
    const externalExe = (process.env.WINDOWS_INSTALLER_URL || '').trim();
    if (externalExe.startsWith('https://')) {
      res.json({ exeAvailable: true, mode: 'external' });
      return;
    }
    res.json({ exeAvailable: false, mode: 'unbuilt' });
  });

  // Working launcher download mirrors list (all mirrors stay active & verified)
  app.get('/api/launcher/mirrors', rateLimit(40, 60_000), (_req, res) => {
    const localExe = path.resolve(__dirname, 'launcher', 'dist', 'EXALT-Setup.exe');
    const externalExe = (process.env.WINDOWS_INSTALLER_URL || '').trim();
    const hasExe = fs.existsSync(localExe) || externalExe.startsWith('https://');
    const mirrors: LauncherMirror[] = [
      {
        id: 'exe-primary',
        name: 'Windows Installer (.exe)',
        kind: 'exe',
        url: hasExe ? '/api/launcher/download' : '/api/launcher/download-bundle',
        available: hasExe,
        description: hasExe
          ? 'Direct compiled Windows desktop installer (NSIS setup).'
          : 'Pre-compiled .exe pending GitHub Actions release. Use the Full Windows Package (.zip) or Live Preview mirror below right now.',
        sizeHint: hasExe ? '~14 MB' : 'Pending CI build',
      },
      {
        id: 'zip-bundle',
        name: 'Full Windows Launcher Package (.zip)',
        kind: 'zip',
        url: '/api/launcher/download-bundle',
        available: fs.existsSync(path.resolve(__dirname, 'launcher')),
        description: 'Complete self-contained launcher UI, Tauri Rust source, icons, and one-click BUILD_WINDOWS_EXE.bat.',
        sizeHint: '~2 MB',
      },
      {
        id: 'bat-builder',
        name: 'One-Click Windows Builder (.bat)',
        kind: 'script',
        url: '/api/launcher/build-script',
        available: fs.existsSync(path.resolve(__dirname, 'launcher', 'BUILD_WINDOWS_EXE.bat')),
        description: 'Automated Windows script that builds EXALT.exe & .msi locally with one double-click.',
        sizeHint: '< 10 KB',
      },
      {
        id: 'web-preview',
        name: 'Instant Launcher App (Browser Mirror)',
        kind: 'preview',
        url: '/launcher-preview/',
        available: fs.existsSync(path.resolve(__dirname, 'launcher', 'ui', 'index.html')),
        description: 'Open the full EXALT Launcher immediately in your browser with Google Sign-In & account library sync.',
        sizeHint: 'Instant',
      },
    ];
    res.json({ mirrors });
  });

  // Live launcher UI preview mirror (never exposes any Firebase secrets)
  const launcherUiDir = path.resolve(__dirname, 'launcher', 'ui');
  if (fs.existsSync(launcherUiDir)) {
    app.use('/launcher-preview', express.static(launcherUiDir));
  }

  // Direct standalone .exe endpoint (serves local exe, or redirects to admin GitHub Release link / WINDOWS_INSTALLER_URL)
  app.get('/api/launcher/download', rateLimit(20, 60_000), async (_req, res) => {
    const localExe = path.resolve(__dirname, 'launcher', 'dist', 'EXALT-Setup.exe');
    if (fs.existsSync(localExe)) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="EXALT-Setup.exe"');
      res.sendFile(localExe);
      return;
    }

    const cfg = getServerFirebaseConfig();
    if (cfg) {
      try {
        const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents/platformSettings/launcher`;
        const resp = await fetch(endpoint);
        if (resp.ok) {
          const docData = (await resp.json()) as { fields?: Record<string, { stringValue?: string }> };
          const url = String(docData?.fields?.installerUrl?.stringValue || '').trim();
          if (url.startsWith('https://')) {
            res.redirect(302, url);
            return;
          }
        }
      } catch {
        // Fall through to env var fallback
      }
    }

    const externalExe = (process.env.WINDOWS_INSTALLER_URL || '').trim();
    if (externalExe.startsWith('https://')) {
      res.redirect(302, externalExe);
      return;
    }

    res.status(404).json({
      available: false,
      message: 'No GitHub Release launcher setup link has been published yet. Set it in Admin Console.',
    });
  });

  // Self-contained Windows launcher ZIP containing UI, artwork, Rust backend, icons, and one-click builder
  app.get('/api/launcher/download-bundle', rateLimit(12, 60_000), (_req, res) => {
    const launcherDir = path.resolve(__dirname, 'launcher');
    if (!fs.existsSync(launcherDir)) {
      res.status(404).send('Launcher package not found.');
      return;
    }
    const entries = collectFiles(launcherDir).map(({ rel, full }) => ({
      name: `EXALT-Launcher/launcher/${rel}`,
      data: rel.endsWith('.bat')
        ? Buffer.from(fs.readFileSync(full, 'utf8').replace(/\r?\n/g, '\r\n'), 'utf8')
        : fs.readFileSync(full),
    }));
    const readme = [
      'EXALT Steam-Style Windows Desktop Launcher',
      '=============================================',
      '',
      '1. Extract this entire ZIP folder.',
      '2. Open EXALT-Launcher\\launcher\\',
      '3. Double-click BUILD_WINDOWS_EXE.bat',
      '   - Automatically checks/installs Node.js, Rust, and Microsoft C++ Build Tools if missing.',
      '   - Compiles your native Windows installer (.exe and .msi).',
      '   - Opens the output folder automatically when done.',
      '',
      'To preview the Steam-style launcher UI immediately without compiling, open:',
      'EXALT-Launcher\\launcher\\ui\\index.html in Edge or Chrome.',
      '',
    ].join('\r\n');
    entries.unshift({ name: 'EXALT-Launcher/README.txt', data: Buffer.from(readme, 'utf8') });

    const zipBuf = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="EXALT-Windows-Launcher.zip"');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  });

  // Downloadable Windows one-click build script (single source of truth from launcher/BUILD_WINDOWS_EXE.bat)
  app.get('/api/launcher/build-script', rateLimit(30, 60_000), (_req, res) => {
    const batPath = path.resolve(__dirname, 'launcher', 'BUILD_WINDOWS_EXE.bat');
    let script = '';
    try {
      script = fs.readFileSync(batPath, 'utf8').replace(/\r?\n/g, '\r\n');
    } catch {
      res.status(404).send('Builder script not found.');
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="BUILD_EXALT_WINDOWS_EXE.bat"');
    res.send(script);
  });

  // Downloadable standalone PowerShell installer helper for Windows users (downloads verified direct game zip, checks SHA-256, extracts, creates desktop shortcut)
  app.get('/api/launcher/windows-helper', rateLimit(30, 60_000), (req, res) => {
    const title = String(req.query.title || 'EXALT Game').replace(/[^\w\s-]/g, '').slice(0, 64) || 'EXALT Game';
    const rawUrl = String(req.query.url || '');
    const sha256 = String(req.query.sha256 || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 64).toLowerCase();
    const safeUrl = rawUrl.startsWith('https://') ? rawUrl : '';

    const ps = [
      `# EXALT Windows Direct Installer for: ${title}`,
      `$ErrorActionPreference = "Stop"`,
      `$GameTitle = "${title}"`,
      `$DownloadUrl = "${safeUrl.replace(/"/g, '')}"`,
      `$ExpectedSha256 = "${sha256}"`,
      `$InstallRoot = Join-Path $env:LOCALAPPDATA "EXALT\\Games\\$($GameTitle -replace '[^a-zA-Z0-9_-]','_')"`,
      `if (-not $DownloadUrl) { Write-Error "No verified HTTPS download URL was provided."; exit 1 }`,
      `New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null`,
      `$ZipPath = Join-Path $InstallRoot "package.zip"`,
      `Write-Host "Downloading $GameTitle directly from verified source..."`,
      `Invoke-WebRequest -Uri $DownloadUrl -OutFile $ZipPath -UseBasicParsing`,
      `if ($ExpectedSha256.Length -eq 64) {`,
      `  $Actual = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLower()`,
      `  if ($Actual -ne $ExpectedSha256) {`,
      `    Remove-Item $ZipPath -Force`,
      `    Write-Error "SHA-256 mismatch! File deleted for safety. Expected: $ExpectedSha256 Got: $Actual"`,
      `    exit 1`,
      `  }`,
      `  Write-Host "SHA-256 integrity verified."`,
      `}`,
      `Write-Host "Extracting to $InstallRoot..."`,
      `Expand-Archive -Path $ZipPath -DestinationPath $InstallRoot -Force`,
      `Remove-Item $ZipPath -Force`,
      `Write-Host "Installed! Launch folder: $InstallRoot"`,
      `Start-Process explorer.exe $InstallRoot`,
      '',
    ].join('\r\n');

    const safeFile = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'exalt-game';
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="install-${safeFile}.ps1"`);
    res.send(ps);
  });

  // Guarantee all /api/* routes always return JSON (never Vite/SPA index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) {
      console.error('API error:', err);
      res.status(500).json({ error: err?.message || 'Internal server error.' });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EXALT server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EXALT server:', err);
  process.exit(1);
});
