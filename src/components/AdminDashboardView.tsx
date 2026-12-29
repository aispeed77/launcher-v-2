import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  X,
  Ban,
  Star,
  Ticket,
  Trash2,
  Copy,
  Users,
  Newspaper,
  Tag,
  ShieldCheck,
  LayoutGrid,
  Pin,
  Download,
  Search,
  Eye,
  Plus,
  Upload,
  Cpu,
  FileUp,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { MAX_UPLOAD_SIZE_MB, formatKsh, kshToUsd, usdToKsh } from '../../shared/types.ts';
import type {
  AdminUserSummary,
  AnnouncementCategory,
  AnnouncementMediaType,
  AnnouncementRecord,
  AuditLogRecord,
  DeveloperStudioRecord,
  DistributionType,
  DownloadMethod,
  GameGenre,
  GameRecord,
  PromotionRecord,
  ReportRecord,
  SystemSpecs,
  VoucherCardTheme,
  VoucherRecord,
} from '../../shared/types.ts';
import {
  adminAdjustUserWallet,
  createAnnouncement,
  createPromotion,
  createVoucher,
  deleteAnnouncement,
  deleteDeveloperStudio,
  deleteGameListing,
  deletePromotion,
  deleteVoucher,
  fetchAllDevelopersForAdmin,
  fetchAllGamesForAdmin,
  fetchAllPromotionsForAdmin,
  fetchAllReportsForAdmin,
  fetchAllUsersForAdmin,
  fetchAllVouchersForAdmin,
  fetchAnnouncements,
  fetchAuditLogs,
  fetchLauncherReleaseConfig,
  fetchUserPrivateInfoForAdmin,
  saveLauncherReleaseConfig,
  submitGameListing,
  toggleAnnouncementPinned,
  togglePromotionActive,
  toggleVoucherActive,
  updateDeveloperStatus,
  updateGameApproval,
  updateGamePricing,
  updateReportStatus,
} from '../lib/store.ts';
import { exaltApiUrl } from '../lib/api.ts';
import { formatShortDate, getVideoEmbedUrl, isSafeHttpUrl, normalizeMediaUrl } from '../lib/media.ts';
import { downloadVoucherCardPng, VOUCHER_THEMES, VoucherCard } from './VoucherCard.tsx';

type AdminTab = 'overview' | 'publish' | 'users' | 'vouchers' | 'news' | 'sales' | 'catalog';
const ADMIN_GENRES: GameGenre[] = ['Action', 'Racing', 'RPG', 'Strategy', 'Stealth', 'Shooter', 'Adventure', 'Indie', 'App', 'Tools'];

interface AdminDashboardViewProps {
  user: User;
  onCatalogChanged: () => Promise<void>;
}

function generateRandomCode(prefix = 'EXLT', segments = 3): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = () =>
    Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return [prefix, ...Array.from({ length: segments }, seg)].join('-');
}

