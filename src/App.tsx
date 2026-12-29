import { Component, useCallback, useEffect, useMemo, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { Menu, X, Download, ShieldCheck } from 'lucide-react';
import type { AnnouncementRecord, GameRecord, LauncherReleaseConfig, LibraryEntry, PromotionRecord } from '../shared/types.ts';
import { auth, googleProvider } from './lib/firebase.ts';
import { exaltApiUrl } from './lib/api.ts';
import { ExaltLogo } from './components/ExaltLogo.tsx';
import { NotificationsMenu } from './components/NotificationsMenu.tsx';
import {
  checkIsAdmin,
  fetchActivePromotions,
  fetchAnnouncements,
  fetchApprovedGamesFromDb,
  fetchLauncherReleaseConfig,
  fetchUserLibrary,
  getEffectivePriceUsd,
  removeLibraryEntry,
  syncUserAccount,
  unlockAchievement,
  upsertLibraryEntry,
} from './lib/store.ts';
import { StorefrontView } from './components/StorefrontView.tsx';
import { GameDetailView } from './components/GameDetailView.tsx';
import { DeveloperPortalView } from './components/DeveloperPortalView.tsx';
import { CommunityView } from './components/CommunityView.tsx';
import { WalletView } from './components/WalletView.tsx';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { PlayerProfileView } from './components/PlayerProfileView.tsx';
import { getLegalDocument, getLegalPath, LegalView } from './components/LegalView.tsx';
import type { LegalDocument } from './components/LegalView.tsx';

type NavView = 'store' | 'community' | 'wallet' | 'developers' | 'admin' | 'profile';

function getPlayerProfileUid(pathname: string): string | null {
  const match = pathname.match(/^\/profile\/([a-zA-Z0-9_-]{1,128})\/?$/);
  return match?.[1] || null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('EXALT UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-20 max-w-lg rounded-2xl border border-white/10 bg-[#111419] p-8 text-center">
          <h2 className="font-display text-2xl font-bold text-[#F1F3F5]">Something went wrong</h2>
          <p className="mt-2 text-sm text-[#98A2B3]">Reload the page to restore your session.</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-5 rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E]"
          >
            Reload EXALT
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [profileUid, setProfileUid] = useState<string | null>(() => getPlayerProfileUid(window.location.pathname));
  const [view, setView] = useState<NavView>(() => getPlayerProfileUid(window.location.pathname) ? 'profile' : 'store');
  const [legalDocument, setLegalDocument] = useState<LegalDocument | null>(() =>
    getLegalDocument(window.location.pathname)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState('');

  const [dbGames, setDbGames] = useState<GameRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [launcherRelease, setLauncherRelease] = useState<LauncherReleaseConfig | null>(null);
  const [pairingCode, setPairingCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get('launcherCode');
      return code ? code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) : null;
    } catch {
      return null;
    }
  });
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingMsg, setPairingMsg] = useState('');
  const [pairingDoneName, setPairingDoneName] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    const syncLocation = () => {
      const nextProfileUid = getPlayerProfileUid(window.location.pathname);
      setProfileUid(nextProfileUid);
      setLegalDocument(getLegalDocument(window.location.pathname));
      if (nextProfileUid) setView('profile');
      else setView((current) => current === 'profile' ? 'store' : current);
    };
    window.addEventListener('popstate', syncLocation);
    return () => window.removeEventListener('popstate', syncLocation);
  }, []);

  const games = useMemo(() => dbGames, [dbGames]);

  const selectedGame = useMemo(
    () => (selectedGameId ? games.find((g) => g.id === selectedGameId) || null : null),
    [games, selectedGameId]
  );

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? '' : curr));
    }, 3500);
  }, []);

  const loadCatalog = useCallback(async () => {
    try {
      const [approved, news, promos] = await Promise.all([
        fetchApprovedGamesFromDb().catch(() => []),
        fetchAnnouncements().catch(() => []),
        fetchActivePromotions().catch(() => []),
      ]);
      setDbGames(approved);
      setAnnouncements(news);
      setPromotions(promos);
    } catch {
      // Keep current catalog state
    }
  }, []);

  const loadUserData = useCallback(async (currentUser: User | null) => {
    if (!currentUser) {
      setLibrary([]);
      setIsAdmin(false);
      return;
    }
    try {
      const [adminFlag, lib] = await Promise.all([
        checkIsAdmin(currentUser),
        fetchUserLibrary(currentUser.uid).catch(() => []),
      ]);
      setIsAdmin(adminFlag);
      setLibrary(lib);
      if (!adminFlag) {
        setView((curr) => (curr === 'admin' ? 'store' : curr));
      }
    } catch {
      setIsAdmin(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    fetchLauncherReleaseConfig()
      .then((cfg) => setLauncherRelease(cfg))
      .catch(() => {});
  }, [loadCatalog]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await syncUserAccount(nextUser, 'GLOBAL');
        } catch {
          // Non-fatal
        }
      } else {
        setView((curr) => (curr === 'admin' ? 'store' : curr));
      }
      await loadUserData(nextUser);
    });
    return unsub;
  }, [loadUserData]);

  async function handleSignIn() {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
      notify('Signed in to EXALT.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
      setAuthError(msg);
    }
  }

  async function handleClaimGame(game: GameRecord) {
    if (!user) {
      await handleSignIn();
      return;
    }
    if (!user.emailVerified) {
      notify('Please verify your email address before claiming games.');
      return;
    }
    if (library.some((l) => l.gameId === game.id && l.ownershipStatus === 'owned')) {
      notify(`${game.title} is already in your library. Open it in EXALT Desktop Launcher.`);
      return;
    }
    if (getEffectivePriceUsd(game) > 0) {
      setSelectedGameId(game.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setClaimingId(game.id);
    try {
      await upsertLibraryEntry(user.uid, game, 'owned');
      await unlockAchievement(user, 'first_claim', game.id);
      if (game.releaseKind === 'app' || game.genre === 'App' || game.genre === 'Tools') {
        await unlockAchievement(user, 'app_runner', game.id);
      }
      const nextOwnedCount = library.filter((l) => l.ownershipStatus === 'owned').length + 1;
      if (nextOwnedCount >= 3) {
        await unlockAchievement(user, 'explorer_3', game.id);
      }
      await loadUserData(user);
      notify(`${game.title} added to your library.`);
    } catch {
      notify('Could not claim release. Please try again.');
    } finally {
      setClaimingId(null);
    }
  }

  async function handleToggleWishlist(game: GameRecord) {
    if (!user) {
      await handleSignIn();
      return;
    }
    const existing = library.find((l) => l.gameId === game.id);
    if (existing?.ownershipStatus === 'owned') {
      notify(`${game.title} is already in your library.`);
      return;
    }
    if (existing?.ownershipStatus === 'wishlist') {
      await removeLibraryEntry(user.uid, game.id);
      notify(`Removed ${game.title} from wishlist.`);
    } else {
      await upsertLibraryEntry(user.uid, game, 'wishlist');
      notify(`Saved ${game.title} to wishlist.`);
    }
    await loadUserData(user);
  }

  function navigate(next: NavView) {
    if (next === 'admin' && !isAdmin) return;
    if (next === 'profile') {
      if (!user) {
        void handleSignIn();
        return;
      }
      const path = `/profile/${encodeURIComponent(user.uid)}`;
      if (window.location.pathname !== path) window.history.pushState({}, '', path);
      setProfileUid(user.uid);
    } else {
      if (window.location.pathname !== '/') window.history.pushState({}, '', '/');
      setProfileUid(null);
    }
    setLegalDocument(null);
    setView(next);
    setSelectedGameId(null);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function navigateToPlayerProfile(uid: string) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
    const path = `/profile/${encodeURIComponent(uid)}`;
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setProfileUid(uid);
    setLegalDocument(null);
    setView('profile');
    setSelectedGameId(null);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function navigateLegal(document: LegalDocument) {
    const path = getLegalPath(document);
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setProfileUid(null);
    setLegalDocument(document);
    setSelectedGameId(null);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function readJsonResponse<T>(resp: Response): Promise<{ ok: boolean; data: T | null; error: string }> {
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const raw = await resp.text().catch(() => '');
    const trimmed = raw.trim();
    if (ct.includes('text/html') || trimmed.toLowerCase().startsWith('<!doctype') || trimmed.toLowerCase().startsWith('<html')) {
      return {
        ok: false,
        data: null,
        error: `Launcher API returned a webpage instead of JSON (HTTP ${resp.status}). Please reload or sign in again.`,
      };
    }
    if (!trimmed) {
      return { ok: resp.ok, data: null, error: resp.ok ? '' : `Empty response (HTTP ${resp.status}).` };
    }
    try {
      const parsed = JSON.parse(trimmed) as T & { error?: string };
      return {
        ok: resp.ok,
        data: parsed,
        error: resp.ok ? '' : String(parsed?.error || `Request failed (HTTP ${resp.status}).`),
      };
    } catch {
      return { ok: false, data: null, error: `Invalid server response (HTTP ${resp.status}).` };
    }
  }

  function triggerSetupDownload(url: string, versionLabel?: string) {
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener noreferrer';
    a.setAttribute('download', '');
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify(`Downloading EXALT Launcher setup${versionLabel ? ` (${versionLabel})` : ''}...`);
  }

  async function handleDownloadLauncher() {
    let config = launcherRelease;
    if (!config?.installerUrl) {
      config = await fetchLauncherReleaseConfig().catch(() => null);
      if (config) setLauncherRelease(config);
    }
    if (config?.installerUrl && config.installerUrl.startsWith('https://')) {
      triggerSetupDownload(config.installerUrl, config.version);
      return;
    }
    try {
      const check = await fetch(exaltApiUrl('/api/launcher/download'), { method: 'HEAD' });
      if (check.ok || check.redirected) {
        triggerSetupDownload(exaltApiUrl('/api/launcher/download'));
        return;
      }
    } catch {
      // Fall through to helpful notice
    }
    notify('Launcher setup release link is not set yet. An admin can add the GitHub Release URL in Admin Console.');
  }

  async function handleApproveLauncherPairing() {
    if (!pairingCode) return;
    let activeUser = user;
    if (!activeUser) {
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        activeUser = cred.user;
      } catch {
        setPairingMsg('Google sign-in was cancelled. Please try again.');
        return;
      }
    }
    setPairingBusy(true);
    setPairingMsg('');
    try {
      const idToken = await activeUser.getIdToken(true);
      const firebaseRefreshToken = activeUser.refreshToken;
      if (!firebaseRefreshToken) {
        setPairingMsg('Could not access your secure session. Sign out and back in, then approve again.');
        return;
      }
      const resp = await fetch(exaltApiUrl('/api/launcher/auth/approve'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: pairingCode, firebaseRefreshToken }),
      });
      const parsed = await readJsonResponse<{ approved?: boolean; error?: string; displayName?: string }>(resp);
      if (!parsed.ok || !parsed.data?.approved) {
        setPairingMsg(parsed.error || 'Could not approve pairing code.');
        return;
      }
      const approvedName = parsed.data.displayName || activeUser.displayName || 'your account';
      setPairingMsg('');
      setPairingDoneName(approvedName);
      window.history.replaceState({}, '', window.location.pathname);
      notify(`EXALT Launcher paired to ${approvedName}.`);
    } catch {
      setPairingMsg('Network error while approving launcher sign-in.');
    } finally {
      setPairingBusy(false);
    }
  }

  // Developers is linked in the footer; Admin is ONLY rendered for verified administrators
  const navItems: Array<{ id: NavView; label: string }> = [
    { id: 'store', label: 'Store' },
    { id: 'community', label: 'Community' },
    ...(user ? [{ id: 'profile' as const, label: 'Profile' }] : []),
    { id: 'wallet', label: 'Wallet' },
    ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin' }] : []),
  ];

  return (
    <ErrorBoundary>
      <div className="flex min-h-screen flex-col bg-[#090B0E] text-[#F1F3F5]">
        <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#090B0E]/92 backdrop-blur-md">
          <div className="mx-auto flex h-[70px] max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6 lg:px-8">
            <button
              onClick={() => navigate('store')}
              className="whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
              aria-label="EXALT home"
            >
              <ExaltLogo size={32} wordmarkClassName="text-[26px]" />
            </button>

            <nav className="hidden items-center gap-8 md:flex" aria-label="Primary navigation">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => navigate(item.id)}
                  className={`border-b-2 py-[23px] text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    view === item.id && !selectedGameId
                      ? 'border-[#B8FF2C] text-[#F1F3F5]'
                      : 'border-transparent text-[#98A2B3] hover:text-[#F1F3F5]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={handleDownloadLauncher}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#141820] px-3.5 py-2 text-xs font-semibold text-[#F1F3F5] transition-colors hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C] whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-[#B8FF2C]" />
                <span>Download Launcher</span>
              </button>

              {user && (
                <NotificationsMenu
                  user={user}
                  onSelectGame={(gameId) => {
                    setSelectedGameId(gameId);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onOpenCommunity={() => navigate('community')}
                />
              )}

              {!authReady ? (
                <span className="h-8 w-20 rounded-lg bg-white/[0.04]" aria-hidden="true" />
              ) : user ? (
                <button
                  onClick={() => navigate('wallet')}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#111419] py-1.5 pl-1.5 pr-3 text-xs font-medium text-[#F1F3F5] transition-colors hover:border-[#B8FF2C]/40 whitespace-nowrap shrink-0"
                  title={user.displayName || user.email || 'Account'}
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-6 w-6 rounded-md object-cover bg-[#171B22]"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#B8FF2C]/15 font-mono text-[11px] font-bold text-[#B8FF2C]">
                      {(user.displayName || user.email || 'G').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden max-w-[110px] truncate sm:inline">{user.displayName?.split(' ')[0] || 'Account'}</span>
                </button>
              ) : (
                <button
                  onClick={handleSignIn}
                  className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] transition-colors hover:bg-[#CAFF5C] whitespace-nowrap shrink-0"
                >
                  Sign in
                </button>
              )}

              <button
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 text-[#D0D5DD] md:hidden"
                aria-label="Toggle menu"
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className="border-t border-white/[0.08] bg-[#111419] px-4 py-3 md:hidden">
              <div className="flex flex-col gap-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.id)}
                    className={`rounded-lg px-3 py-2.5 text-left text-sm font-medium ${
                      view === item.id ? 'bg-[#B8FF2C] text-[#090B0E]' : 'text-[#D0D5DD] hover:bg-white/5'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    handleDownloadLauncher();
                    setMobileMenuOpen(false);
                  }}
                  className="mt-1 flex items-center gap-2 rounded-lg border border-white/15 bg-[#171B22] px-3 py-2.5 text-left text-sm font-medium text-[#B8FF2C]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Launcher</span>
                </button>
              </div>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pt-5 sm:px-6 sm:pt-8 lg:px-8">
          {legalDocument ? (
            <LegalView document={legalDocument} onBack={() => navigate('store')} />
          ) : authError && (
            <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
              {authError}
            </div>
          )}

          {!legalDocument && selectedGame ? (
            <GameDetailView
              game={selectedGame}
              relatedGames={games.filter((g) => g.id !== selectedGame.id && (g.genre === selectedGame.genre || g.isAfrican === selectedGame.isAfrican))}
              user={user}
              library={library}
              claiming={claimingId === selectedGame.id}
              onBack={() => setSelectedGameId(null)}
              onSelectGame={(g) => {
                setSelectedGameId(g.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onClaimGame={handleClaimGame}
              onToggleWishlist={handleToggleWishlist}
              onDownloadLauncher={handleDownloadLauncher}
              onRequireSignIn={handleSignIn}
              onLibraryChanged={() => loadUserData(user)}
              onOpenWallet={() => navigate('wallet')}
              onNotify={notify}
            />
          ) : !legalDocument && view === 'profile' && profileUid ? (
            <PlayerProfileView
              uid={profileUid}
              user={user}
              games={games}
              library={library}
              onRequireSignIn={handleSignIn}
              onNavigateCommunity={() => navigate('community')}
              onNotify={notify}
            />
          ) : !legalDocument && view === 'store' ? (
            <StorefrontView
              games={games}
              library={library}
              announcements={announcements}
              promotions={promotions}
              claimingId={claimingId}
              onSelectGame={(g) => {
                setSelectedGameId(g.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onClaimGame={handleClaimGame}
              onToggleWishlist={handleToggleWishlist}
              onDownloadLauncher={handleDownloadLauncher}
              onOpenDevelopers={() => navigate('developers')}
              onNotify={notify}
            />
          ) : !legalDocument && view === 'wallet' ? (
            <WalletView
              user={user}
              library={library}
              onRequireSignIn={handleSignIn}
              onWalletUpdated={() => notify('Wallet & points synced.')}
            />
          ) : !legalDocument && view === 'developers' ? (
            <DeveloperPortalView
              user={user}
              isAdmin={isAdmin}
              onRequireSignIn={handleSignIn}
              onCatalogChanged={loadCatalog}
            />
          ) : !legalDocument && view === 'admin' && isAdmin && user ? (
            <AdminDashboardView user={user} onCatalogChanged={loadCatalog} />
          ) : !legalDocument ? (
            <CommunityView
              games={games}
              user={user}
              library={library}
              onDownloadLauncher={handleDownloadLauncher}
              onRequireSignIn={handleSignIn}
              onSelectGame={(g) => {
                setSelectedGameId(g.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onToggleWishlist={handleToggleWishlist}
              onLibraryChanged={() => loadUserData(user)}
              onNotify={notify}
              onOpenProfile={navigateToPlayerProfile}
            />
          ) : null}
        </main>

        <footer className="mt-8 border-t border-white/[0.08] bg-[#0B0E12]">
          <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
              <div className="space-y-3 md:col-span-4">
                <ExaltLogo size={30} wordmarkClassName="text-2xl" />
                <p className="max-w-sm text-xs leading-relaxed text-[#98A2B3]">
                  PC games and Windows <code className="font-mono text-[#D0D5DD]">.exe</code> apps storefront with wallet-backed KSh pricing, official gift vouchers, Developer Coins, and a standalone desktop launcher.
                </p>
              </div>

              <div className="space-y-3 md:col-span-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#667085]">Platform</p>
                <div className="flex flex-col items-start gap-2.5 text-xs text-[#98A2B3]">
                  <button onClick={() => navigate('store')} className="transition-colors hover:text-[#F1F3F5]">
                    Storefront
                  </button>
                  <button onClick={() => navigate('community')} className="transition-colors hover:text-[#F1F3F5]">
                    Community &amp; News
                  </button>
                  <button onClick={() => navigate('wallet')} className="transition-colors hover:text-[#F1F3F5]">
                    Wallet &amp; Vouchers
                  </button>
                  <button onClick={handleDownloadLauncher} className="transition-colors hover:text-[#B8FF2C]">
                    Download Windows Launcher
                  </button>
                </div>
              </div>

              <div className="space-y-3 md:col-span-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#667085]">Publishing</p>
                <div className="flex flex-col items-start gap-2.5 text-xs text-[#98A2B3]">
                  <button onClick={() => navigate('developers')} className="transition-colors hover:text-[#F1F3F5]">
                    Developers
                  </button>
                  <p className="text-[11px] leading-relaxed text-[#667085]">
                    Register your studio to publish games &amp; .exe builds (up to 4 GB) and earn Developer Coins on every wallet purchase.
                  </p>
                </div>
              </div>

              <div className="space-y-3 md:col-span-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#667085]">Policies</p>
                <div className="flex flex-col items-start gap-2.5 text-xs text-[#98A2B3]">
                  <a href="/terms-of-use" onClick={(event) => { event.preventDefault(); navigateLegal('terms'); }} className="transition-colors hover:text-[#F1F3F5]">
                    Terms of Use
                  </a>
                  <a href="/privacy-policy" onClick={(event) => { event.preventDefault(); navigateLegal('privacy'); }} className="transition-colors hover:text-[#F1F3F5]">
                    Privacy Policy
                  </a>
                  <a href="/refunds-and-vouchers" onClick={(event) => { event.preventDefault(); navigateLegal('refunds'); }} className="transition-colors hover:text-[#F1F3F5]">
                    Refunds &amp; Vouchers
                  </a>
                  <a href="/community-and-developer-rules" onClick={(event) => { event.preventDefault(); navigateLegal('community'); }} className="transition-colors hover:text-[#F1F3F5]">
                    Community Rules
                  </a>
                </div>
              </div>
            </div>

            <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-white/[0.06] pt-6 text-[11px] text-[#667085] sm:flex-row sm:items-center">
              <p>© 2026 EXALT Gaming Platform. All rights reserved.</p>
            </div>
          </div>
        </footer>

        {pairingCode && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pair-modal-title"
          >
            <div className="w-full max-w-md rounded-2xl border border-[#B8FF2C]/30 bg-[#111419] p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="h-5 w-5 text-[#B8FF2C]" />
                  <div>
                    <h2 id="pair-modal-title" className="font-display text-2xl font-bold text-[#F1F3F5]">
                      {pairingDoneName ? 'Launcher Connected!' : 'Sign in to EXALT Launcher'}
                    </h2>
                    <p className="text-xs text-[#98A2B3]">
                      {pairingDoneName ? 'Your Google account is now linked' : 'Approve with your Google account'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setPairingCode(null);
                    setPairingDoneName(null);
                    window.history.replaceState({}, '', window.location.pathname);
                  }}
                  className="rounded-lg p-1.5 text-[#98A2B3] hover:bg-white/5 hover:text-[#F1F3F5]"
                  aria-label="Close pairing dialog"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {pairingDoneName ? (
                <div className="mt-5 space-y-4 text-center">
                  <div className="rounded-xl border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] p-5">
                    <p className="text-sm font-semibold text-[#F1F3F5]">
                      Signed in as {pairingDoneName}
                    </p>
                    <p className="mt-1.5 text-xs text-[#98A2B3]">
                      Return to your EXALT Launcher window — your library, friends, and notifications are syncing automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPairingCode(null);
                      setPairingDoneName(null);
                    }}
                    className="w-full rounded-lg bg-[#B8FF2C] px-4 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <>
                  <div className="mt-5 rounded-xl border border-white/10 bg-[#090B0E] p-4 text-center">
                    <p className="text-[11px] uppercase tracking-[0.14em] text-[#667085]">Sign-In Code</p>
                    <p className="mt-1 font-mono text-2xl font-bold tracking-[0.2em] text-[#B8FF2C]">{pairingCode}</p>
                    <p className="mt-2 text-xs text-[#98A2B3]">
                      Only approve if you clicked Sign in with Google inside your EXALT Launcher.
                    </p>
                    <p className="mt-2 text-[11px] text-[#667085]">
                      Approval links this device. Its refresh credential is stored in Windows Credential Manager.
                    </p>
                  </div>

                  {pairingMsg && (
                    <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                      {pairingMsg}
                    </p>
                  )}

                  <div className="mt-5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pairingBusy}
                      onClick={handleApproveLauncherPairing}
                      className="flex-1 rounded-lg bg-[#B8FF2C] px-4 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
                    >
                      {pairingBusy ? 'Approving...' : user ? `Approve as ${user.displayName?.split(' ')[0] || 'Account'}` : 'Sign in with Google & Approve'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}



        {toast && (
          <div className="fixed bottom-5 right-5 z-50 rounded-lg border border-white/15 bg-[#171B22] px-4 py-2.5 text-xs font-medium text-[#F1F3F5] shadow-xl">
            {toast}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
