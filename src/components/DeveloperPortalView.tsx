import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Link2, Upload, ShieldCheck, Coins, Clock, RefreshCw, Bell, Cpu, FileUp, Image as ImageIcon, Film } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  DEVELOPER_COINS_PER_USD,
  DEVELOPER_REVENUE_SHARE_PERCENT,
  KSH_PER_USD,
  MAX_UPLOAD_SIZE_MB,
  formatKsh,
  kshToUsd,
} from '../../shared/types.ts';
import type {
  DeveloperCoinEventRecord,
  DeveloperStudioRecord,
  DeveloperWalletRecord,
  DistributionType,
  DownloadMethod,
  GameGenre,
  GameRecord,
  LinkVerificationResult,
  SystemSpecs,
} from '../../shared/types.ts';
import {
  fetchDeveloperCoinEvents,
  fetchDeveloperGames,
  fetchDeveloperWallet,
  fetchMyDeveloperStudio,
  registerDeveloperStudio,
  sendDeveloperAnnouncementNotification,
  submitGameListing,
  unlockAchievement,
} from '../lib/store.ts';
import { exaltApiUrl } from '../lib/api.ts';
import { formatShortDate, getVideoEmbedUrl, isSafeHttpUrl, normalizeMediaUrl } from '../lib/media.ts';

interface DeveloperPortalViewProps {
  user: User | null;
  isAdmin: boolean;
  onRequireSignIn: () => void;
  onCatalogChanged: () => Promise<void>;
}

const GENRES: GameGenre[] = ['Action', 'Racing', 'RPG', 'Strategy', 'Stealth', 'Shooter', 'Adventure', 'Indie', 'App', 'Tools'];