export function AdminDashboardView({ user, onCatalogChanged }: AdminDashboardViewProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [games, setGames] = useState<GameRecord[]>([]);
  const [developers, setDevelopers] = useState<DeveloperStudioRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRecord[]>([]);
  const [usersList, setUsersList] = useState<AdminUserSummary[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  // Users tab state
  const [userSearch, setUserSearch] = useState('');
  const [userRegion, setUserRegion] = useState('ALL');
  const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(null);
  const [selectedUserPrivate, setSelectedUserPrivate] = useState<{ email?: string; preferredCurrency?: string } | null>(null);
  const [adjustUsd, setAdjustUsd] = useState('0');
  const [adjustPts, setAdjustPts] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustBusy, setAdjustBusy] = useState(false);

  // Vouchers tab state
  const [vCode, setVCode] = useState(() => generateRandomCode('EXLT', 3));
  const [vType, setVType] = useState<'wallet' | 'points' | 'both'>('both');
  const [vUsd, setVUsd] = useState('500');
  const [vPoints, setVPoints] = useState('500');
  const [vMaxUses, setVMaxUses] = useState('1');
  const [vExpires, setVExpires] = useState('');
  const [vNote, setVNote] = useState('');
  const [vTheme, setVTheme] = useState<VoucherCardTheme>('lime');
  const [previewVoucher, setPreviewVoucher] = useState<VoucherRecord | null>(null);

  // News & Media tab state
  const [newsTitle, setNewsTitle] = useState('');
  const [newsBody, setNewsBody] = useState('');
  const [newsCategory, setNewsCategory] = useState<AnnouncementCategory>('news');
  const [newsMediaType, setNewsMediaType] = useState<AnnouncementMediaType>('none');
  const [newsMediaUrl, setNewsMediaUrl] = useState('');
  const [newsCtaLabel, setNewsCtaLabel] = useState('');
  const [newsCtaUrl, setNewsCtaUrl] = useState('');
  const [newsPinned, setNewsPinned] = useState(false);

  // Sales & Promotions tab state
  const [promoCode, setPromoCode] = useState('');
  const [promoPercent, setPromoPercent] = useState('25');
  const [promoLabel, setPromoLabel] = useState('');
  const [promoExpires, setPromoExpires] = useState('');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, { price: string; discount: string }>>({});

  // Admin direct upload & catalog filter state
  const [upTitle, setUpTitle] = useState('');
  const [upDevName, setUpDevName] = useState('EXALT Official');
  const [upSummary, setUpSummary] = useState('');
  const [upDescription, setUpDescription] = useState('');
  const [upKind, setUpKind] = useState<'game' | 'app'>('game');
  const [upGenre, setUpGenre] = useState<GameGenre>('Indie');
  const [upDist, setUpDist] = useState<DistributionType>('free');
  const [upPrice, setUpPrice] = useState('0');
  const [upDiscount, setUpDiscount] = useState('0');
  const [upFormat, setUpFormat] = useState('.exe');
  const [upVersion, setUpVersion] = useState('1.0.0');
  const [upSizeMb, setUpSizeMb] = useState('250');
  const [upMethod, setUpMethod] = useState<DownloadMethod>('upload');
  const [upUrl, setUpUrl] = useState('');
  const [upCover, setUpCover] = useState('');
  const [upLogo, setUpLogo] = useState('');
  const [upTrailer, setUpTrailer] = useState('');
  const [upMediaBusy, setUpMediaBusy] = useState<'cover' | 'logo' | 'trailer' | 'news' | null>(null);
  const [upMediaStatus, setUpMediaStatus] = useState('');
  const [upChecksum, setUpChecksum] = useState('');
  const [upLauncherOnly, setUpLauncherOnly] = useState(true);
  const [upMinSpecs, setUpMinSpecs] = useState<SystemSpecs>({ os: 'Windows 10 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
  const [upRecSpecs, setUpRecSpecs] = useState<SystemSpecs>({ os: 'Windows 11 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
  const [upUploading, setUpUploading] = useState(false);
  const [upProgress, setUpProgress] = useState(0);
  const [upUploadStatus, setUpUploadStatus] = useState('');
  const [upFeatured, setUpFeatured] = useState(false);
  const [upAfrican, setUpAfrican] = useState(false);
  const [upRegion, setUpRegion] = useState('Global');
  const [upBusy, setUpBusy] = useState(false);
  const [catSearch, setCatSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | 'approved' | 'pending' | 'featured' | 'rejected' | 'suspended'>('all');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [launcherUrl, setLauncherUrl] = useState('');
  const [launcherVersion, setLauncherVersion] = useState('');
  const [launcherNotes, setLauncherNotes] = useState('');
  const [launcherSaving, setLauncherSaving] = useState(false);

  async function refreshAll() {
    setLoading(true);
    try {
      const [g, d, r, l, v, u, a, p, lr] = await Promise.all([
        fetchAllGamesForAdmin(),
        fetchAllDevelopersForAdmin(),
        fetchAllReportsForAdmin(),
        fetchAuditLogs(),
        fetchAllVouchersForAdmin().catch(() => []),
        fetchAllUsersForAdmin().catch(() => []),
        fetchAnnouncements().catch(() => []),
        fetchAllPromotionsForAdmin().catch(() => []),
        fetchLauncherReleaseConfig().catch(() => null),
      ]);
      setGames(g);
      setDevelopers(d);
      setReports(r);
      setLogs(l);
      setVouchers(v);
      setUsersList(u);
      setAnnouncements(a);
      setPromotions(p);
      if (lr) {
        setLauncherUrl(lr.installerUrl || '');
        setLauncherVersion(lr.version || '');
        setLauncherNotes(lr.releaseNotes || '');
      }
      setPriceDrafts((prev) => {
        const next = { ...prev };
        g.forEach((game) => {
          if (!next[game.id]) {
            next[game.id] = {
              price: String(usdToKsh(game.priceUsd || 0)),
              discount: String(game.discountPercent || 0),
            };
          }
        });
        return next;
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to load admin records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAll();
  }, []);

  async function openUserInspector(u: AdminUserSummary) {
    setSelectedUser(u);
    setSelectedUserPrivate(null);
    setAdjustUsd('0');
    setAdjustPts('0');
    setAdjustReason('');
    const priv = await fetchUserPrivateInfoForAdmin(u.uid);
    setSelectedUserPrivate(priv);
  }

  async function handleAdjustWallet(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUser) return;
    setAdjustBusy(true);
    try {
      const deltaUsd = kshToUsd(Number(adjustUsd) || 0);
      await adminAdjustUserWallet(
        user.uid,
        selectedUser.uid,
        deltaUsd,
        Number(adjustPts) || 0,
        adjustReason || 'Admin adjustment'
      );
      setNotice(`Updated wallet for ${selectedUser.displayName}.`);
      setAdjustUsd('0');
      setAdjustPts('0');
      setAdjustReason('');
      await refreshAll();
      setSelectedUser((curr) => {
        if (!curr) return null;
        return {
          ...curr,
          walletBalanceUsd: Math.max(0, Number((curr.walletBalanceUsd + deltaUsd).toFixed(2))),
          pointsBalance: Math.max(0, curr.pointsBalance + Math.round(Number(adjustPts) || 0)),
        };
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to adjust wallet.');
    } finally {
      setAdjustBusy(false);
    }
  }

  async function handleCreateVoucher(e: React.FormEvent) {
    e.preventDefault();
    try {
      const code = vCode.trim().toUpperCase() || generateRandomCode('EXLT', 3);
      const walletAmountUsd = vType === 'points' ? 0 : kshToUsd(Number(vUsd) || 0);
      const created = await createVoucher(user.uid, {
        code,
        rewardType: vType,
        walletAmountUsd,
        pointsAmount: Number(vPoints) || 0,
        maxUses: Number(vMaxUses) || 1,
        expiresDate: vExpires || undefined,
        note: vNote || undefined,
        cardTheme: vTheme,
      });
      const createdRecord: VoucherRecord = {
        code: created,
        rewardType: vType,
        walletAmountUsd,
        pointsAmount: vType === 'wallet' ? 0 : Number(vPoints) || 0,
        maxUses: Number(vMaxUses) || 1,
        usedCount: 0,
        active: true,
        note: vNote || undefined,
        expiresAt: vExpires || undefined,
        cardTheme: vTheme,
        createdBy: user.uid,
      };
      setPreviewVoucher(createdRecord);
      setVCode(generateRandomCode('EXLT', 3));
      setVNote('');
      setNotice(`Voucher ${created} created. You can copy or download its PNG card right now.`);
      await refreshAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to create voucher.');
    }
  }

  async function handleCreateNews(e: React.FormEvent) {
    e.preventDefault();
    if (newsTitle.trim().length < 3 || newsBody.trim().length < 5) {
      setNotice('Enter a headline (3+ chars) and message body (5+ chars).');
      return;
    }
    if (newsMediaType !== 'none' && newsMediaUrl.trim() && !isSafeHttpUrl(newsMediaUrl)) {
      setNotice('Media URL must start with https:// or http://');
      return;
    }
    try {
      await createAnnouncement(user.uid, newsTitle.trim(), newsBody.trim(), {
        authorName: user.displayName || 'EXALT Team',
        category: newsCategory,
        mediaType: newsMediaType,
        mediaUrl: newsMediaType !== 'none' ? newsMediaUrl.trim() : undefined,
        ctaLabel: newsCtaLabel.trim() || undefined,
        ctaUrl: newsCtaUrl.trim() && isSafeHttpUrl(newsCtaUrl) ? newsCtaUrl.trim() : undefined,
        pinned: newsPinned,
      });
      setNewsTitle('');
      setNewsBody('');
      setNewsMediaUrl('');
      setNewsMediaType('none');
      setNewsCtaLabel('');
      setNewsCtaUrl('');
      setNewsPinned(false);
      setNotice('Published to Storefront and Community News.');
      await refreshAll();
      await onCatalogChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to publish post.');
    }
  }

  async function handleCreatePromo(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await createPromotion(user.uid, {
        code: promoCode.trim() || generateRandomCode('SALE', 1),
        discountPercent: Number(promoPercent) || 20,
        label: promoLabel.trim() || undefined,
        expiresDate: promoExpires || undefined,
      });
      setPromoCode('');
      setPromoLabel('');
      setPromoExpires('');
      setNotice(`Promo code ${created} is now live.`);
      await refreshAll();
      await onCatalogChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to create promo code.');
    }
  }

  async function handleSaveGamePricing(gameId: string) {
    const draft = priceDrafts[gameId];
    if (!draft) return;
    try {
      await updateGamePricing(user.uid, gameId, kshToUsd(Number(draft.price) || 0), Number(draft.discount) || 0);
      setNotice('Updated release pricing and sale discount.');
      await refreshAll();
      await onCatalogChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update pricing.');
    }
  }

  async function handleAdminPackageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpUploadStatus('');
    if (file.size > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
      setUpUploadStatus(`File exceeds the 4 GB maximum (${MAX_UPLOAD_SIZE_MB} MB).`);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!['.exe', '.zip', '.msi', '.7z', '.tgz', '.gz'].some((ext) => lower.endsWith(ext))) {
      setUpUploadStatus('Only .exe, .zip, .msi, .7z, .tgz, or .gz files are accepted.');
      return;
    }
    setUpUploading(true);
    setUpProgress(0);
    try {
      const idToken = await user.getIdToken();
      const result = await new Promise<{
        fileName: string;
        fileFormat: string;
        fileSizeMb: number;
        sha256: string;
        downloadPath: string;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', exaltApiUrl('/api/uploads/package'));
        xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        xhr.setRequestHeader('X-File-Name', file.name);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) setUpProgress(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => {
          try {
            const parsed = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 200 && xhr.status < 300 && parsed.downloadPath) resolve(parsed);
            else reject(new Error(parsed.error || `Upload failed (HTTP ${xhr.status}).`));
          } catch {
            reject(new Error(`Upload failed (HTTP ${xhr.status}).`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload.'));
        xhr.send(file);
      });
      setUpMethod('upload');
      setUpUrl(`${window.location.origin}${result.downloadPath}`);
      setUpFormat(result.fileFormat || '.exe');
      setUpSizeMb(String(Math.max(0.1, result.fileSizeMb)));
      setUpChecksum(result.sha256);
      setUpLauncherOnly(true);
      setUpProgress(100);
      setUpUploadStatus(`Uploaded ${result.fileName} (${result.fileSizeMb} MB). SHA-256 checksum recorded.`);
    } catch (err) {
      setUpUploadStatus(err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUpUploading(false);
      e.target.value = '';
    }
  }

  async function handleAdminMediaUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'cover' | 'logo' | 'trailer' | 'news'
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpMediaStatus('');
    const isVideo = target === 'trailer' || (target === 'news' && newsMediaType === 'video');
    const maxBytes = isVideo ? 45 * 1024 * 1024 : 10 * 1024 * 1024;
    if (file.size > maxBytes) {
      setUpMediaStatus(
        isVideo
          ? 'Video must be 45 MB or smaller. Paste a YouTube link for longer trailers.'
          : 'Image must be 10 MB or smaller (PNG, JPG, WEBP, or GIF).'
      );
      e.target.value = '';
      return;
    }
    setUpMediaBusy(target);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch(exaltApiUrl(isVideo ? '/api/uploads/trailer' : '/api/uploads/image'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-File-Name': file.name,
          'Content-Type': file.type || (isVideo ? 'video/mp4' : 'image/png'),
        },
        body: file,
      });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || `Upload failed (HTTP ${resp.status}).`);
      }
      if (target === 'cover') setUpCover(data.url);
      else if (target === 'logo') setUpLogo(data.url);
      else if (target === 'trailer') setUpTrailer(data.url);
      else setNewsMediaUrl(data.url);
      setUpMediaStatus(
        target === 'news'
          ? 'Announcement media uploaded to EXALT Server.'
          : `Uploaded ${target} to EXALT Server.`
      );
    } catch (err) {
      setUpMediaStatus(err instanceof Error ? err.message : 'Unable to upload media.');
    } finally {
      setUpMediaBusy(null);
      e.target.value = '';
    }
  }

  async function handleAdminPublishGame(e: React.FormEvent) {
    e.preventDefault();
    if (upTitle.trim().length < 2 || upSummary.trim().length < 10 || upDescription.trim().length < 20) {
      setNotice('Provide a title (2+ chars), summary (10+ chars), and description (20+ chars).');
      return;
    }
    if (upMethod === 'upload' && Number(upSizeMb) > MAX_UPLOAD_SIZE_MB) {
      setNotice(`Maximum upload size is 4 GB (${MAX_UPLOAD_SIZE_MB} MB).`);
      return;
    }
    setUpBusy(true);
    try {
      const host = (() => {
        try {
          return upUrl.trim() ? new URL(upUrl.trim()).hostname : undefined;
        } catch {
          return undefined;
        }
      })();
      const hasMin = Object.values(upMinSpecs).some((v) => v.trim().length > 0);
      const hasRec = Object.values(upRecSpecs).some((v) => v.trim().length > 0);
      await submitGameListing(
        user,
        {
          developerName: upDevName.trim() || 'EXALT Official',
          title: upTitle.trim(),
          slug: upTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          summary: upSummary.trim(),
          description: upDescription.trim(),
          releaseKind: upKind,
          fileFormat: upFormat,
          genre: upGenre,
          regionOrigin: upRegion.trim() || 'Global',
          isAfrican: upAfrican,
          distributionType: upDist === 'paid' && Number(upPrice) <= 0 ? 'free' : upDist,
          priceUsd: upDist === 'paid' ? kshToUsd(Number(upPrice) || 0) : 0,
          discountPercent: Number(upDiscount) || 0,
          coverImage: normalizeMediaUrl(upCover),
          bannerImage: normalizeMediaUrl(upCover),
          logoUrl: normalizeMediaUrl(upLogo) || undefined,
          trailerUrl: normalizeMediaUrl(upTrailer) || undefined,
          minSpecs: hasMin ? upMinSpecs : undefined,
          recSpecs: hasRec ? upRecSpecs : undefined,
          launcherOnly: upLauncherOnly,
          checksumSha256: upChecksum.trim() || undefined,
          supportedOs: ['Windows 64-bit'],
          version: upVersion.trim() || '1.0.0',
          downloadMethod: upMethod,
          downloadUrl: upUrl.trim() && isSafeHttpUrl(upUrl) ? upUrl.trim() : undefined,
          downloadHost: host,
          fileSizeMb: Number(upSizeMb) || 0,
          isDirectPackage: true,
          featured: upFeatured,
          releaseDate: '2026',
        },
        true
      );
      setUpTitle('');
      setUpSummary('');
      setUpDescription('');
      setUpUrl('');
      setUpCover('');
      setUpLogo('');
      setUpTrailer('');
      setUpMediaStatus('');
      setUpChecksum('');
      setUpMinSpecs({ os: 'Windows 10 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
      setUpRecSpecs({ os: 'Windows 11 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
      setUpProgress(0);
      setUpUploadStatus('');
      setUpPrice('0');
      setUpDiscount('0');
      setUpFeatured(false);
      setNotice('Release published live to the EXALT Storefront.');
      await refreshAll();
      await onCatalogChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to publish release.');
    } finally {
      setUpBusy(false);
    }
  }

  const filteredGames = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return games.filter((g) => {
      if (catFilter === 'featured' && !g.featured) return false;
      if (catFilter !== 'all' && catFilter !== 'featured' && g.approvalStatus !== catFilter) return false;
      if (!q) return true;
      return `${g.title} ${g.developerName} ${g.genre} ${g.releaseKind || ''}`.toLowerCase().includes(q);
    });
  }, [games, catSearch, catFilter]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return usersList.filter((u) => {
      if (userRegion !== 'ALL' && u.region !== userRegion) return false;
      if (!q) return true;
      return `${u.displayName} ${u.handle} ${u.uid} ${u.region}`.toLowerCase().includes(q);
    });
  }, [usersList, userSearch, userRegion]);

  async function handleGameDecision(
    game: GameRecord,
    nextStatus: 'pending' | 'approved' | 'rejected' | 'suspended',
    nextFeatured: boolean,
    labelOverride?: string
  ) {
    setActionBusyId(`game:${game.id}`);
    setConfirmDeleteKey(null);
    setNotice('');
    try {
      await updateGameApproval(user.uid, game.id, nextStatus, nextFeatured, game.developerUid, game.title);
      setGames((prev) =>
        prev.map((item) =>
          item.id === game.id ? { ...item, approvalStatus: nextStatus, featured: nextFeatured } : item
        )
      );
      setNotice(
        labelOverride ||
          (nextStatus === 'approved'
            ? `Approved & published "${game.title}" to the storefront.`
            : nextStatus === 'rejected'
              ? `Rejected "${game.title}" and removed it from pending review.`
              : nextStatus === 'suspended'
                ? `Suspended "${game.title}" from the storefront.`
                : `Moved "${game.title}" back to pending review.`)
      );
      await Promise.all([onCatalogChanged(), refreshAll()]);
    } catch (err) {
      setNotice(err instanceof Error ? `Action failed: ${err.message}` : 'Unable to update game status.');
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleDeleteGame(game: GameRecord) {
    const key = `game:${game.id}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setActionBusyId(key);
    setConfirmDeleteKey(null);
    setNotice('');
    try {
      await deleteGameListing(user.uid, game.id, game.title);
      setGames((prev) => prev.filter((item) => item.id !== game.id));
      setNotice(`Deleted "${game.title}" from the store.`);
      await Promise.all([onCatalogChanged(), refreshAll()]);
    } catch (err) {
      setNotice(err instanceof Error ? `Delete failed: ${err.message}` : 'Unable to delete game.');
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleDeveloperDecision(dev: DeveloperStudioRecord, nextStatus: 'approved' | 'rejected') {
    setActionBusyId(`dev:${dev.id}`);
    setConfirmDeleteKey(null);
    setNotice('');
    try {
      await updateDeveloperStatus(user.uid, dev.id, nextStatus, dev.ownerUid, dev.studioName);
      setDevelopers((prev) =>
        prev.map((item) => (item.id === dev.id ? { ...item, status: nextStatus } : item))
      );
      setNotice(
        nextStatus === 'approved'
          ? `Approved studio "${dev.studioName}" — removed from pending requests.`
          : `Rejected studio "${dev.studioName}" — removed from pending requests.`
      );
      await refreshAll();
    } catch (err) {
      setNotice(err instanceof Error ? `Action failed: ${err.message}` : 'Unable to update studio status.');
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleDeleteDeveloper(dev: DeveloperStudioRecord) {
    const key = `dev:${dev.id}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setActionBusyId(key);
    setConfirmDeleteKey(null);
    setNotice('');
    try {
      await deleteDeveloperStudio(user.uid, dev.id, dev.studioName);
      setDevelopers((prev) => prev.filter((item) => item.id !== dev.id));
      setNotice(`Deleted developer studio "${dev.studioName}".`);
      await refreshAll();
    } catch (err) {
      setNotice(err instanceof Error ? `Delete failed: ${err.message}` : 'Unable to delete studio.');
    } finally {
      setActionBusyId(null);
    }
  }

  const pendingGamesList = useMemo(() => games.filter((g) => g.approvalStatus === 'pending'), [games]);
  const pendingDevelopers = useMemo(() => developers.filter((d) => d.status === 'pending'), [developers]);
  const reviewedDevelopers = useMemo(() => developers.filter((d) => d.status !== 'pending'), [developers]);

  const pendingGames = pendingGamesList.length;
  const approvedGames = games.filter((g) => g.approvalStatus === 'approved').length;
  const openReports = reports.filter((r) => r.status === 'open').length;
  const totalPendingCount = pendingGames + pendingDevelopers.length;
  const totalWalletUsd = usersList.reduce((acc, u) => acc + u.walletBalanceUsd, 0);
  const totalPoints = usersList.reduce((acc, u) => acc + u.pointsBalance, 0);
  const activeSalesCount = games.filter((g) => g.discountPercent > 0).length + promotions.filter((p) => p.active).length;

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof LayoutGrid; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'publish', label: 'Upload App/Game', icon: Upload },
    { id: 'users', label: 'Users', icon: Users, count: usersList.length },
    { id: 'vouchers', label: 'Vouchers', icon: Ticket, count: vouchers.length },
    { id: 'news', label: 'News & Media', icon: Newspaper, count: announcements.length },
    { id: 'sales', label: 'Sales & Deals', icon: Tag, count: activeSalesCount },
    { id: 'catalog', label: 'Catalog & Safety', icon: ShieldCheck, count: totalPendingCount + openReports },
  ];

  const liveVideoPreview = newsMediaType === 'video' ? getVideoEmbedUrl(newsMediaUrl) : null;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <p className="text-xs font-medium text-[#B8FF2C]">Platform Operations</p>
          <h1 className="font-display mt-1 text-4xl font-bold tracking-tight text-[#F1F3F5]">Admin Console</h1>
        </div>
        <button
          onClick={() => void refreshAll()}
          disabled={loading}
          className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/5 whitespace-nowrap shrink-0"
        >
          {loading ? 'Refreshing...' : 'Refresh data'}
        </button>
      </div>

      {/* Tabbed navigation */}
      <nav
        className="flex items-center gap-1 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419] p-1"
        aria-label="Admin sections"
      >
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active ? 'bg-[#B8FF2C] text-[#090B0E]' : 'text-[#98A2B3] hover:text-[#F1F3F5]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-[#090B0E]/75' : 'text-[#667085]'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-4 py-2.5 text-xs text-[#E4E7EC]">
          <span>{notice}</span>
          <button
            onClick={() => setNotice('')}
            className="text-[#98A2B3] hover:text-[#F1F3F5]"
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ---------------- OVERVIEW TAB ---------------- */}
      {tab === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Registered users</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#F1F3F5]">{usersList.length}</p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Wallet credit issued</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#B8FF2C]">
                {formatKsh(totalWalletUsd)}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Active points</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#F1F3F5]">
                {totalPoints.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Approved releases</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#F1F3F5]">{approvedGames}</p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Pending review</p>
              <p className={`mt-1 font-mono text-2xl font-medium tabular-nums ${totalPendingCount > 0 ? 'text-[#B8FF2C]' : 'text-[#F1F3F5]'}`}>
                {totalPendingCount}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <p className="text-xs text-[#98A2B3]">Active deals</p>
              <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-[#F1F3F5]">{activeSalesCount}</p>
            </div>
          </div>

          {totalPendingCount > 0 && (
            <section className="space-y-4 rounded-2xl border border-[#B8FF2C]/25 bg-[#111419] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#B8FF2C]">Needs Review</p>
                  <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                    Pending Approvals ({totalPendingCount})
                  </h2>
                </div>
                <button
                  onClick={() => setTab('catalog')}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-[#D0D5DD] hover:bg-white/5"
                >
                  Open Catalog &amp; Safety
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {pendingGamesList.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#090B0E]/60 p-4">
                    <p className="text-xs font-semibold text-[#F1F3F5]">
                      Game &amp; App Submissions ({pendingGamesList.length})
                    </p>
                    {pendingGamesList.map((g) => {
                      const busy = actionBusyId === `game:${g.id}`;
                      const confirming = confirmDeleteKey === `game:${g.id}`;
                      return (
                        <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-xs">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#F1F3F5]">{g.title}</p>
                            <p className="text-[#98A2B3]">
                              {g.developerName} · {g.priceUsd > 0 ? formatKsh(g.priceUsd) : 'Free'}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              disabled={busy}
                              onClick={() => void handleGameDecision(g, 'approved', g.featured)}
                              className="rounded bg-[#B8FF2C] px-2.5 py-1 font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                            >
                              {busy ? 'Saving...' : 'Approve & Publish'}
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => void handleGameDecision(g, 'rejected', false)}
                              className="rounded bg-white/10 px-2.5 py-1 text-[#D0D5DD] hover:text-amber-300 disabled:opacity-50"
                            >
                              Reject
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => void handleDeleteGame(g)}
                              className={`rounded px-2 py-1 disabled:opacity-50 ${
                                confirming ? 'bg-red-500 text-white' : 'bg-white/5 text-red-400 hover:bg-red-500/15'
                              }`}
                              title="Delete submission"
                            >
                              {confirming ? 'Confirm?' : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {pendingDevelopers.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#090B0E]/60 p-4">
                    <p className="text-xs font-semibold text-[#F1F3F5]">
                      Developer Studio Applications ({pendingDevelopers.length})
                    </p>
                    {pendingDevelopers.map((d) => {
                      const busy = actionBusyId === `dev:${d.id}`;
                      const confirming = confirmDeleteKey === `dev:${d.id}`;
                      return (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-xs">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#F1F3F5]">{d.studioName}</p>
                            <p className="text-[#98A2B3]">{d.country}</p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              disabled={busy}
                              onClick={() => void handleDeveloperDecision(d, 'approved')}
                              className="rounded bg-[#B8FF2C] px-2.5 py-1 font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                            >
                              {busy ? 'Saving...' : 'Approve'}
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => void handleDeveloperDecision(d, 'rejected')}
                              className="rounded bg-white/10 px-2.5 py-1 text-[#D0D5DD] hover:text-amber-300 disabled:opacity-50"
                            >
                              Reject
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => void handleDeleteDeveloper(d)}
                              className={`rounded px-2 py-1 disabled:opacity-50 ${
                                confirming ? 'bg-red-500 text-white' : 'bg-white/5 text-red-400 hover:bg-red-500/15'
                              }`}
                              title="Delete studio"
                            >
                              {confirming ? 'Confirm?' : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#B8FF2C]">Launcher Setup Distribution</p>
                <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                  GitHub Release Setup Link
                </h2>
                <p className="mt-1 text-xs text-[#98A2B3]">
                  When users click <span className="text-[#F1F3F5]">Download Launcher</span>, it downloads the installer directly from this link.
                </p>
              </div>
              {launcherUrl.startsWith('https://') && (
                <a
                  href={launcherUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#F1F3F5] hover:bg-white/5"
                >
                  <Download className="h-3.5 w-3.5 text-[#B8FF2C]" />
                  <span>Test link</span>
                </a>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLauncherSaving(true);
                setNotice('');
                try {
                  const saved = await saveLauncherReleaseConfig(user.uid, {
                    installerUrl: launcherUrl,
                    version: launcherVersion,
                    releaseNotes: launcherNotes,
                  });
                  setLauncherUrl(saved.installerUrl);
                  setLauncherVersion(saved.version || '');
                  setLauncherNotes(saved.releaseNotes || '');
                  setNotice('Saved GitHub Release launcher setup link. Download Launcher now points to it.');
                  await refreshAll();
                } catch (err) {
                  setNotice(err instanceof Error ? err.message : 'Unable to save launcher release link.');
                } finally {
                  setLauncherSaving(false);
                }
              }}
              className="grid grid-cols-1 gap-3 md:grid-cols-12"
            >
              <label className="text-xs text-[#98A2B3] md:col-span-6">
                GitHub Release Setup URL (HTTPS .exe / .msi)
                <input
                  type="url"
                  required
                  value={launcherUrl}
                  onChange={(e) => setLauncherUrl(e.target.value)}
                  placeholder="https://github.com/org/repo/releases/download/v0.5.0/EXALT-Setup.exe"
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                />
              </label>
              <label className="text-xs text-[#98A2B3] md:col-span-2">
                Version
                <input
                  value={launcherVersion}
                  onChange={(e) => setLauncherVersion(e.target.value)}
                  placeholder="v0.5.0"
                  maxLength={32}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                />
              </label>
              <label className="text-xs text-[#98A2B3] md:col-span-4">
                Release note (optional)
                <input
                  value={launcherNotes}
                  onChange={(e) => setLauncherNotes(e.target.value)}
                  placeholder="Windows 64-bit NSIS setup"
                  maxLength={240}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-12">
                <span className="text-[11px] text-[#667085]">
                  Games remain strictly downloadable inside EXALT Launcher only.
                </span>
                <button
                  type="submit"
                  disabled={launcherSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{launcherSaving ? 'Saving...' : 'Save Release Link'}</span>
                </button>
              </div>
            </form>
          </section>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <button
              onClick={() => setTab('users')}
              className="flex flex-col items-start rounded-xl border border-white/[0.08] bg-[#111419] p-5 text-left transition-colors hover:border-[#B8FF2C]/40"
            >
              <Users className="h-5 w-5 text-[#B8FF2C]" />
              <p className="font-display mt-3 text-xl font-semibold text-[#F1F3F5]">View all users</p>
              <p className="mt-1 text-xs text-[#98A2B3]">Search accounts, inspect emails, and adjust wallets or points.</p>
            </button>
            <button
              onClick={() => setTab('vouchers')}
              className="flex flex-col items-start rounded-xl border border-white/[0.08] bg-[#111419] p-5 text-left transition-colors hover:border-[#B8FF2C]/40"
            >
              <Ticket className="h-5 w-5 text-[#B8FF2C]" />
              <p className="font-display mt-3 text-xl font-semibold text-[#F1F3F5]">Voucher card studio</p>
              <p className="mt-1 text-xs text-[#98A2B3]">Generate themed gift cards and export crisp PNG images.</p>
            </button>
            <button
              onClick={() => setTab('news')}
              className="flex flex-col items-start rounded-xl border border-white/[0.08] bg-[#111419] p-5 text-left transition-colors hover:border-[#B8FF2C]/40"
            >
              <Newspaper className="h-5 w-5 text-[#B8FF2C]" />
              <p className="font-display mt-3 text-xl font-semibold text-[#F1F3F5]">Post news & media</p>
              <p className="mt-1 text-xs text-[#98A2B3]">Share announcements, images, videos, and pinned updates.</p>
            </button>
            <button
              onClick={() => setTab('publish')}
              className="flex flex-col items-start rounded-xl border border-white/[0.08] bg-[#111419] p-5 text-left transition-colors hover:border-[#B8FF2C]/40"
            >
              <Upload className="h-5 w-5 text-[#B8FF2C]" />
              <p className="font-display mt-3 text-xl font-semibold text-[#F1F3F5]">Upload app or game</p>
              <p className="mt-1 text-xs text-[#98A2B3]">Publish free or paid games & .exe apps live to the store.</p>
            </button>
          </div>

          <section className="space-y-3">
            <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Recent admin activity</h2>
            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#111419] p-4 font-mono text-[11px] text-[#98A2B3]">
              {logs.length === 0 ? (
                <p className="py-3 text-center text-[#667085]">No audit events logged yet.</p>
              ) : (
                logs.slice(0, 12).map((l) => (
                  <p key={l.id} className="border-b border-white/[0.04] pb-1.5 last:border-0 last:pb-0">
                    <span className="text-[#B8FF2C]">{l.action}</span> · {l.summary} ({l.targetType}:{l.targetId})
                  </p>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* ---------------- UPLOAD APP / GAME TAB ---------------- */}
      {tab === 'publish' && (
        <form onSubmit={handleAdminPublishGame} className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
          <div>
            <p className="text-xs font-medium text-[#B8FF2C]">Direct Admin Publish · Live Immediately</p>
            <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Upload Game or Windows App (.exe)</h2>
            <p className="mt-1 text-xs text-[#98A2B3]">
              Admin-uploaded titles go straight to the public storefront as Approved. Set Free or Paid (KSh) pricing, discount %, and Featured placement.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="text-xs text-[#98A2B3]">
              Title
              <input
                value={upTitle}
                onChange={(e) => setUpTitle(e.target.value)}
                required
                placeholder="e.g. Rift Drift or StudioTool"
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Developer / Publisher name
              <input
                value={upDevName}
                onChange={(e) => setUpDevName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Release type
              <select
                value={upKind}
                onChange={(e) => {
                  const next = e.target.value as 'game' | 'app';
                  setUpKind(next);
                  if (next === 'app' && upGenre !== 'App' && upGenre !== 'Tools') setUpGenre('App');
                }}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              >
                <option value="game">PC Game</option>
                <option value="app">Windows App / Tool (.exe)</option>
              </select>
            </label>
            <label className="text-xs text-[#98A2B3] md:col-span-3">
              Short summary (10–260 chars)
              <input
                value={upSummary}
                onChange={(e) => setUpSummary(e.target.value)}
                required
                maxLength={260}
                placeholder="Crisp one-line hook shown on store cards."
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3] md:col-span-3">
              Full description (20+ chars)
              <textarea
                value={upDescription}
                onChange={(e) => setUpDescription(e.target.value)}
                rows={3}
                required
                maxLength={3000}
                placeholder="Features, controls, install instructions, and highlights..."
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs text-[#98A2B3]">
              Category / Genre
              <select
                value={upGenre}
                onChange={(e) => setUpGenre(e.target.value as GameGenre)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              >
                {ADMIN_GENRES.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[#98A2B3]">
              Pricing mode
              <select
                value={upDist}
                onChange={(e) => {
                  const next = e.target.value as DistributionType;
                  setUpDist(next);
                  if (next !== 'paid') setUpPrice('0');
                }}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              >
                <option value="free">Free</option>
                <option value="paid">Paid (Wallet KSh)</option>
                <option value="demo">Demo</option>
                <option value="early_access">Early Access</option>
                <option value="free_weekend">Free Weekend</option>
              </select>
            </label>
            <label className="text-xs text-[#98A2B3]">
              Price (KSh)
              <input
                type="number"
                min="0"
                max="38500"
                step="50"
                disabled={upDist !== 'paid'}
                value={upPrice}
                onChange={(e) => setUpPrice(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5] disabled:opacity-40"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Sale discount %
              <input
                type="number"
                min="0"
                max="95"
                value={upDiscount}
                onChange={(e) => setUpDiscount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Format
              <select
                value={upFormat}
                onChange={(e) => setUpFormat(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              >
                <option value=".exe">.exe</option>
                <option value=".zip">.zip</option>
                <option value=".msi">.msi</option>
                <option value=".7z">.7z</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs text-[#98A2B3]">
              Delivery method
              <select
                value={upMethod}
                onChange={(e) => setUpMethod(e.target.value as DownloadMethod)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              >
                <option value="external">External direct link</option>
                <option value="upload">EXALT Server Upload (max 4 GB)</option>
              </select>
            </label>
            <label className="text-xs text-[#98A2B3]">
              Version
              <input
                value={upVersion}
                onChange={(e) => setUpVersion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Size (MB {upMethod === 'upload' ? '· max 4096' : ''})
              <input
                type="number"
                min="1"
                max={upMethod === 'upload' ? MAX_UPLOAD_SIZE_MB : undefined}
                value={upSizeMb}
                onChange={(e) => setUpSizeMb(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3]">
              Origin city/country
              <input
                value={upRegion}
                onChange={(e) => setUpRegion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              />
            </label>
            <label className="text-xs text-[#98A2B3] sm:col-span-2">
              Direct download URL (.exe / .zip / .msi)
              <input
                value={upUrl}
                onChange={(e) => setUpUrl(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
            </label>
            <div className="text-xs text-[#98A2B3] sm:col-span-2">
              <span className="block">Cover image (upload PNG/JPG/WEBP or paste URL)</span>
              <div className="mt-1 flex gap-2">
                <input
                  value={upCover}
                  onChange={(e) => setUpCover(e.target.value)}
                  placeholder="https://.../cover.jpg or upload →"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                />
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                  {upMediaBusy === 'cover' ? 'Uploading...' : 'Upload'}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => void handleAdminMediaUpload(e, 'cover')} disabled={upMediaBusy !== null} className="hidden" />
                </label>
              </div>
              {normalizeMediaUrl(upCover) && (
                <img src={normalizeMediaUrl(upCover)} alt="Cover preview" className="mt-2 h-20 w-36 rounded border border-white/10 object-cover" referrerPolicy="no-referrer" />
              )}
            </div>
            <div className="text-xs text-[#98A2B3] sm:col-span-2">
              <span className="block">Game logo (square icon for launcher)</span>
              <div className="mt-1 flex gap-2">
                <input
                  value={upLogo}
                  onChange={(e) => setUpLogo(e.target.value)}
                  placeholder="https://.../logo.png or upload →"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                />
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                  {upMediaBusy === 'logo' ? 'Uploading...' : 'Upload'}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => void handleAdminMediaUpload(e, 'logo')} disabled={upMediaBusy !== null} className="hidden" />
                </label>
              </div>
              {normalizeMediaUrl(upLogo) && (
                <img src={normalizeMediaUrl(upLogo)} alt="Logo preview" className="mt-2 h-12 w-12 rounded border border-white/10 object-cover" referrerPolicy="no-referrer" />
              )}
            </div>
            <div className="text-xs text-[#98A2B3] sm:col-span-2">
              <span className="block">Short trailer (YouTube link or MP4/WebM up to 45 MB)</span>
              <div className="mt-1 flex gap-2">
                <input
                  value={upTrailer}
                  onChange={(e) => setUpTrailer(e.target.value)}
                  placeholder="https://youtube.com/watch?v=... or upload →"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                />
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                  {upMediaBusy === 'trailer' ? 'Uploading...' : 'Upload'}
                  <input type="file" accept="video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg,.m4v" onChange={(e) => void handleAdminMediaUpload(e, 'trailer')} disabled={upMediaBusy !== null} className="hidden" />
                </label>
              </div>
              {(() => {
                const embed = getVideoEmbedUrl(upTrailer);
                if (!embed) return null;
                return (
                  <div className="mt-2 aspect-video max-w-xs overflow-hidden rounded border border-white/10 bg-black">
                    {embed.kind === 'iframe' ? (
                      <iframe src={embed.src} title="Trailer preview" className="h-full w-full border-0" allowFullScreen />
                    ) : (
                      <video src={embed.src} controls className="h-full w-full object-contain" />
                    )}
                  </div>
                );
              })()}
            </div>
            <label className="text-xs text-[#98A2B3] sm:col-span-2">
              SHA-256 checksum (auto-filled on upload)
              <input
                value={upChecksum}
                onChange={(e) => setUpChecksum(e.target.value)}
                maxLength={64}
                placeholder="64-character SHA-256 digest"
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
            </label>
            {upMediaStatus && <p className="text-xs text-[#B8FF2C] sm:col-span-4">{upMediaStatus}</p>}
          </div>

          <div className="space-y-3 rounded-xl border border-dashed border-white/20 bg-[#090B0E] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-[#F1F3F5]">EXALT Server Upload (max 4 GB)</p>
                <p className="text-[#98A2B3]">Uploads securely to EXALT servers and installs only inside the launcher.</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#B8FF2C] px-3.5 py-2 font-semibold text-[#090B0E] hover:bg-[#CAFF5C]">
                <FileUp className="h-3.5 w-3.5" />
                <span>{upUploading ? `Uploading ${upProgress}%` : 'Upload build file'}</span>
                <input
                  type="file"
                  accept=".exe,.zip,.msi,.7z,.tgz,.gz"
                  onChange={(e) => void handleAdminPackageUpload(e)}
                  disabled={upUploading}
                  className="hidden"
                />
              </label>
            </div>
            {upUploading && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-[#B8FF2C] transition-all" style={{ width: `${upProgress}%` }} />
              </div>
            )}
            {upUploadStatus && <p className={upUploadStatus.startsWith('Uploaded') ? 'text-[#B8FF2C]' : 'text-amber-300'}>{upUploadStatus}</p>}
          </div>

          <div className="space-y-3 border-t border-white/[0.08] pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F3F5]">
              <Cpu className="h-3.5 w-3.5 text-[#B8FF2C]" />
              <span>System specifications (optional)</span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/[0.08] bg-[#090B0E] p-3">
                <p className="text-[11px] font-semibold text-[#D0D5DD]">Minimum</p>
                <input value={upMinSpecs.os} onChange={(e) => setUpMinSpecs((p) => ({ ...p, os: e.target.value }))} placeholder="OS" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upMinSpecs.cpu} onChange={(e) => setUpMinSpecs((p) => ({ ...p, cpu: e.target.value }))} placeholder="CPU" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upMinSpecs.ram} onChange={(e) => setUpMinSpecs((p) => ({ ...p, ram: e.target.value }))} placeholder="RAM" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upMinSpecs.gpu} onChange={(e) => setUpMinSpecs((p) => ({ ...p, gpu: e.target.value }))} placeholder="GPU" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upMinSpecs.storage} onChange={(e) => setUpMinSpecs((p) => ({ ...p, storage: e.target.value }))} placeholder="Storage" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
              </div>
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/[0.08] bg-[#090B0E] p-3">
                <p className="text-[11px] font-semibold text-[#B8FF2C]">Recommended</p>
                <input value={upRecSpecs.os} onChange={(e) => setUpRecSpecs((p) => ({ ...p, os: e.target.value }))} placeholder="OS" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upRecSpecs.cpu} onChange={(e) => setUpRecSpecs((p) => ({ ...p, cpu: e.target.value }))} placeholder="CPU" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upRecSpecs.ram} onChange={(e) => setUpRecSpecs((p) => ({ ...p, ram: e.target.value }))} placeholder="RAM" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upRecSpecs.gpu} onChange={(e) => setUpRecSpecs((p) => ({ ...p, gpu: e.target.value }))} placeholder="GPU" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
                <input value={upRecSpecs.storage} onChange={(e) => setUpRecSpecs((p) => ({ ...p, storage: e.target.value }))} placeholder="Storage" className="rounded border border-white/10 bg-[#111419] px-2.5 py-1.5 text-xs text-[#F1F3F5]" />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center gap-5 text-xs text-[#D0D5DD]">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={upFeatured} onChange={(e) => setUpFeatured(e.target.checked)} className="accent-[#B8FF2C]" />
                <span>Feature in Store Hero</span>
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={upAfrican} onChange={(e) => setUpAfrican(e.target.checked)} className="accent-[#B8FF2C]" />
                <span>African studio release</span>
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={upLauncherOnly} onChange={(e) => setUpLauncherOnly(e.target.checked)} className="accent-[#B8FF2C]" />
                <span>Launcher-only downloads</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={upBusy}
              className="rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
            >
              {upBusy ? 'Publishing...' : 'Publish live to store'}
            </button>
          </div>
        </form>
      )}

      {/* ---------------- USERS TAB ---------------- */}
      {tab === 'users' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Registered Users ({filteredUsers.length})</h2>
              <p className="text-xs text-[#98A2B3]">
                Inspect every account, wallet credit, and EXALT Points balance. Click Manage to view email or adjust balances.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search name, @handle, UID..."
                  className="w-56 rounded-lg border border-white/10 bg-[#111419] py-2 pl-8 pr-3 text-xs text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
                />
              </div>
              <select
                value={userRegion}
                onChange={(e) => setUserRegion(e.target.value)}
                aria-label="Filter users by region"
                className="rounded-lg border border-white/10 bg-[#111419] px-3 py-2 text-xs text-[#F1F3F5]"
              >
                <option value="ALL">All regions</option>
                <option value="GLOBAL">Global</option>
                <option value="KE">Kenya (KE)</option>
                <option value="NG">Nigeria (NG)</option>
                <option value="ZA">South Africa (ZA)</option>
                <option value="GH">Ghana (GH)</option>
                <option value="EU">Europe (EU)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className={`overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419] ${selectedUser ? 'lg:col-span-8' : 'lg:col-span-12'}`}>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                    <th className="px-4 py-3 font-medium">Player</th>
                    <th className="px-4 py-3 font-medium">Region</th>
                    <th className="px-4 py-3 font-medium">Visibility</th>
                    <th className="px-4 py-3 text-right font-medium">Wallet (KSh)</th>
                    <th className="px-4 py-3 text-right font-medium">Points</th>
                    <th className="px-4 py-3 text-right font-medium">Dev Coins</th>
                    <th className="px-4 py-3 font-medium">Joined</th>
                    <th className="px-4 py-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-[#667085]">
                        No matching users found.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => (
                      <tr
                        key={u.uid}
                        className={`transition-colors hover:bg-white/[0.02] ${
                          selectedUser?.uid === u.uid ? 'bg-[#B8FF2C]/[0.04]' : ''
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            {u.avatarUrl ? (
                              <img
                                src={u.avatarUrl}
                                alt={u.displayName}
                                referrerPolicy="no-referrer"
                                className="h-7 w-7 rounded-full object-cover bg-[#090B0E]"
                              />
                            ) : (
                              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1E242E] font-mono text-[11px] font-semibold text-[#B8FF2C]">
                                {u.displayName.slice(0, 1).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-medium text-[#F1F3F5]">{u.displayName}</p>
                              <p className="truncate font-mono text-[11px] text-[#667085]">@{u.handle}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono">{u.region}</td>
                        <td className="px-4 py-3 text-[#98A2B3]">{u.visibility}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F1F3F5]">
                          {formatKsh(u.walletBalanceUsd)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#B8FF2C]">
                          {u.pointsBalance.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-300">
                          {(u.developerCoinsBalance || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-[#98A2B3] tabular-nums">{u.createdAt || '—'}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => void openUserInspector(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-[#F1F3F5] hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C]"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Manage</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {selectedUser && (
              <aside className="space-y-4 rounded-xl border border-white/[0.12] bg-[#111419] p-5 lg:col-span-4">
                <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] pb-3">
                  <div className="min-w-0">
                    <p className="font-display text-2xl font-bold text-[#F1F3F5]">{selectedUser.displayName}</p>
                    <p className="font-mono text-xs text-[#98A2B3]">@{selectedUser.handle} · {selectedUser.region}</p>
                  </div>
                  <button
                    onClick={() => setSelectedUser(null)}
                    className="rounded p-1 text-[#98A2B3] hover:bg-white/5 hover:text-[#F1F3F5]"
                    aria-label="Close inspector"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A2B3]">Email</span>
                    <span className="truncate font-mono text-[#F1F3F5]">
                      {selectedUserPrivate === null ? 'Loading...' : selectedUserPrivate.email || 'Not stored'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A2B3]">User ID</span>
                    <button
                      onClick={() => {
                        void navigator.clipboard?.writeText(selectedUser.uid);
                        setNotice(`Copied UID for ${selectedUser.displayName}.`);
                      }}
                      className="truncate font-mono text-[#B8FF2C] hover:underline"
                      title="Click to copy UID"
                    >
                      {selectedUser.uid.slice(0, 14)}...
                    </button>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A2B3]">Wallet (KSh)</span>
                    <span className="font-mono tabular-nums text-[#F1F3F5]">{formatKsh(selectedUser.walletBalanceUsd)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A2B3]">EXALT Points</span>
                    <span className="font-mono tabular-nums text-[#B8FF2C]">{selectedUser.pointsBalance.toLocaleString()} pts</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#98A2B3]">Lifetime Points</span>
                    <span className="font-mono tabular-nums text-[#D0D5DD]">{selectedUser.lifetimePointsEarned.toLocaleString()} pts</span>
                  </div>
                </div>

                <form onSubmit={handleAdjustWallet} className="space-y-3 border-t border-white/[0.08] pt-4">
                  <p className="text-xs font-semibold text-[#F1F3F5]">Adjust wallet / points</p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-[#98A2B3]">
                      KSh delta (+/-)
                      <input
                        type="number"
                        step="50"
                        value={adjustUsd}
                        onChange={(e) => setAdjustUsd(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-1.5 font-mono text-xs text-[#F1F3F5]"
                      />
                    </label>
                    <label className="text-[11px] text-[#98A2B3]">
                      Points delta (+/-)
                      <input
                        type="number"
                        value={adjustPts}
                        onChange={(e) => setAdjustPts(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-1.5 font-mono text-xs text-[#F1F3F5]"
                      />
                    </label>
                  </div>
                  <input
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="Reason (e.g. Tournament prize, support credit)"
                    className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-2 text-xs text-[#F1F3F5]"
                  />
                  <button
                    type="submit"
                    disabled={adjustBusy}
                    className="w-full rounded-lg bg-[#B8FF2C] py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
                  >
                    {adjustBusy ? 'Applying...' : 'Apply adjustment'}
                  </button>
                </form>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ---------------- VOUCHERS TAB ---------------- */}
      {tab === 'vouchers' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Voucher Creator Form */}
            <form onSubmit={handleCreateVoucher} className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-6 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-[#B8FF2C]">Gift & Points Card Studio</p>
                  <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Generate Voucher</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setVCode(generateRandomCode('EXLT', 3))}
                  className="rounded-lg border border-white/15 bg-[#090B0E] px-3 py-1.5 text-xs font-medium text-[#F1F3F5] hover:border-[#B8FF2C]/50"
                >
                  New random code
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs text-[#98A2B3] sm:col-span-2">
                  Voucher code
                  <input
                    value={vCode}
                    onChange={(e) => setVCode(e.target.value.toUpperCase())}
                    placeholder="EXLT-XXXX-XXXX-XXXX"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs uppercase text-[#F1F3F5]"
                  />
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Reward type
                  <select
                    value={vType}
                    onChange={(e) => setVType(e.target.value as 'wallet' | 'points' | 'both')}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                  >
                    <option value="both">Wallet KSh + Points</option>
                    <option value="wallet">Wallet KSh only</option>
                    <option value="points">Points only</option>
                  </select>
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Max redemptions
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    value={vMaxUses}
                    onChange={(e) => setVMaxUses(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                  />
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Wallet credit (KSh)
                  <input
                    type="number"
                    min="0"
                    max="64500"
                    step="50"
                    value={vUsd}
                    onChange={(e) => setVUsd(e.target.value)}
                    disabled={vType === 'points'}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5] disabled:opacity-40"
                  />
                </label>

                <label className="text-xs text-[#98A2B3]">
                  EXALT Points
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    value={vPoints}
                    onChange={(e) => setVPoints(e.target.value)}
                    disabled={vType === 'wallet'}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5] disabled:opacity-40"
                  />
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Expires (optional)
                  <input
                    type="date"
                    value={vExpires}
                    onChange={(e) => setVExpires(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                  />
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Card message (optional)
                  <input
                    value={vNote}
                    onChange={(e) => setVNote(e.target.value)}
                    placeholder="Launch celebration drop"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                  />
                </label>
              </div>

              <div>
                <p className="text-xs text-[#98A2B3]">Card theme</p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(Object.keys(VOUCHER_THEMES) as VoucherCardTheme[]).map((themeKey) => {
                    const t = VOUCHER_THEMES[themeKey];
                    const selected = vTheme === themeKey;
                    return (
                      <button
                        type="button"
                        key={themeKey}
                        onClick={() => setVTheme(themeKey)}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-white/10 text-[#F1F3F5]'
                            : 'border-white/10 bg-[#090B0E] text-[#98A2B3] hover:text-[#F1F3F5]'
                        }`}
                        style={selected ? { borderColor: t.accentHex } : undefined}
                      >
                        <span
                          className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
                          style={{ backgroundColor: t.accentHex }}
                        />
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
              >
                <Plus className="h-4 w-4" />
                <span>Create & save voucher</span>
              </button>
            </form>

            {/* Live Voucher Card Preview */}
            <div className="space-y-3 lg:col-span-6">
              <p className="text-xs font-medium text-[#98A2B3]">Live shareable card preview (exports as 1200×680 PNG)</p>
              <VoucherCard
                code={vCode}
                rewardType={vType}
                walletAmountUsd={kshToUsd(Number(vUsd) || 0)}
                pointsAmount={Number(vPoints) || 0}
                maxUses={Math.max(1, Number(vMaxUses) || 1)}
                usedCount={0}
                expiresAt={vExpires || undefined}
                note={vNote || undefined}
                theme={vTheme}
                active={true}
              />
            </div>
          </div>

          <section className="space-y-3">
            <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Issued vouchers ({vouchers.length})</h2>
            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Value</th>
                    <th className="px-4 py-3 font-medium">Theme</th>
                    <th className="px-4 py-3 font-medium">Uses</th>
                    <th className="px-4 py-3 font-medium">Expires</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                  {vouchers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#667085]">
                        No vouchers created yet.
                      </td>
                    </tr>
                  ) : (
                    vouchers.map((v) => (
                      <tr key={v.code}>
                        <td className="px-4 py-3 font-mono font-medium text-[#F1F3F5]">{v.code}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {v.walletAmountUsd > 0 ? formatKsh(v.walletAmountUsd) : ''}
                          {v.walletAmountUsd > 0 && v.pointsAmount > 0 ? ' + ' : ''}
                          {v.pointsAmount > 0 ? `${v.pointsAmount.toLocaleString()} pts` : ''}
                        </td>
                        <td className="px-4 py-3 text-[#98A2B3]">{VOUCHER_THEMES[v.cardTheme || 'lime'].label}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {v.usedCount} / {v.maxUses}
                        </td>
                        <td className="px-4 py-3 text-[#98A2B3] tabular-nums">{v.expiresAt || 'Never'}</td>
                        <td className={`px-4 py-3 font-medium ${v.active ? 'text-[#B8FF2C]' : 'text-[#667085]'}`}>
                          {v.active ? 'Active' : 'Disabled'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(v)}
                              className="rounded border border-white/10 px-2 py-1 text-[11px] hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C]"
                            >
                              Card
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadVoucherCardPng({
                                  code: v.code,
                                  rewardType: v.rewardType,
                                  walletAmountUsd: v.walletAmountUsd,
                                  pointsAmount: v.pointsAmount,
                                  maxUses: v.maxUses,
                                  usedCount: v.usedCount,
                                  expiresAt: v.expiresAt,
                                  note: v.note,
                                  theme: v.cardTheme || 'lime',
                                  active: v.active,
                                })
                              }
                              className="rounded border border-white/10 p-1.5 text-[#D0D5DD] hover:bg-white/5"
                              title="Download PNG card"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(v.code);
                                setNotice(`Copied ${v.code}.`);
                              }}
                              className="rounded border border-white/10 p-1.5 text-[#D0D5DD] hover:bg-white/5"
                              title="Copy code"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await toggleVoucherActive(user.uid, v.code, !v.active);
                                await refreshAll();
                              }}
                              className="rounded border border-white/10 px-2 py-1 text-[11px] hover:bg-white/5"
                            >
                              {v.active ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteVoucher(user.uid, v.code);
                                await refreshAll();
                              }}
                              className="rounded border border-white/10 p-1.5 text-red-400 hover:bg-white/5"
                              title="Delete voucher"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ---------------- NEWS & MEDIA TAB ---------------- */}
      {tab === 'news' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form onSubmit={handleCreateNews} className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-6 lg:col-span-7">
              <div>
                <p className="text-xs font-medium text-[#B8FF2C]">Storefront & Community Feed</p>
                <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Post News, Media & Sale Spotlights</h2>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs text-[#98A2B3]">
                  Post category
                  <select
                    value={newsCategory}
                    onChange={(e) => setNewsCategory(e.target.value as AnnouncementCategory)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                  >
                    <option value="news">News</option>
                    <option value="media">Media Showcase</option>
                    <option value="sale">Sale / Deal Announcement</option>
                    <option value="update">Launcher / Platform Update</option>
                  </select>
                </label>

                <label className="text-xs text-[#98A2B3]">
                  Media attachment
                  <select
                    value={newsMediaType}
                    onChange={(e) => setNewsMediaType(e.target.value as AnnouncementMediaType)}
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                  >
                    <option value="none">Text only</option>
                    <option value="image">Image URL</option>
                    <option value="video">Video URL (YouTube, Vimeo, MP4)</option>
                  </select>
                </label>
              </div>

              <input
                value={newsTitle}
                onChange={(e) => setNewsTitle(e.target.value)}
                placeholder="Headline (e.g. Weekend Indie Sale — Save up to 60%)"
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2.5 text-sm text-[#F1F3F5]"
              />

              <textarea
                value={newsBody}
                onChange={(e) => setNewsBody(e.target.value)}
                rows={4}
                placeholder="Write the full announcement, trailer notes, patch summary, or sale details..."
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2.5 text-sm text-[#F1F3F5]"
              />

              {newsMediaType !== 'none' && (
                <div className="flex gap-2">
                  <input
                    value={newsMediaUrl}
                    onChange={(e) => setNewsMediaUrl(e.target.value)}
                    placeholder={
                      newsMediaType === 'image'
                        ? 'https://example.com/banner.jpg or upload →'
                        : 'https://www.youtube.com/watch?v=... or upload MP4 →'
                    }
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                  />
                  <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                    {upMediaBusy === 'news' ? 'Uploading...' : 'Upload'}
                    <input
                      type="file"
                      accept={
                        newsMediaType === 'image'
                          ? 'image/png,image/jpeg,image/webp,image/gif'
                          : 'video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg,.m4v'
                      }
                      onChange={(e) => void handleAdminMediaUpload(e, 'news')}
                      disabled={upMediaBusy !== null}
                      className="hidden"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={newsCtaLabel}
                  onChange={(e) => setNewsCtaLabel(e.target.value)}
                  placeholder="Optional button text (e.g. Watch trailer)"
                  className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
                />
                <input
                  value={newsCtaUrl}
                  onChange={(e) => setNewsCtaUrl(e.target.value)}
                  placeholder="Optional button URL (https://...)"
                  className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-[#D0D5DD]">
                  <input
                    type="checkbox"
                    checked={newsPinned}
                    onChange={(e) => setNewsPinned(e.target.checked)}
                    className="accent-[#B8FF2C]"
                  />
                  <span>Pin to top of News feed</span>
                </label>

                <button
                  type="submit"
                  className="rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                >
                  Publish post
                </button>
              </div>
            </form>

            {/* Live Post Preview */}
            <div className="space-y-3 lg:col-span-5">
              <p className="text-xs font-medium text-[#98A2B3]">Live post preview</p>
              <article className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111419]">
                {newsMediaType === 'image' && isSafeHttpUrl(newsMediaUrl) && (
                  <img
                    src={newsMediaUrl}
                    alt={newsTitle || 'News preview'}
                    referrerPolicy="no-referrer"
                    className="aspect-video w-full object-cover bg-[#090B0E]"
                  />
                )}
                {newsMediaType === 'video' && liveVideoPreview && (
                  liveVideoPreview.kind === 'iframe' ? (
                    <iframe
                      src={liveVideoPreview.src}
                      title="Video preview"
                      className="aspect-video w-full bg-black"
                      allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : (
                    <video src={liveVideoPreview.src} controls className="aspect-video w-full bg-black" />
                  )
                )}
                <div className="space-y-2 p-5">
                  <p className="text-xs text-[#98A2B3]">
                    <span className="capitalize text-[#B8FF2C]">{newsCategory}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{newsPinned ? 'Pinned · ' : ''}Just now</span>
                  </p>
                  <h3 className="font-display text-2xl font-bold text-[#F1F3F5]">
                    {newsTitle.trim() || 'Your headline appears here'}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#98A2B3]">
                    {newsBody.trim() || 'Add your announcement details, patch notes, media showcase, or promotional event description.'}
                  </p>
                  {newsCtaLabel.trim() && (
                    <span className="mt-2 inline-block rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F1F3F5]">
                      {newsCtaLabel.trim()}
                    </span>
                  )}
                </div>
              </article>
            </div>
          </div>

          <section className="space-y-3">
            <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Published posts ({announcements.length})</h2>
            {announcements.length === 0 ? (
              <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-8 text-center text-xs text-[#667085]">
                No news or media posts yet. Publish your first update above.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {announcements.map((a) => (
                  <article key={a.id} className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                    <div className="space-y-1.5">
                      <p className="text-xs text-[#98A2B3]">
                        <span className="capitalize text-[#B8FF2C]">{a.category || 'news'}</span>
                        {a.pinned && <span> · Pinned</span>}
                        {a.mediaType && a.mediaType !== 'none' && <span> · {a.mediaType}</span>}
                        {a.createdAt && <span> · {formatShortDate(a.createdAt)}</span>}
                      </p>
                      <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">{a.title}</h3>
                      <p className="line-clamp-2 text-xs text-[#98A2B3]">{a.body}</p>
                    </div>
                    <div className="flex items-center gap-2 border-t border-white/[0.06] pt-3">
                      <button
                        onClick={async () => {
                          await toggleAnnouncementPinned(user.uid, a.id, !a.pinned);
                          await refreshAll();
                          await onCatalogChanged();
                        }}
                        className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] ${
                          a.pinned
                            ? 'border-[#B8FF2C]/40 bg-[#B8FF2C]/10 text-[#B8FF2C]'
                            : 'border-white/10 text-[#D0D5DD] hover:bg-white/5'
                        }`}
                      >
                        <Pin className="h-3 w-3" />
                        <span>{a.pinned ? 'Unpin' : 'Pin'}</span>
                      </button>
                      <button
                        onClick={async () => {
                          await deleteAnnouncement(user.uid, a.id);
                          await refreshAll();
                          await onCatalogChanged();
                        }}
                        className="ml-auto inline-flex items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-[11px] text-red-400 hover:bg-white/5"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ---------------- SALES & DEALS TAB ---------------- */}
      {tab === 'sales' && (
        <div className="space-y-8">
          <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
            <div>
              <p className="text-xs font-medium text-[#B8FF2C]">Discount Campaigns</p>
              <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Promo Codes ({promotions.length})</h2>
            </div>

            <form onSubmit={handleCreatePromo} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="Code (e.g. LAUNCH25)"
                className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs uppercase text-[#F1F3F5]"
              />
              <input
                type="number"
                min="1"
                max="95"
                value={promoPercent}
                onChange={(e) => setPromoPercent(e.target.value)}
                placeholder="% Off"
                className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-xs text-[#F1F3F5]"
              />
              <input
                value={promoLabel}
                onChange={(e) => setPromoLabel(e.target.value)}
                placeholder="Campaign name (optional)"
                className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              />
              <input
                type="date"
                value={promoExpires}
                onChange={(e) => setPromoExpires(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
              >
                Create promo
              </button>
            </form>

            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#090B0E]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Discount</th>
                    <th className="px-4 py-3 font-medium">Campaign</th>
                    <th className="px-4 py-3 font-medium">Expires</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                  {promotions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-[#667085]">
                        No promo codes created yet.
                      </td>
                    </tr>
                  ) : (
                    promotions.map((p) => (
                      <tr key={p.code}>
                        <td className="px-4 py-3 font-mono font-medium text-[#F1F3F5]">{p.code}</td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#B8FF2C]">{p.discountPercent}% off</td>
                        <td className="px-4 py-3 text-[#98A2B3]">{p.label || 'Storefront promo'}</td>
                        <td className="px-4 py-3 tabular-nums text-[#98A2B3]">{p.expiresAt || 'Never'}</td>
                        <td className={`px-4 py-3 font-medium ${p.active ? 'text-[#B8FF2C]' : 'text-[#667085]'}`}>
                          {p.active ? 'Active' : 'Paused'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            <button
                              onClick={() => {
                                void navigator.clipboard?.writeText(p.code);
                                setNotice(`Copied promo ${p.code}.`);
                              }}
                              className="rounded border border-white/10 p-1.5 hover:bg-white/5"
                              title="Copy code"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={async () => {
                                await togglePromotionActive(user.uid, p.code, !p.active);
                                await refreshAll();
                                await onCatalogChanged();
                              }}
                              className="rounded border border-white/10 px-2 py-1 text-[11px] hover:bg-white/5"
                            >
                              {p.active ? 'Pause' : 'Activate'}
                            </button>
                            <button
                              onClick={async () => {
                                await deletePromotion(user.uid, p.code);
                                await refreshAll();
                                await onCatalogChanged();
                              }}
                              className="rounded border border-white/10 p-1.5 text-red-400 hover:bg-white/5"
                              title="Delete promo"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Release Pricing & Flash Sales</h2>
              <p className="text-xs text-[#98A2B3]">
                Set a base KSh price and discount percentage on any uploaded game or .exe app.
              </p>
            </div>
            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                    <th className="px-4 py-3 font-medium">Release</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Base KSh</th>
                    <th className="px-4 py-3 font-medium">Discount %</th>
                    <th className="px-4 py-3 font-medium">Final price</th>
                    <th className="px-4 py-3 text-right font-medium">Save</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                  {games.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#667085]">
                        No games or .exe apps uploaded yet.
                      </td>
                    </tr>
                  ) : (
                    games.map((g) => {
                      const draft = priceDrafts[g.id] || {
                        price: String(usdToKsh(g.priceUsd || 0)),
                        discount: String(g.discountPercent || 0),
                      };
                      const base = Number(draft.price) || 0;
                      const disc = Math.max(0, Math.min(100, Number(draft.discount) || 0));
                      const finalPriceKsh = Math.round(base * (1 - disc / 100));
                      return (
                        <tr key={g.id}>
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#F1F3F5]">{g.title}</p>
                            <p className="text-[11px] text-[#667085]">{g.developerName}</p>
                          </td>
                          <td className="px-4 py-3 text-[#98A2B3]">{g.approvalStatus}</td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min="0"
                              max="38500"
                              step="50"
                              value={draft.price}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({
                                  ...prev,
                                  [g.id]: { ...draft, price: e.target.value },
                                }))
                              }
                              className="w-24 rounded border border-white/10 bg-[#090B0E] px-2 py-1 font-mono text-xs text-[#F1F3F5]"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              value={draft.discount}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({
                                  ...prev,
                                  [g.id]: { ...draft, discount: e.target.value },
                                }))
                              }
                              className="w-20 rounded border border-white/10 bg-[#090B0E] px-2 py-1 font-mono text-xs text-[#F1F3F5]"
                            />
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-[#B8FF2C]">
                            {finalPriceKsh <= 0 ? 'Free' : `KSh ${finalPriceKsh.toLocaleString('en-KE')}`}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => void handleSaveGamePricing(g.id)}
                              className="rounded-lg bg-white/10 px-3 py-1.5 text-[11px] font-medium text-[#F1F3F5] hover:bg-[#B8FF2C] hover:text-[#090B0E]"
                            >
                              Update
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ---------------- CATALOG & SAFETY TAB ---------------- */}
      {tab === 'catalog' && (
        <div className="space-y-8">
          {/* Pending Game Submissions Queue */}
          <section className="space-y-3 rounded-2xl border border-[#B8FF2C]/25 bg-[#111419] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#B8FF2C]">Review Queue</p>
                <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                  Pending Game Submissions ({pendingGamesList.length})
                </h2>
              </div>
              <span className="text-xs text-[#98A2B3]">
                Developer uploads arrive here before publishing live.
              </span>
            </div>
            {pendingGamesList.length === 0 ? (
              <p className="py-3 text-xs text-[#667085]">All submitted games have been reviewed.</p>
            ) : (
              <div className="divide-y divide-white/[0.06] text-xs">
                {pendingGamesList.map((g) => {
                  const busy = actionBusyId === `game:${g.id}`;
                  const confirming = confirmDeleteKey === `game:${g.id}`;
                  return (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="font-medium text-[#F1F3F5]">{g.title}</p>
                        <p className="text-[#98A2B3]">
                          {g.developerName} · {g.releaseKind === 'app' ? 'App (.exe)' : 'Game'} ·{' '}
                          {g.priceUsd > 0 ? formatKsh(g.priceUsd) : 'Free'} · v{g.version}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          disabled={busy}
                          onClick={() => void handleGameDecision(g, 'approved', false)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#B8FF2C] px-3 py-1.5 font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{busy ? 'Publishing...' : 'Approve & Publish'}</span>
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void handleGameDecision(g, 'rejected', false)}
                          className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-3 py-1.5 text-[#D0D5DD] hover:text-amber-300 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void handleDeleteGame(g)}
                          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 disabled:opacity-50 ${
                            confirming ? 'bg-red-500 font-semibold text-white' : 'bg-white/5 text-red-400 hover:bg-red-500/15'
                          }`}
                          title="Delete game submission"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{confirming ? 'Confirm delete?' : 'Delete'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                Store Catalog Control ({filteredGames.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
                  <input
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder="Search games or apps..."
                    className="w-52 rounded-lg border border-white/10 bg-[#111419] py-1.5 pl-8 pr-3 text-xs text-[#F1F3F5]"
                  />
                </div>
                <select
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value as typeof catFilter)}
                  className="rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]"
                >
                  <option value="all">All statuses</option>
                  <option value="approved">Approved</option>
                  <option value="pending">Pending review</option>
                  <option value="featured">Featured only</option>
                  <option value="rejected">Rejected</option>
                  <option value="suspended">Suspended</option>
                </select>
                <button
                  onClick={() => setTab('publish')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#B8FF2C] px-3 py-1.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Upload new</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                    <th className="px-4 py-3 font-medium">Title</th>
                    <th className="px-4 py-3 font-medium">Developer</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Price</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                  {filteredGames.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-[#667085]">
                        No matching releases found.
                      </td>
                    </tr>
                  ) : (
                    filteredGames.map((g) => {
                      const busy = actionBusyId === `game:${g.id}`;
                      const confirming = confirmDeleteKey === `game:${g.id}`;
                      return (
                        <tr key={g.id}>
                          <td className="px-4 py-3 font-medium text-[#F1F3F5]">
                            {g.title}
                            {g.featured && <span className="ml-1.5 text-[11px] text-[#B8FF2C]">Featured</span>}
                          </td>
                          <td className="px-4 py-3">{g.developerName}</td>
                          <td className="px-4 py-3 text-[#98A2B3]">{g.releaseKind === 'app' ? 'App (.exe)' : 'Game'}</td>
                          <td className="px-4 py-3 font-mono tabular-nums">
                            {g.priceUsd > 0 ? formatKsh(g.priceUsd) : 'Free'}
                            {g.discountPercent > 0 ? ` (-${g.discountPercent}%)` : ''}
                          </td>
                          <td
                            className={`px-4 py-3 font-medium ${
                              g.approvalStatus === 'approved'
                                ? 'text-[#B8FF2C]'
                                : g.approvalStatus === 'pending'
                                  ? 'text-amber-300'
                                  : 'text-[#98A2B3]'
                            }`}
                          >
                            {g.approvalStatus}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-1.5">
                              {g.approvalStatus !== 'approved' && (
                                <button
                                  disabled={busy}
                                  onClick={() => void handleGameDecision(g, 'approved', g.featured)}
                                  className="rounded border border-white/10 p-1.5 text-[#B8FF2C] hover:bg-white/5 disabled:opacity-50"
                                  title="Approve & publish"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void handleGameDecision(
                                    g,
                                    g.approvalStatus,
                                    !g.featured,
                                    !g.featured
                                      ? `Marked "${g.title}" as featured.`
                                      : `Removed "${g.title}" from featured.`
                                  )
                                }
                                className="rounded border border-white/10 p-1.5 text-[#D0D5DD] hover:bg-white/5 disabled:opacity-50"
                                title="Toggle featured"
                              >
                                <Star className={`h-3.5 w-3.5 ${g.featured ? 'fill-[#B8FF2C] text-[#B8FF2C]' : ''}`} />
                              </button>
                              {g.approvalStatus !== 'rejected' && (
                                <button
                                  disabled={busy}
                                  onClick={() => void handleGameDecision(g, 'rejected', false)}
                                  className="rounded border border-white/10 p-1.5 text-amber-400 hover:bg-white/5 disabled:opacity-50"
                                  title="Reject"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {g.approvalStatus !== 'suspended' && (
                                <button
                                  disabled={busy}
                                  onClick={() => void handleGameDecision(g, 'suspended', false)}
                                  className="rounded border border-white/10 p-1.5 text-orange-400 hover:bg-white/5 disabled:opacity-50"
                                  title="Suspend"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                disabled={busy}
                                onClick={() => void handleDeleteGame(g)}
                                className={`rounded border px-2 py-1.5 disabled:opacity-50 ${
                                  confirming
                                    ? 'border-red-500 bg-red-500 text-[11px] font-semibold text-white'
                                    : 'border-white/10 text-red-400 hover:bg-red-500/15'
                                }`}
                                title="Delete listing"
                              >
                                {confirming ? 'Confirm?' : <Trash2 className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="space-y-4">
              <div className="space-y-2 rounded-xl border border-[#B8FF2C]/25 bg-[#111419] p-4 text-xs">
                <h2 className="font-display text-xl font-semibold text-[#F1F3F5]">
                  Pending Studio Applications ({pendingDevelopers.length})
                </h2>
                {pendingDevelopers.length === 0 ? (
                  <p className="py-3 text-[#667085]">No studios waiting for approval.</p>
                ) : (
                  pendingDevelopers.map((d) => {
                    const busy = actionBusyId === `dev:${d.id}`;
                    const confirming = confirmDeleteKey === `dev:${d.id}`;
                    return (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                        <div className="min-w-0">
                          <p className="font-medium text-[#F1F3F5]">{d.studioName}</p>
                          <p className="text-[#98A2B3]">{d.country} · pending</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            disabled={busy}
                            onClick={() => void handleDeveloperDecision(d, 'approved')}
                            className="rounded bg-[#B8FF2C] px-2.5 py-1 font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                          >
                            {busy ? 'Saving...' : 'Approve'}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => void handleDeveloperDecision(d, 'rejected')}
                            className="rounded bg-white/10 px-2.5 py-1 text-[#D0D5DD] hover:text-amber-300 disabled:opacity-50"
                          >
                            Reject
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => void handleDeleteDeveloper(d)}
                            className={`rounded px-2 py-1 disabled:opacity-50 ${
                              confirming ? 'bg-red-500 font-semibold text-white' : 'bg-white/5 text-red-400 hover:bg-red-500/15'
                            }`}
                            title="Delete studio"
                          >
                            {confirming ? 'Confirm?' : <Trash2 className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#111419] p-4 text-xs">
                <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">
                  All Reviewed Studios ({reviewedDevelopers.length})
                </h3>
                {reviewedDevelopers.length === 0 ? (
                  <p className="py-3 text-[#667085]">No approved or rejected studios yet.</p>
                ) : (
                  reviewedDevelopers.map((d) => {
                    const busy = actionBusyId === `dev:${d.id}`;
                    const confirming = confirmDeleteKey === `dev:${d.id}`;
                    return (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                        <div className="min-w-0">
                          <p className="font-medium text-[#F1F3F5]">{d.studioName}</p>
                          <p className={d.status === 'approved' ? 'text-[#B8FF2C]' : 'text-[#98A2B3]'}>
                            {d.country} · {d.status}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {d.status !== 'approved' && (
                            <button
                              disabled={busy}
                              onClick={() => void handleDeveloperDecision(d, 'approved')}
                              className="rounded bg-[#B8FF2C]/15 px-2.5 py-1 text-[#B8FF2C] hover:bg-[#B8FF2C]/25 disabled:opacity-50"
                            >
                              Approve
                            </button>
                          )}
                          {d.status !== 'rejected' && (
                            <button
                              disabled={busy}
                              onClick={() => void handleDeveloperDecision(d, 'rejected')}
                              className="rounded bg-white/5 px-2.5 py-1 text-[#98A2B3] hover:text-amber-300 disabled:opacity-50"
                            >
                              Revoke
                            </button>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => void handleDeleteDeveloper(d)}
                            className={`rounded px-2 py-1 disabled:opacity-50 ${
                              confirming ? 'bg-red-500 font-semibold text-white' : 'bg-white/5 text-red-400 hover:bg-red-500/15'
                            }`}
                            title="Delete studio"
                          >
                            {confirming ? 'Confirm?' : <Trash2 className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Moderation reports</h2>
              <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#111419] p-4 text-xs">
                {reports.length === 0 ? (
                  <p className="py-4 text-center text-[#667085]">No reports submitted.</p>
                ) : (
                  reports.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2 last:border-0">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#F1F3F5]">{r.reason}</p>
                        <p className="text-[#98A2B3]">
                          {r.targetType}:{r.targetId} · {r.status}
                        </p>
                      </div>
                      <button
                        onClick={async () => {
                          await updateReportStatus(user.uid, r.id, 'resolved');
                          await refreshAll();
                        }}
                        className="shrink-0 rounded bg-white/10 px-2.5 py-1 text-[#F1F3F5] hover:bg-white/20"
                      >
                        Resolve
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Shareable Voucher Card Modal */}
      {previewVoucher && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl space-y-4 rounded-2xl border border-white/15 bg-[#111419] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold text-[#F1F3F5]">Share Voucher Card</h3>
              <button
                onClick={() => setPreviewVoucher(null)}
                className="rounded-lg p-1.5 text-[#98A2B3] hover:bg-white/5 hover:text-[#F1F3F5]"
                aria-label="Close card preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <VoucherCard
              code={previewVoucher.code}
              rewardType={previewVoucher.rewardType}
              walletAmountUsd={previewVoucher.walletAmountUsd}
              pointsAmount={previewVoucher.pointsAmount}
              maxUses={previewVoucher.maxUses}
              usedCount={previewVoucher.usedCount}
              expiresAt={previewVoucher.expiresAt}
              note={previewVoucher.note}
              theme={previewVoucher.cardTheme || 'lime'}
              active={previewVoucher.active}
            />
          </div>
        </div>
      )}
    </div>
  );
}