export function DeveloperPortalView({ user, isAdmin, onRequireSignIn, onCatalogChanged }: DeveloperPortalViewProps) {
  const [studio, setStudio] = useState<DeveloperStudioRecord | null>(null);
  const [myGames, setMyGames] = useState<GameRecord[]>([]);
  const [devWallet, setDevWallet] = useState<DeveloperWalletRecord>({
    developerUid: user?.uid || '',
    coinsBalance: 0,
    lifetimeCoinsEarned: 0,
    totalSalesCount: 0,
    grossRevenueUsd: 0,
  });
  const [coinEvents, setCoinEvents] = useState<DeveloperCoinEventRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [studioName, setStudioName] = useState('');
  const [country, setCountry] = useState('Kenya');
  const [website, setWebsite] = useState('');
  const [bio, setBio] = useState('');
  const [studioMsg, setStudioMsg] = useState('');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [genre, setGenre] = useState<GameGenre>('Indie');
  const [releaseKind, setReleaseKind] = useState<'game' | 'app'>('game');
  const [fileFormat, setFileFormat] = useState('.exe');
  const [regionOrigin, setRegionOrigin] = useState('Nairobi, Kenya');
  const [isAfrican, setIsAfrican] = useState(true);
  const [distributionType, setDistributionType] = useState<DistributionType>('free');
  const [priceKsh, setPriceKsh] = useState('0');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [coverImage, setCoverImage] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [trailerUrl, setTrailerUrl] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState<'cover' | 'logo' | 'trailer' | null>(null);
  const [mediaStatus, setMediaStatus] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [fileSizeMb, setFileSizeMb] = useState('250');
  const [downloadMethod, setDownloadMethod] = useState<DownloadMethod>('upload');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [checksumSha256, setChecksumSha256] = useState('');
  const [supportedWin, setSupportedWin] = useState(true);
  const [supportedLinux, setSupportedLinux] = useState(false);
  const [launcherOnly, setLauncherOnly] = useState(true);

  const [minSpecs, setMinSpecs] = useState<SystemSpecs>({ os: 'Windows 10 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
  const [recSpecs, setRecSpecs] = useState<SystemSpecs>({ os: 'Windows 11 64-bit', cpu: '', ram: '', gpu: '', storage: '' });

  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');

  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifGameId, setNotifGameId] = useState('');
  const [notifSending, setNotifSending] = useState(false);
  const [notifStatus, setNotifStatus] = useState('');

  const [verifying, setVerifying] = useState(false);
  const [linkResult, setLinkResult] = useState<LinkVerificationResult | null>(null);
  const [submitMsg, setSubmitMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function loadDevData() {
    if (!user) return;
    setLoading(true);
    try {
      const [s, g, w, ev] = await Promise.all([
        fetchMyDeveloperStudio(user.uid),
        fetchDeveloperGames(user.uid),
        fetchDeveloperWallet(user.uid),
        fetchDeveloperCoinEvents(user.uid),
      ]);
      setStudio(s);
      setMyGames(g);
      setDevWallet(w);
      setCoinEvents(ev);
    } catch {
      // Handled gracefully
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDevData();
  }, [user?.uid]);

  async function handleRegisterStudio(e: React.FormEvent) {
    e.preventDefault();
    setStudioMsg('');
    if (!user) return onRequireSignIn();
    if (studioName.trim().length < 2) {
      setStudioMsg('Enter a studio name (at least 2 characters).');
      return;
    }
    try {
      await registerDeveloperStudio(user, studioName, country, website, bio);
      setStudioMsg('Studio application submitted. Pending admin approval.');
      await loadDevData();
    } catch (err) {
      setStudioMsg(err instanceof Error ? err.message : 'Unable to register studio.');
    }
  }

  async function handleVerifyLink() {
    setLinkResult(null);
    if (!downloadUrl.trim()) return;
    setVerifying(true);
    try {
      const resp = await fetch(exaltApiUrl('/api/verify-link'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: downloadUrl.trim() }),
      });
      const data = await resp.json();
      setLinkResult(data);
    } catch {
      setLinkResult({
        valid: false,
        isDirectPackage: false,
        classification: 'unreachable',
        finalUrl: downloadUrl.trim(),
        host: '',
        reason: 'Could not reach verification endpoint.',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setVerifying(false);
    }
  }

  async function handlePackageFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadStatus('');
    if (!user) return onRequireSignIn();
    if (!user.emailVerified) {
      setUploadStatus('Verify your email address before uploading build files.');
      return;
    }
    const maxBytes = MAX_UPLOAD_SIZE_MB * 1024 * 1024;
    if (file.size > maxBytes) {
      setUploadStatus(`File exceeds the 4 GB maximum limit (${MAX_UPLOAD_SIZE_MB} MB). Use Method B external link instead.`);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!['.exe', '.zip', '.msi', '.7z', '.tgz', '.gz'].some((ext) => lower.endsWith(ext))) {
      setUploadStatus('Only .exe, .zip, .msi, .7z, .tgz, or .gz build files are allowed.');
      return;
    }

    setUploadingFile(true);
    setUploadProgress(0);
    try {
      const idToken = await user.getIdToken();
      const result = await new Promise<{
        uploadId: string;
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
          if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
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
        xhr.onerror = () => reject(new Error('Network error while uploading build.'));
        xhr.send(file);
      });

      setDownloadMethod('upload');
      setDownloadUrl(`${window.location.origin}${result.downloadPath}`);
      setFileFormat(result.fileFormat || '.exe');
      setFileSizeMb(String(Math.max(0.1, result.fileSizeMb)));
      setChecksumSha256(result.sha256);
      setLauncherOnly(true);
      setUploadProgress(100);
      setUploadStatus(`Uploaded ${result.fileName} (${result.fileSizeMb} MB). SHA-256 verified and locked to EXALT Launcher.`);
    } catch (err) {
      setUploadStatus(err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  }

  async function handleMediaUpload(e: React.ChangeEvent<HTMLInputElement>, target: 'cover' | 'logo' | 'trailer') {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaStatus('');
    if (!user) return onRequireSignIn();
    if (!user.emailVerified) {
      setMediaStatus('Verify your email address before uploading media.');
      e.target.value = '';
      return;
    }
    const isTrailer = target === 'trailer';
    const maxBytes = isTrailer ? 45 * 1024 * 1024 : 10 * 1024 * 1024;
    if (file.size > maxBytes) {
      setMediaStatus(
        isTrailer
          ? 'Short trailer must be 45 MB or smaller. Paste a YouTube link for longer videos.'
          : 'Image must be 10 MB or smaller (PNG, JPG, WEBP, or GIF).'
      );
      e.target.value = '';
      return;
    }
    setUploadingMedia(target);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch(exaltApiUrl(isTrailer ? '/api/uploads/trailer' : '/api/uploads/image'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-File-Name': file.name,
          'Content-Type': file.type || (isTrailer ? 'video/mp4' : 'image/png'),
        },
        body: file,
      });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || `Upload failed (HTTP ${resp.status}).`);
      }
      if (target === 'cover') setCoverImage(data.url);
      else if (target === 'logo') setLogoUrl(data.url);
      else setTrailerUrl(data.url);
      setMediaStatus(
        target === 'cover'
          ? 'Cover image uploaded to EXALT Server.'
          : target === 'logo'
            ? 'Logo uploaded to EXALT Server.'
            : 'Short trailer uploaded and ready for inline playback.'
      );
    } catch (err) {
      setMediaStatus(err instanceof Error ? err.message : 'Unable to upload media.');
    } finally {
      setUploadingMedia(null);
      e.target.value = '';
    }
  }

  async function handleSendDevNotification(e: React.FormEvent) {
    e.preventDefault();
    setNotifStatus('');
    if (!user) return onRequireSignIn();
    if (!isAdmin && studio?.status !== 'approved') {
      setNotifStatus('Only approved developer studios can broadcast player notifications.');
      return;
    }
    if (notifTitle.trim().length < 3 || notifBody.trim().length < 5) {
      setNotifStatus('Enter a headline (3+ chars) and update message (5+ chars).');
      return;
    }
    setNotifSending(true);
    try {
      const sent = await sendDeveloperAnnouncementNotification(
        user,
        studio?.studioName || user.displayName || 'Verified Studio',
        notifTitle.trim(),
        notifBody.trim(),
        notifGameId || undefined
      );
      setNotifTitle('');
      setNotifBody('');
      setNotifGameId('');
      setNotifStatus(`Update notification delivered to ${sent} player${sent === 1 ? '' : 's'}.`);
    } catch (err) {
      setNotifStatus(err instanceof Error ? err.message : 'Unable to send notification.');
    } finally {
      setNotifSending(false);
    }
  }

  async function handleSubmitGame(e: React.FormEvent) {
    e.preventDefault();
    setSubmitMsg('');
    if (!user) return onRequireSignIn();
    if (!user.emailVerified) {
      setSubmitMsg('Verify your email address before submitting a game.');
      return;
    }
    if (!isAdmin && studio?.status !== 'approved') {
      setSubmitMsg('Your studio application must be approved by an admin before you can submit releases.');
      return;
    }
    if (title.trim().length < 2 || summary.trim().length < 10 || description.trim().length < 20) {
      setSubmitMsg('Provide a title (2+ chars), summary (10+ chars), and description (20+ chars).');
      return;
    }
    if (downloadMethod === 'external' && linkResult?.classification === 'webpage') {
      setSubmitMsg('Ordinary webpages (text/html) cannot be submitted as installable packages. Provide a direct download URL.');
      return;
    }
    if (downloadMethod === 'upload' && Number(fileSizeMb) > MAX_UPLOAD_SIZE_MB) {
      setSubmitMsg(`Maximum upload size is 4 GB (${MAX_UPLOAD_SIZE_MB} MB). Use Method B: External download link for larger builds.`);
      return;
    }

    const osList: string[] = [];
    if (supportedWin) osList.push('Windows 64-bit');
    if (supportedLinux) osList.push('Linux 64-bit');
    if (!osList.length) osList.push('Windows 64-bit');

    setSubmitting(true);
    try {
      const host = (() => {
        try {
          return downloadUrl.trim() ? new URL(downloadUrl.trim()).hostname : undefined;
        } catch {
          return undefined;
        }
      })();

      const cleanCover = normalizeMediaUrl(coverImage);
      const cleanLogo = normalizeMediaUrl(logoUrl);
      const cleanTrailer = normalizeMediaUrl(trailerUrl);
      const hasMin = Object.values(minSpecs).some((v) => v.trim().length > 0);
      const hasRec = Object.values(recSpecs).some((v) => v.trim().length > 0);
      const numericPriceUsd = distributionType === 'paid' ? Math.max(0.5, kshToUsd(Number(priceKsh) || 0)) : 0;

      await submitGameListing(
        user,
        {
          developerName: studio?.studioName || user.displayName || 'Independent Studio',
          title: title.trim(),
          slug: title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          summary: summary.trim(),
          description: description.trim(),
          releaseKind,
          fileFormat,
          genre,
          regionOrigin: regionOrigin.trim(),
          isAfrican,
          distributionType,
          priceUsd: numericPriceUsd,
          discountPercent: Math.max(0, Math.min(95, Number(discountPercent) || 0)),
          coverImage: cleanCover,
          bannerImage: cleanCover,
          logoUrl: cleanLogo || undefined,
          trailerUrl: cleanTrailer || undefined,
          minSpecs: hasMin ? minSpecs : undefined,
          recSpecs: hasRec ? recSpecs : undefined,
          launcherOnly,
          supportedOs: osList,
          version: version.trim() || '1.0.0',
          downloadMethod,
          downloadUrl: downloadUrl.trim() || undefined,
          downloadHost: host,
          checksumSha256: checksumSha256.trim() || undefined,
          fileSizeMb: Number(fileSizeMb) || 0,
          isDirectPackage: Boolean(linkResult?.isDirectPackage || downloadMethod === 'upload'),
          releaseDate: '2026',
        },
        isAdmin
      );

      setTitle('');
      setSummary('');
      setDescription('');
      setDownloadUrl('');
      setChecksumSha256('');
      setCoverImage('');
      setLogoUrl('');
      setTrailerUrl('');
      setMediaStatus('');
      setMinSpecs({ os: 'Windows 10 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
      setRecSpecs({ os: 'Windows 11 64-bit', cpu: '', ram: '', gpu: '', storage: '' });
      setUploadProgress(0);
      setUploadStatus('');
      setPriceKsh('0');
      setDiscountPercent('0');
      setLinkResult(null);
      setSubmitMsg(
        isAdmin
          ? 'Release published directly to the storefront.'
          : 'Game sent to admin for review and publishing. You will be notified once it is approved and live.'
      );
      await unlockAchievement(user, 'developer_launch');
      await loadDevData();
      await onCatalogChanged();
    } catch (err) {
      setSubmitMsg(err instanceof Error ? err.message : 'Unable to submit listing.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-white/[0.08] bg-[#111419] px-8 py-16 text-center">
        <h1 className="font-display text-3xl font-bold text-[#F1F3F5]">Developer Portal</h1>
        <p className="mt-2 text-sm text-[#98A2B3]">
          Register your studio and publish free PC games, demos, and early access builds via EXALT Server Upload or verified direct download links.
        </p>
        <button
          onClick={onRequireSignIn}
          className="mt-6 rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-sm font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
        >
          Sign in to open Developer Portal
        </button>
      </div>
    );
  }

  const isApprovedDeveloper = isAdmin || studio?.status === 'approved';
  const estNetKsh = Math.max(0, Number(priceKsh) || 0) * (1 - Math.max(0, Math.min(95, Number(discountPercent) || 0)) / 100);
  const estCoinsPerSale = Math.round(
    kshToUsd(estNetKsh) * DEVELOPER_COINS_PER_USD * DEVELOPER_REVENUE_SHARE_PERCENT / 100
  );

  return (
    <div className="space-y-10 pb-20">
      <div className="flex flex-col justify-between gap-3 border-b border-white/[0.08] pb-6 md:flex-row md:items-end">
        <div>
          <p className="text-xs font-medium text-[#B8FF2C]">EXALT Publishing</p>
          <h1 className="font-display mt-1 text-4xl font-bold tracking-tight text-[#F1F3F5]">Developer Portal</h1>
          <p className="mt-1 text-sm text-[#98A2B3]">
            {isApprovedDeveloper
              ? `Publish free or paid PC games & .exe apps. Earn ${DEVELOPER_REVENUE_SHARE_PERCENT}% of net wallet-sale receipts as Developer Coins.`
              : 'Apply by registering your studio. Once approved by an admin, you can publish free or paid games & .exe apps.'}
          </p>
        </div>

        <section className="rounded-xl border border-[#B8FF2C]/20 bg-[#B8FF2C]/[0.04] p-5">
          <h2 className="text-sm font-semibold text-[#F1F3F5]">Developer earnings</h2>
          <p className="mt-2 text-xs leading-relaxed text-[#98A2B3]">
            Developers receive {DEVELOPER_REVENUE_SHARE_PERCENT}% of net receipts from completed paid wallet sales.
            For wallet purchases, the share is calculated from the final price after discounts and promotions.
            Developer Coins are credited immediately as platform wallet credits and are not redeemable for cash.
            Refunds, reversals, taxes, or payment-processing charges are not automatically reconciled by the current
            wallet flow and may require manual adjustment.
          </p>
        </section>
        <div className="flex flex-wrap items-center gap-3 text-xs text-[#98A2B3]">
          {studio && (
            <span>
              Studio: <span className="font-medium text-[#F1F3F5]">{studio.studioName}</span> · Status:{' '}
              <span className={studio.status === 'approved' ? 'text-[#B8FF2C]' : studio.status === 'rejected' ? 'text-red-300' : 'text-amber-300'}>
                {studio.status}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadDevData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#F1F3F5] hover:bg-white/5 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Checking...' : 'Check status'}</span>
          </button>
        </div>
      </div>

      {/* Studio Application Gate for Non-Approved Developers */}
      {!isApprovedDeveloper && !loading && !studio && (
        <form onSubmit={handleRegisterStudio} className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
          <div>
            <p className="text-xs font-medium text-[#B8FF2C]">Step 1 · Developer Application</p>
            <h2 className="font-display mt-1 text-2xl font-semibold text-[#F1F3F5]">Register your studio</h2>
            <p className="mt-1 text-xs text-[#98A2B3]">
              Submit your studio details below. After an administrator approves your studio, the game &amp; .exe app upload form will unlock here.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <input
              value={studioName}
              onChange={(e) => setStudioName(e.target.value)}
              placeholder="Studio name"
              required
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085]"
            />
            <input
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="Country"
              required
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085]"
            />
            <input
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="Website (https://...)"
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085]"
            />
          </div>
          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            rows={2}
            placeholder="Brief studio profile and what games or Windows .exe apps you plan to publish..."
            className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085]"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[#B8FF2C]">{studioMsg}</span>
            <button
              type="submit"
              className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
            >
              Submit studio application
            </button>
          </div>
        </form>
      )}

      {!isApprovedDeveloper && !loading && studio?.status === 'pending' && (
        <section className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                Studio application pending admin approval
              </h2>
              <p className="max-w-2xl text-sm text-[#D0D5DD]">
                Your application for <strong className="text-[#F1F3F5]">{studio.studioName}</strong> ({studio.country}) has been received.
                Publishing games and Windows <code className="font-mono text-[#F1F3F5]">.exe</code> apps unlocks automatically once an administrator approves your studio.
              </p>
              <p className="pt-1 text-xs text-[#98A2B3]">
                Already approved? Click <strong className="text-[#F1F3F5]">Check status</strong> above to refresh.
              </p>
            </div>
          </div>
        </section>
      )}

      {!isApprovedDeveloper && !loading && studio?.status === 'rejected' && (
        <section className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">
                Studio application not approved
              </h2>
              <p className="max-w-2xl text-sm text-[#D0D5DD]">
                Your developer studio application for <strong className="text-[#F1F3F5]">{studio.studioName}</strong> was rejected by an administrator.
                Contact support or an admin to request a re-review before submitting games or .exe apps.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Developer Coins & Revenue Dashboard (visible to approved devs / admins) */}
      {isApprovedDeveloper && (
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-amber-400/25 bg-[#111419] p-4">
          <p className="inline-flex items-center gap-1.5 text-xs text-amber-300">
            <Coins className="h-3.5 w-3.5" />
            <span>Developer Coins</span>
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F1F3F5]">
            {devWallet.coinsBalance.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-[#667085]">
            {DEVELOPER_COINS_PER_USD} coins = KSh {KSH_PER_USD} sale value · {DEVELOPER_REVENUE_SHARE_PERCENT}% share
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
          <p className="text-xs text-[#98A2B3]">Lifetime coins earned</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F1F3F5]">
            {devWallet.lifetimeCoinsEarned.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
          <p className="text-xs text-[#98A2B3]">Total paid sales</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F1F3F5]">
            {devWallet.totalSalesCount.toLocaleString()}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
          <p className="text-xs text-[#98A2B3]">Gross sales value</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#B8FF2C]">
            {formatKsh(devWallet.grossRevenueUsd)}
          </p>
        </div>
      </section>
      )}

      {isApprovedDeveloper && (
      <form onSubmit={handleSubmitGame} className="space-y-6 rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Submit a game or .exe app</h2>
          <p className="mt-1 text-xs text-[#98A2B3]">
            Publish free or paid releases. Players can buy paid releases with their EXALT Wallet balance, and you automatically earn Developer Coins.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Release title</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="e.g. Rift Signal or AudioLab Tool"
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Type</span>
            <select
              value={releaseKind}
              onChange={(e) => {
                const next = e.target.value as 'game' | 'app';
                setReleaseKind(next);
                if (next === 'app' && genre !== 'App' && genre !== 'Tools') setGenre('App');
              }}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            >
              <option value="game">PC Game</option>
              <option value="app">Windows App / Tool (.exe)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Category / Genre</span>
            <select
              value={genre}
              onChange={(e) => setGenre(e.target.value as GameGenre)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            >
              {GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs md:col-span-3">
            <span className="text-[#98A2B3]">Short summary (10–260 chars)</span>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              required
              maxLength={260}
              placeholder="One crisp sentence explaining the core gameplay hook."
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            />
          </label>
          <label className="space-y-1 text-xs md:col-span-3">
            <span className="text-[#98A2B3]">Full description (20+ chars)</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              required
              maxLength={3000}
              placeholder="Describe features, modes, progression, and controller support..."
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Pricing / Release type</span>
            <select
              value={distributionType}
              onChange={(e) => {
                const next = e.target.value as DistributionType;
                setDistributionType(next);
                if (next !== 'paid') setPriceKsh('0');
                else if (Number(priceKsh) <= 0) setPriceKsh('500');
              }}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
            >
              <option value="free">Free release</option>
              <option value="paid">Paid release (KSh)</option>
              <option value="demo">Playable demo</option>
              <option value="early_access">Early access</option>
              <option value="free_weekend">Free weekend</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Price (KSh)</span>
            <input
              type="number"
              min="0"
              max="38500"
              step="50"
              disabled={distributionType !== 'paid'}
              value={priceKsh}
              onChange={(e) => setPriceKsh(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-sm text-[#F1F3F5] disabled:opacity-40"
            />
            {distributionType === 'paid' && Number(priceKsh) > 0 && (
              <span className="block text-[10px] text-[#667085] tabular-nums">
                Est. {DEVELOPER_REVENUE_SHARE_PERCENT}% share: ~{estCoinsPerSale.toLocaleString()} coins / sale
              </span>
            )}
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Launch discount %</span>
            <input
              type="number"
              min="0"
              max="95"
              disabled={distributionType !== 'paid'}
              value={discountPercent}
              onChange={(e) => setDiscountPercent(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-sm text-[#F1F3F5] disabled:opacity-40"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Package format</span>
            <select
              value={fileFormat}
              onChange={(e) => setFileFormat(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-sm text-[#F1F3F5]"
            >
              <option value=".exe">.exe (app/installer)</option>
              <option value=".zip">.zip (portable)</option>
              <option value=".msi">.msi (installer)</option>
              <option value=".7z">.7z (archive)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">Version</span>
            <input
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-sm text-[#F1F3F5]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[#98A2B3]">
              {downloadMethod === 'upload' ? 'Build size (MB · max 4 GB)' : 'Build size (MB)'}
            </span>
            <input
              type="number"
              min="1"
              max={downloadMethod === 'upload' ? MAX_UPLOAD_SIZE_MB : undefined}
              value={fileSizeMb}
              onChange={(e) => setFileSizeMb(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 font-mono text-sm text-[#F1F3F5]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-[#D0D5DD]">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={supportedWin} onChange={(e) => setSupportedWin(e.target.checked)} className="accent-[#B8FF2C]" />
            <span>Windows 64-bit</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={supportedLinux} onChange={(e) => setSupportedLinux(e.target.checked)} className="accent-[#B8FF2C]" />
            <span>Linux 64-bit</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isAfrican} onChange={(e) => setIsAfrican(e.target.checked)} className="accent-[#B8FF2C]" />
            <span>African studio release</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={launcherOnly} onChange={(e) => setLauncherOnly(e.target.checked)} className="accent-[#B8FF2C]" />
            <span>Launcher-only downloads (recommended)</span>
          </label>
          <input
            value={regionOrigin}
            onChange={(e) => setRegionOrigin(e.target.value)}
            placeholder="City, Country"
            className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-1.5 text-xs text-[#F1F3F5]"
          />
        </div>

        {/* System Specifications & Requirements */}
        <div className="space-y-4 border-t border-white/[0.08] pt-5">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#B8FF2C]" />
            <div>
              <h3 className="text-sm font-semibold text-[#F1F3F5]">System specifications &amp; requirements</h3>
              <p className="text-[11px] text-[#667085]">Tell players what hardware is needed to run your game or .exe app smoothly.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#090B0E] p-4">
              <p className="text-xs font-semibold text-[#D0D5DD]">Minimum specifications</p>
              <input value={minSpecs.os} onChange={(e) => setMinSpecs((p) => ({ ...p, os: e.target.value }))} placeholder="OS (e.g. Windows 10 64-bit)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={minSpecs.cpu} onChange={(e) => setMinSpecs((p) => ({ ...p, cpu: e.target.value }))} placeholder="Processor / CPU (e.g. Intel i3-8100 / Ryzen 3 1200)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={minSpecs.ram} onChange={(e) => setMinSpecs((p) => ({ ...p, ram: e.target.value }))} placeholder="Memory / RAM (e.g. 8 GB RAM)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={minSpecs.gpu} onChange={(e) => setMinSpecs((p) => ({ ...p, gpu: e.target.value }))} placeholder="Graphics / GPU (e.g. GTX 1050 / RX 560)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={minSpecs.storage} onChange={(e) => setMinSpecs((p) => ({ ...p, storage: e.target.value }))} placeholder="Storage (e.g. 2 GB available space)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
            </div>
            <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#090B0E] p-4">
              <p className="text-xs font-semibold text-[#B8FF2C]">Recommended specifications</p>
              <input value={recSpecs.os} onChange={(e) => setRecSpecs((p) => ({ ...p, os: e.target.value }))} placeholder="OS (e.g. Windows 11 64-bit)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={recSpecs.cpu} onChange={(e) => setRecSpecs((p) => ({ ...p, cpu: e.target.value }))} placeholder="Processor / CPU (e.g. Intel i5-12400 / Ryzen 5 5600)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={recSpecs.ram} onChange={(e) => setRecSpecs((p) => ({ ...p, ram: e.target.value }))} placeholder="Memory / RAM (e.g. 16 GB RAM)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={recSpecs.gpu} onChange={(e) => setRecSpecs((p) => ({ ...p, gpu: e.target.value }))} placeholder="Graphics / GPU (e.g. RTX 3060 / RX 6600)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
              <input value={recSpecs.storage} onChange={(e) => setRecSpecs((p) => ({ ...p, storage: e.target.value }))} placeholder="Storage (e.g. 4 GB SSD)" className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]" />
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t border-white/[0.08] pt-5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDownloadMethod('upload')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium ${
                downloadMethod === 'upload'
                  ? 'bg-[#B8FF2C] text-[#090B0E]'
                  : 'border border-white/10 bg-[#090B0E] text-[#98A2B3]'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>EXALT Server Upload (max 4 GB)</span>
            </button>
            <button
              type="button"
              onClick={() => setDownloadMethod('external')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium ${
                downloadMethod === 'external'
                  ? 'bg-[#B8FF2C] text-[#090B0E]'
                  : 'border border-white/10 bg-[#090B0E] text-[#98A2B3]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>External direct download link</span>
            </button>
          </div>

          {downloadMethod === 'external' ? (
            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#090B0E] p-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={downloadUrl}
                  onChange={(e) => setDownloadUrl(e.target.value)}
                  placeholder="https://github.com/studio/game/releases/download/v1.0/build-win64.zip"
                  className="flex-1 rounded-lg border border-white/10 bg-[#111419] px-3 py-2 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                />
                <button
                  type="button"
                  onClick={handleVerifyLink}
                  disabled={verifying || !downloadUrl.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#B8FF2C]" />
                  <span>{verifying ? 'Checking...' : 'Verify link'}</span>
                </button>
              </div>
              <p className="text-[11px] text-[#667085]">
                Backend HEAD verifier blocks internal/private IPs and rejects ordinary HTML webpages so only direct packages are marked installable.
              </p>

              {linkResult && (
                <div
                  className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                    linkResult.isDirectPackage
                      ? 'border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] text-[#E4E7EC]'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  {linkResult.isDirectPackage ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#B8FF2C]" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      Classification: {linkResult.classification.replace('_', ' ')}
                      {linkResult.statusCode ? ` · HTTP ${linkResult.statusCode}` : ''}
                      {linkResult.contentType ? ` · ${linkResult.contentType}` : ''}
                    </p>
                    <p className="opacity-90">{linkResult.reason}</p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-dashed border-white/20 bg-[#090B0E] p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-semibold text-[#F1F3F5]">Upload your build directly (.exe, .zip, .msi, .7z)</p>
                  <p className="text-[#98A2B3]">
                    Up to 4 GB ({MAX_UPLOAD_SIZE_MB.toLocaleString()} MB). Automatically computes SHA-256 checksum and restricts downloads to the EXALT Launcher.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-2 font-semibold text-[#090B0E] hover:bg-[#CAFF5C]">
                  <FileUp className="h-4 w-4" />
                  <span>{uploadingFile ? `Uploading ${uploadProgress}%` : 'Choose build file'}</span>
                  <input
                    type="file"
                    accept=".exe,.zip,.msi,.7z,.tgz,.gz"
                    onChange={(e) => void handlePackageFileUpload(e)}
                    disabled={uploadingFile}
                    className="hidden"
                  />
                </label>
              </div>
              {uploadingFile && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div className="h-full bg-[#B8FF2C] transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}
              {uploadStatus && (
                <p className={uploadStatus.startsWith('Uploaded') ? 'text-[#B8FF2C]' : 'text-amber-300'}>{uploadStatus}</p>
              )}
              {downloadUrl && (
                <p className="truncate font-mono text-[11px] text-[#667085]">Package URL: {downloadUrl}</p>
              )}
            </div>
          )}

          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#090B0E] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F3F5]">
                <ImageIcon className="h-4 w-4 text-[#B8FF2C]" />
                <span>Artwork &amp; Trailer</span>
              </div>
              {mediaStatus && <span className="text-[11px] text-[#B8FF2C]">{mediaStatus}</span>}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5 text-xs">
                <span className="text-[#98A2B3]">Cover image (PNG/JPG/WEBP or URL)</span>
                <div className="flex gap-2">
                  <input
                    value={coverImage}
                    onChange={(e) => setCoverImage(e.target.value)}
                    placeholder="https://.../cover.jpg or upload →"
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#111419] px-3 py-2 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                    <ImageIcon className="h-3.5 w-3.5 text-[#B8FF2C]" />
                    <span>{uploadingMedia === 'cover' ? 'Uploading...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => void handleMediaUpload(e, 'cover')}
                      disabled={uploadingMedia !== null}
                      className="hidden"
                    />
                  </label>
                </div>
                {normalizeMediaUrl(coverImage) && (
                  <div className="mt-2 h-24 overflow-hidden rounded-lg border border-white/10 bg-[#111419]">
                    <img src={normalizeMediaUrl(coverImage)} alt="Cover preview" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                  </div>
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                <span className="text-[#98A2B3]">Game logo (square icon for launcher)</span>
                <div className="flex gap-2">
                  <input
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="https://.../logo.png or upload →"
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#111419] px-3 py-2 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                    <ImageIcon className="h-3.5 w-3.5 text-[#B8FF2C]" />
                    <span>{uploadingMedia === 'logo' ? 'Uploading...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => void handleMediaUpload(e, 'logo')}
                      disabled={uploadingMedia !== null}
                      className="hidden"
                    />
                  </label>
                </div>
                {normalizeMediaUrl(logoUrl) && (
                  <div className="mt-2 flex items-center gap-2">
                    <img src={normalizeMediaUrl(logoUrl)} alt="Logo preview" className="h-12 w-12 rounded-lg border border-white/10 bg-[#111419] object-cover" referrerPolicy="no-referrer" />
                    <span className="text-[11px] text-[#98A2B3]">Launcher icon preview</span>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5 text-xs">
                <span className="flex items-center gap-1.5 text-[#98A2B3]">
                  <Film className="h-3.5 w-3.5 text-[#B8FF2C]" />
                  <span>Short trailer (YouTube link or MP4/WebM up to 45 MB)</span>
                </span>
                <div className="flex gap-2">
                  <input
                    value={trailerUrl}
                    onChange={(e) => setTrailerUrl(e.target.value)}
                    placeholder="https://youtube.com/watch?v=... or upload →"
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#111419] px-3 py-2 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#F1F3F5] hover:bg-white/10 whitespace-nowrap shrink-0">
                    <Film className="h-3.5 w-3.5 text-[#B8FF2C]" />
                    <span>{uploadingMedia === 'trailer' ? 'Uploading...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg,.m4v"
                      onChange={(e) => void handleMediaUpload(e, 'trailer')}
                      disabled={uploadingMedia !== null}
                      className="hidden"
                    />
                  </label>
                </div>
                {(() => {
                  const embed = getVideoEmbedUrl(trailerUrl);
                  if (!embed) return trailerUrl.trim() ? <p className="text-[11px] text-amber-300">Paste a valid YouTube, Vimeo, or direct MP4/WebM link.</p> : null;
                  return (
                    <div className="mt-2 aspect-video max-w-xs overflow-hidden rounded-lg border border-white/10 bg-black">
                      {embed.kind === 'iframe' ? (
                        <iframe src={embed.src} title="Trailer preview" className="h-full w-full border-0" allowFullScreen />
                      ) : (
                        <video src={embed.src} controls className="h-full w-full object-contain" />
                      )}
                    </div>
                  );
                })()}
              </div>

              <label className="block space-y-1.5 text-xs">
                <span className="text-[#98A2B3]">SHA-256 checksum (auto-filled on upload)</span>
                <input
                  value={checksumSha256}
                  onChange={(e) => setChecksumSha256(e.target.value)}
                  maxLength={64}
                  placeholder="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
                  className="w-full rounded-lg border border-white/10 bg-[#111419] px-3 py-2 font-mono text-xs text-[#F1F3F5] placeholder:text-[#667085]"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <span className="text-xs text-[#B8FF2C]">{submitMsg}</span>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-sm font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit for review'}
          </button>
        </div>
      </form>
      )}

      {/* Gated Player Update Notifications (approved devs & admins only) */}
      {isApprovedDeveloper && (
        <form onSubmit={handleSendDevNotification} className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111419] p-6">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-[#B8FF2C]" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Notify players (Verified Studio)</h2>
              <p className="text-xs text-[#98A2B3]">
                Unlocked for approved studios. Push patch notes, launch alerts, or event invites straight to web and launcher notification bells.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <input
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              maxLength={80}
              placeholder="Headline (e.g. Patch 1.2 is live!)"
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5] md:col-span-2"
            />
            <select
              value={notifGameId}
              onChange={(e) => setNotifGameId(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5]"
            >
              <option value="">General studio update</option>
              {myGames.map((g) => (
                <option key={g.id} value={g.id}>{g.title}</option>
              ))}
            </select>
            <textarea
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              rows={2}
              maxLength={280}
              placeholder="Short message shown inside players' notifications bell..."
              className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-xs text-[#F1F3F5] md:col-span-3"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#B8FF2C]">{notifStatus}</span>
            <button
              type="submit"
              disabled={notifSending}
              className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
            >
              {notifSending ? 'Sending...' : 'Send notification'}
            </button>
          </div>
        </form>
      )}

      {isApprovedDeveloper && (
      <div className="space-y-3">
        <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Recent Developer Coin sales ({coinEvents.length})</h2>
        {coinEvents.length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-sm text-[#98A2B3]">
            No paid wallet purchases yet. Publish a paid game or app to start earning Developer Coins.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                  <th className="px-4 py-3 font-medium">Release</th>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 text-right font-medium">Sale (KSh)</th>
                  <th className="px-4 py-3 text-right font-medium">Coins earned</th>
                  <th className="px-4 py-3 text-right font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                {coinEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-3 font-medium text-[#F1F3F5]">{ev.gameTitle}</td>
                    <td className="px-4 py-3 font-mono text-[#98A2B3]">{ev.orderId}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatKsh(ev.amountUsd)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-300">
                      +{ev.coinsEarned.toLocaleString()} coins
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#98A2B3]">{formatShortDate(ev.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {(isApprovedDeveloper || myGames.length > 0) && (
      <div className="space-y-3">
        <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Your submissions ({myGames.length})</h2>
        {myGames.length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-sm text-[#98A2B3]">
            No submitted games under your account yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111419]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#98A2B3]">
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium">Genre</th>
                  <th className="px-4 py-3 font-medium">Price</th>
                  <th className="px-4 py-3 font-medium">Version</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[#D0D5DD]">
                {myGames.map((g) => (
                  <tr key={g.id}>
                    <td className="px-4 py-3 font-medium text-[#F1F3F5]">{g.title}</td>
                    <td className="px-4 py-3">{g.genre}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {g.priceUsd > 0 ? formatKsh(g.priceUsd) : 'Free'}
                      {g.discountPercent > 0 ? ` (-${g.discountPercent}%)` : ''}
                    </td>
                    <td className="px-4 py-3 font-mono">{g.version}</td>
                    <td className="px-4 py-3 text-[#B8FF2C]">{g.approvalStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
