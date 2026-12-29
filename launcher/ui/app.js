// EXALT Desktop Launcher v0.6.0
// - Steam-inspired desktop client connected directly to EXALT Cloud
// - Discord Rich Presence Application ID hardcoded (1587344409823940620)
// - Native browser Google Sign-In pairing via Rust open_external_url + instant web handoff
// - Live Store, Library, Downloads, Notifications, Friends, and Africa Gaming Wire

const tauriCore = window.__TAURI__?.core || null;
const tauriEvent = window.__TAURI__?.event || null;
const EXALT_DISCORD_APP_ID = '1587344409823940620';
const SETTINGS_KEY = 'exalt_launcher_settings_v7';
const SESSION_KEY = 'exalt_launcher_session_v7';
const EXALT_SERVER_URL = 'https://ais-pre-hoqdduh3mbnkiddocio75s-487239169886.europe-west2.run.app';
const EXALT_WEB_APP_URL = 'https://launcher-v-2-beta.vercel.app';
const IS_BROWSER_HTTP = !tauriCore && (window.location.protocol === 'http:' || window.location.protocol === 'https:');
const DEFAULT_SERVER_URL =
  IS_BROWSER_HTTP
    ? window.location.origin
    : EXALT_SERVER_URL;

let STORE_CATALOG = [];
let AFRICA_NEWS = [];
let africaSlideIdx = 0;
let africaSlideTimer = null;
let NOTIFICATIONS = [];
let FRIENDS = [];
let FRIEND_REQUESTS = [];
let pairPollTimer = null;
let currentVerifyUrl = '';
const sessionStartSec = Math.floor(Date.now() / 1000);

function defaultSettings() {
  return {
    installDir: 'C:\\EXALT\\Games',
    speedLimit: 'unlimited',
    lang: 'en',
    autoUpdate: true,
    startup: false,
    notifs: true,
    discordEnabled: true,
    discordState: 'Browsing EXALT',
  };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return defaultSettings();
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || localStorage.getItem('exalt_launcher_session_v6');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.uid) return parsed;
    }
  } catch { /* ignore */ }
  return null;
}

function libraryStorageKey(uid) {
  const safe = uid ? String(uid).replace(/[^a-zA-Z0-9_-]/g, '_') : 'guest';
  return `exalt_lib_${safe}`;
}

function loadUserLibrary(uid) {
  try {
    const raw = localStorage.getItem(libraryStorageKey(uid));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* ignore */ }
  return [];
}

const state = {
  settings: loadSettings(),
  session: loadSession(),
  library: [],
};
state.library = loadUserLibrary(state.session?.uid || null);

let activeTab = 'library';
let selectedId = state.library[0]?.id || null;
let libFilter = 'all';
let libCategory = 'all';
let libSearch = '';
let libViewMode = 'grid';
let storeFilter = 'all';
let storeSearch = '';
let downloads = [];
let runningMap = new Map();
let speedHistory = new Array(28).fill(0);
let editingId = null;
const historyStack = [{ tab: 'library', id: selectedId }];
let historyIdx = 0;

const SERVER_CANDIDATES =
  IS_BROWSER_HTTP
    ? [window.location.origin]
    : [EXALT_SERVER_URL, 'http://localhost:3000'];

let activeServerBase = DEFAULT_SERVER_URL.replace(/\/+$/, '');

function apiBase() {
  return activeServerBase;
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch { /* ignore */ }
}

function saveSession() {
  try {
    if (state.session) localStorage.setItem(SESSION_KEY, JSON.stringify(state.session));
    else {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem('exalt_launcher_session_v6');
    }
  } catch { /* ignore */ }
}

function saveLibrary() {
  try {
    localStorage.setItem(libraryStorageKey(state.session?.uid || null), JSON.stringify(state.library));
  } catch { /* ignore */ }
}

async function openExternalUrl(url) {
  const safe = safeUrl(url);
  if (!safe) return;
  if (tauriCore) {
    try {
      await tauriCore.invoke('open_external_url', { url: safe });
      return;
    } catch { /* fallback below */ }
  }
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function readJsonSafe(resp) {
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const rawText = await resp.text().catch(() => '');
  const trimmed = rawText.trim();
  const isHtml =
    contentType.includes('text/html') ||
    trimmed.toLowerCase().startsWith('<!doctype') ||
    trimmed.toLowerCase().startsWith('<html');
  if (isHtml) {
    return {
      ok: false,
      status: resp.status,
      isHtml: true,
      data: null,
      error:
        resp.status === 404
          ? 'EXALT server could not be reached (HTTP 404). Make sure the web app is published or running.'
          : 'The server returned a webpage instead of JSON. Please check your connection or retry.',
    };
  }
  if (!trimmed) {
    return { ok: resp.ok, status: resp.status, isHtml: false, data: {}, error: resp.ok ? '' : `Empty response (HTTP ${resp.status}).` };
  }
  try {
    const data = JSON.parse(trimmed);
    return { ok: resp.ok, status: resp.status, isHtml: false, data, error: resp.ok ? '' : String(data?.error || `Request failed (HTTP ${resp.status}).`) };
  } catch {
    return { ok: false, status: resp.status, isHtml: false, data: null, error: `Unexpected server response (HTTP ${resp.status}).` };
  }
}

async function fetchLauncherJson(path, options = {}) {
  let lastError = null;
  const bases =
    IS_BROWSER_HTTP
      ? [window.location.origin]
      : [activeServerBase, ...SERVER_CANDIDATES.filter((u) => u.replace(/\/+$/, '') !== activeServerBase)];
  for (const rawBase of bases) {
    const base = rawBase.replace(/\/+$/, '');
    try {
      const resp = await fetch(`${base}${path}`, options);
      const parsed = await readJsonSafe(resp);
      if (parsed.isHtml) {
        lastError = parsed;
        continue;
      }
      activeServerBase = base;
      return parsed;
    } catch (err) {
      lastError = { ok: false, status: 0, isHtml: false, data: null, error: String(err?.message || 'Unable to reach EXALT server.') };
    }
  }
  return lastError || { ok: false, status: 0, isHtml: false, data: null, error: 'Unable to reach EXALT server.' };
}

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3600);
}

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function fmtPlaytime(sec) {
  if (!sec || sec <= 0) return '0 min';
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))} min`;
  return `${(sec / 3600).toFixed(1)} hrs`;
}

function esc(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function safeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) {
    const base = (window.location.protocol === 'http:' || window.location.protocol === 'https:')
      ? window.location.origin
      : activeServerBase.replace(/\/+$/, '');
    return `${base}${s}`;
  }
  if (!s.startsWith('https://') && !s.startsWith('http://')) return '';
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'drive.google.com') {
      const m = u.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (m) return `https://drive.google.com/uc?export=view&id=${m[1]}`;
      const id = u.searchParams.get('id');
      if (id && /^[a-zA-Z0-9_-]+$/.test(id)) return `https://drive.google.com/uc?export=view&id=${id}`;
    }
    if (host === 'dropbox.com' && (u.searchParams.get('dl') === '0' || !u.searchParams.has('raw'))) {
      u.searchParams.delete('dl');
      u.searchParams.set('raw', '1');
      return u.toString();
    }
    return u.toString();
  } catch {
    return '';
  }
}

function getTrailerEmbed(raw) {
  const urlStr = safeUrl(raw);
  if (!urlStr) return null;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${v}?rel=0&modestbranding=1&autoplay=1` };
      }
      const sm = u.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
      if (sm) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${sm[1]}?rel=0&modestbranding=1&autoplay=1` };
      }
    }
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&autoplay=1` };
      }
    }
    if (host === 'vimeo.com') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^\d+$/.test(id)) {
        return { kind: 'iframe', src: `https://player.vimeo.com/video/${id}?autoplay=1` };
      }
    }
    if (/\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(u.pathname)) {
      return { kind: 'video', src: urlStr };
    }
  } catch {
    return null;
  }
  return null;
}

function logoOrCover(item) {
  return safeUrl(item.logoUrl) || safeUrl(item.cover) || '';
}

function coverMarkup(item, cls = '') {
  const src = safeUrl(item.cover) || safeUrl(item.logoUrl);
  if (src) return `<img src="${esc(src)}" alt="${esc(item.title)}" class="${cls}" referrerpolicy="no-referrer" />`;
  return `<div class="art-fallback ${cls}" style="display:grid;place-items:center;color:#b8ff2c;font-weight:800;font-size:24px;background:linear-gradient(135deg,#222e3d,#11161e);">${esc(String(item.title || 'G').charAt(0).toUpperCase())}</div>`;
}

function openTrailerModal(title, rawUrl) {
  const embed = getTrailerEmbed(rawUrl);
  if (!embed) { toast('No playable trailer found for this title.'); return; }
  let overlay = document.getElementById('modal-trailer');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'modal-trailer';
    overlay.className = 'modal-backdrop';
    overlay.innerHTML = `
      <div class="modal-card trailer-modal-card">
        <div class="row-between" style="margin-bottom:12px;">
          <h3 id="trailer-modal-title" style="margin:0;font-size:15px;"></h3>
          <button type="button" class="btn-ghost-sm" id="trailer-modal-close">Close</button>
        </div>
        <div id="trailer-modal-body" class="trailer-frame"></div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) closeTrailerModal();
    });
    overlay.querySelector('#trailer-modal-close')?.addEventListener('click', closeTrailerModal);
  }
  overlay.querySelector('#trailer-modal-title').textContent = `${title} — Trailer`;
  const body = overlay.querySelector('#trailer-modal-body');
  body.innerHTML = embed.kind === 'iframe'
    ? `<iframe src="${esc(embed.src)}" title="${esc(title)} trailer" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
    : `<video src="${esc(embed.src)}" controls autoplay playsinline></video>`;
  overlay.classList.remove('hidden');
}

function closeTrailerModal() {
  const overlay = document.getElementById('modal-trailer');
  if (!overlay) return;
  const body = overlay.querySelector('#trailer-modal-body');
  if (body) body.innerHTML = '';
  overlay.classList.add('hidden');
}

// ---- Hardcoded Discord Rich Presence (App ID: 1587344409823940620) ----
async function updateDiscordPresence(details, stateText, startTs = sessionStartSec, largeText = 'EXALT Launcher') {
  const statusEl = document.getElementById('discord-status');
  if (!state.settings.discordEnabled) {
    if (tauriCore) await tauriCore.invoke('clear_discord_presence').catch(() => {});
    if (statusEl) statusEl.textContent = 'Discord Rich Presence is turned off.';
    return;
  }
  if (!tauriCore) {
    if (statusEl) statusEl.textContent = `Active in desktop app — "${details} · ${stateText}".`;
    return;
  }
  try {
    const res = await tauriCore.invoke('update_discord_presence', {
      clientId: EXALT_DISCORD_APP_ID,
      details: String(details || 'Using EXALT'),
      stateText: String(stateText || state.settings.discordState || 'Browsing EXALT'),
      startTimestamp: startTs,
      largeImageText: largeText,
    });
    if (statusEl) statusEl.textContent = res.message || 'Connected to Discord.';
  } catch (err) {
    if (statusEl) statusEl.textContent = String(err);
  }
}

function refreshDiscordForCurrentView() {
  const activeRunningId = runningMap.keys().next().value;
  if (activeRunningId) {
    const game = state.library.find((g) => g.id === activeRunningId);
    if (game) {
      void updateDiscordPresence(`Playing ${game.title}`, 'In game via EXALT', Math.floor(Date.now() / 1000), game.title);
      return;
    }
  }
  const tabLabels = {
    home: ['EXALT Home', state.settings.discordState || 'Browsing launcher'],
    store: ['Browsing EXALT Store', 'Discovering PC games'],
    library: ['Exploring Library', `${state.library.length} game(s) ready`],
    downloads: ['Downloading Games', 'EXALT Launcher'],
    community: ['Community & News', 'Africa Gaming Wire'],
    friends: ['EXALT Friends', 'Connected with squad'],
    profile: ['Viewing Profile', state.session?.displayName || 'Player'],
    settings: ['Configuring Launcher', 'EXALT Settings'],
  };
  const [d, s] = tabLabels[activeTab] || ['EXALT Launcher', state.settings.discordState || 'Online'];
  void updateDiscordPresence(d, s);
}

// ---- Navigation ----
function navTo(tab, id = selectedId) {
  const cur = historyStack[historyIdx];
  if (!cur || cur.tab !== tab || cur.id !== id) {
    historyStack.splice(historyIdx + 1);
    historyStack.push({ tab, id });
    historyIdx = historyStack.length - 1;
  }
  applyTab(tab, id);
}

function applyTab(tab, id) {
  activeTab = tab;
  if (tab === 'library') selectedId = id ?? null;
  document.querySelectorAll('.ptab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  if (tab === 'home') renderHome();
  if (tab === 'store') renderStore();
  if (tab === 'library') renderLibrary();
  if (tab === 'downloads') renderDownloads();
  if (tab === 'community') renderCommunity();
  if (tab === 'friends') renderFriends();
  if (tab === 'profile') renderProfile();
  refreshDiscordForCurrentView();
}

function updateAccountUI() {
  const av = document.getElementById('acc-avatar');
  const nm = document.getElementById('acc-name');
  const st = document.getElementById('acc-status');
  const badge = document.getElementById('settings-auth-badge');
  const logoutBtn = document.getElementById('btn-logout');
  const webLink = document.getElementById('btn-open-web-community');
  const accountMenu = document.getElementById('account-menu');
  const accountMenuItems = [
    'account-menu-identity',
    'account-menu-profile',
    'account-menu-switch',
    'account-menu-signout',
  ].map((id) => document.getElementById(id));
  if (webLink) webLink.href = apiBase();

  if (state.session?.uid) {
    const dname = state.session.displayName || state.session.email?.split('@')[0] || 'Player';
    const photo = safeUrl(state.session.photoURL);
    av.innerHTML = photo ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer" />` : esc(String(dname).charAt(0).toUpperCase());
    nm.textContent = dname;
    st.textContent = 'Online';
    st.classList.add('online');
    if (badge) { badge.textContent = `Signed in · ${dname}`; badge.classList.add('ok'); }
    logoutBtn?.classList.remove('hidden');
    document.getElementById('account-menu-name').textContent = dname;
    document.getElementById('account-menu-email').textContent = state.session.email || '';
    accountMenuItems.forEach((item) => item.classList.remove('hidden'));
    document.getElementById('account-menu-signin').classList.add('hidden');
  } else {
    av.textContent = 'G';
    nm.textContent = 'Sign in';
    st.textContent = 'Google Account';
    st.classList.remove('online');
    if (badge) { badge.textContent = 'Signed out'; badge.classList.remove('ok'); }
    logoutBtn?.classList.add('hidden');
    accountMenuItems.forEach((item) => item.classList.add('hidden'));
    document.getElementById('account-menu-signin').classList.remove('hidden');
  }
  if (accountMenu && !state.session?.uid) accountMenu.classList.add('hidden');
  document.getElementById('btn-account-chip').setAttribute('aria-expanded', String(Boolean(accountMenu && !accountMenu.classList.contains('hidden'))));
}

function closeAccountMenu() {
  document.getElementById('account-menu').classList.add('hidden');
  document.getElementById('btn-account-chip').setAttribute('aria-expanded', 'false');
}

// ---- Cloud Sync APIs ----
async function verifySavedSession() {
  if (!tauriCore && !state.session?.token) return;
  if (tauriCore) {
    let firebaseSession;
    try {
      firebaseSession = await tauriCore.invoke('refresh_firebase_id_token');
    } catch (error) {
      const message = String(error || '');
      if (message.includes('No saved Google session.')) {
        if (!state.session?.token) return;
        toast('Sign in once to enable secure automatic login on this device.');
      } else if (message.includes('Check your network')) {
        toast('Could not refresh your account while offline. Your local library is still available.');
        return;
      }

      if (message.includes('expired')) {
        try {
          await tauriCore.invoke('clear_firebase_session');
        } catch (clearError) {
          console.error('Could not clear expired Firebase credentials:', clearError);
        }
      }
      if (!state.session?.token) {
        if (message.includes('expired')) toast('Your Google session expired — please sign in again.');
        return;
      }
      state.session = null;
      saveSession();
      state.library = loadUserLibrary(null);
      updateAccountUI();
      renderLibrary();
      toast('Your Google session expired — please sign in again.');
      return;
    }

    if (!state.session?.token) {
      const restoredSession = await createLauncherSession(firebaseSession);
      if (restoredSession) {
        await applySignedInSession(restoredSession, false);
      } else {
        toast(document.getElementById('auth-msg').textContent || 'Could not restore your EXALT account.');
      }
      return;
    }

    const refreshed = await fetchLauncherJson('/api/launcher/auth/refresh', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${state.session.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ idToken: firebaseSession.idToken }),
    });
    if (refreshed.ok && refreshed.data?.session) {
      await applySignedInSession(refreshed.data.session, false);
      return;
    }
    if (refreshed.status !== 401 && refreshed.status !== 409) {
      toast(refreshed.error || 'Could not verify your account. Check your network and try again.');
      return;
    }

    const replacement = await createLauncherSession(firebaseSession);
    if (replacement) {
      await applySignedInSession(replacement, false);
    } else {
      const authError = document.getElementById('auth-msg').textContent || 'Could not restore your EXALT account.';
      if (authError.toLowerCase().includes('expired')) {
        await tauriCore.invoke('clear_firebase_session').catch((error) => {
          console.error('Could not clear expired Firebase credentials:', error);
        });
        state.session = null;
        saveSession();
        state.library = loadUserLibrary(null);
        updateAccountUI();
        renderLibrary();
      }
      toast(authError);
    }
    return;
  }

  const res = await fetchLauncherJson('/api/launcher/auth/me', {
    headers: { Authorization: `Bearer ${state.session.token}` },
  });
  if (res.status === 401) {
    state.session = null;
    saveSession();
    state.library = loadUserLibrary(null);
    updateAccountUI();
    renderLibrary();
    toast('Session expired — please sign in with Google again.');
  }
}

async function loadLiveStoreCatalog() {
  try {
    const res = await fetchLauncherJson('/api/launcher/catalog');
    if (!res.ok || !res.data) return;
    STORE_CATALOG = Array.isArray(res.data.games) ? res.data.games : [];
    if (activeTab === 'home') renderHome();
    if (activeTab === 'store') renderStore();
    if (activeTab === 'community') renderCommunity();
  } catch { /* offline-safe */ }
}

async function loadAfricaNews(force = false) {
  try {
    const res = await fetchLauncherJson(`/api/news/africa${force ? '?refresh=1' : ''}`);
    if (!res.ok || !res.data) return;
    AFRICA_NEWS = Array.isArray(res.data.items) ? res.data.items : [];
    if (activeTab === 'community') renderCommunity();
  } catch { /* ignore */ }
}

async function loadFriendsFromServer() {
  if (!state.session?.token) {
    FRIENDS = [];
    FRIEND_REQUESTS = [];
    if (activeTab === 'friends') renderFriends();
    return;
  }
  const res = await fetchLauncherJson('/api/launcher/friends', {
    headers: { Authorization: `Bearer ${state.session.token}` },
  });
  if (res.ok && res.data) {
    FRIENDS = Array.isArray(res.data.friends) ? res.data.friends : [];
    FRIEND_REQUESTS = Array.isArray(res.data.pendingRequests) ? res.data.pendingRequests : [];
  }
  if (activeTab === 'friends') renderFriends();
}

async function loadNotifications() {
  const badge = document.getElementById('notif-badge');
  const listEl = document.getElementById('notif-list');
  if (!state.session?.token) {
    NOTIFICATIONS = [];
    badge?.classList.add('hidden');
    if (listEl) listEl.innerHTML = `<div class="notif-item"><p>Sign in with Google to view notifications, invites, messages, and gifts.</p></div>`;
    return;
  }
  const res = await fetchLauncherJson('/api/launcher/notifications', {
    headers: { Authorization: `Bearer ${state.session.token}` },
  });
  if (!res.ok || !res.data) return;
  NOTIFICATIONS = Array.isArray(res.data.notifications) ? res.data.notifications : [];
  const unread = NOTIFICATIONS.filter((n) => !n.read).length;
  if (badge) {
    badge.textContent = String(unread > 99 ? '99+' : unread);
    badge.classList.toggle('hidden', unread === 0);
  }
  if (listEl) {
    listEl.innerHTML = NOTIFICATIONS.length === 0
      ? `<div class="notif-item"><p>You are all caught up.</p></div>`
      : NOTIFICATIONS.map((n) => `
          <div class="notif-item ${n.read ? '' : 'unread'}" data-nid="${esc(n.id)}">
            <strong>${esc(n.title)}</strong>
            <p>${esc(n.body)}</p>
            <span class="micro">${esc(n.fromName || 'EXALT')}${n.createdAt ? ' · ' + new Date(n.createdAt).toLocaleDateString() : ''}</span>
          </div>`).join('');
    listEl.querySelectorAll('[data-nid]').forEach((el) => {
      el.addEventListener('click', async () => {
        const id = el.dataset.nid;
        const target = NOTIFICATIONS.find((x) => x.id === id);
        if (target && !target.read) {
          target.read = true;
          await fetch(`${apiBase()}/api/launcher/notifications/${encodeURIComponent(id)}/read`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${state.session.token}` },
          }).catch(() => {});
          void loadNotifications();
        }
      });
    });
  }
}

async function pullAccountLibraryFromServer() {
  if (!state.session?.token) return;
  const res = await fetchLauncherJson('/api/launcher/library', {
    headers: { Authorization: `Bearer ${state.session.token}` },
  });
  if (res.status === 401) {
    toast('Session expired — please sign in with Google again.');
    return;
  }
  if (!res.ok || !res.data) return;
  const remoteItems = Array.isArray(res.data.items) ? res.data.items : [];
  const localMap = new Map(state.library.map((g) => [g.id, g]));
  for (const r of remoteItems) {
    const existing = localMap.get(r.id);
    if (existing) {
      existing.title = r.title || existing.title;
      existing.cover = r.cover || existing.cover;
      existing.logoUrl = r.logoUrl || existing.logoUrl;
      existing.sha256 = r.sha256 || existing.sha256;
      existing.version = r.version || existing.version;
      existing.lastVerifiedAt = r.lastVerifiedAt || existing.lastVerifiedAt;
      existing.favorite = existing.favorite || r.favorite;
      existing.playtimeSeconds = Math.max(existing.playtimeSeconds || 0, r.playtimeSeconds || 0);
    } else {
      const cat = STORE_CATALOG.find((c) => c.id === r.id);
      localMap.set(r.id, {
        id: r.id,
        title: r.title || cat?.title || 'Untitled',
        source: 'exalt',
        category: cat?.genre || 'Game',
        cover: r.cover || cat?.cover || '',
        logoUrl: r.logoUrl || cat?.logoUrl || '',
        trailerUrl: cat?.trailerUrl || '',
        description: cat?.summary || '',
        installDir: '',
        executablePath: '',
        launchArgs: '',
        downloadUrl: cat?.downloadUrl || '',
        sha256: r.sha256 || cat?.sha256 || '',
        sizeBytes: cat?.sizeBytes || 0,
        version: r.version || cat?.version || '1.0.0',
        favorite: Boolean(r.favorite),
        installed: Boolean(r.installed),
        playtimeSeconds: r.playtimeSeconds || 0,
        lastPlayedAt: null,
        lastVerifiedAt: r.lastVerifiedAt || null,
        addedAt: new Date().toISOString(),
        missingExe: false,
      });
    }
  }
  state.library = Array.from(localMap.values());
  if (!selectedId && state.library[0]) selectedId = state.library[0].id;
  saveLibrary();
  renderLibrary();
}

async function syncLibraryToServer() {
  if (!state.session?.token) { openAuthModal(); return; }
  const res = await fetchLauncherJson('/api/launcher/library/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${state.session.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: state.library.slice(0, 50) }),
  });
  if (!res.ok) { toast(res.error || 'Library sync failed.'); return; }
  await pullAccountLibraryFromServer();
  toast(`Synced ${res.data?.synced ?? state.library.length} game(s).`);
}

// ---- Renderers ----
function renderHome() {
  const box = document.getElementById('home-content');
  const recent = [...state.library].sort((a, b) => (b.lastPlayedAt || b.addedAt || '').localeCompare(a.lastPlayedAt || a.addedAt || '')).slice(0, 6);
  const feat = STORE_CATALOG[0];
  const heroHtml = feat
    ? `<div class="hero-card">
        ${coverMarkup(feat)}
        <div class="hero-scrim">
          <span class="micro lime">Featured Release · ${esc(feat.origin || 'Global')}</span>
          <h1>${esc(feat.title)}</h1>
          <p>${esc(feat.summary)}</p>
          <div class="row-gap">
            <button class="btn-play" id="home-feat-open">VIEW IN LIBRARY</button>
            <button class="btn-ghost" id="home-open-store">Browse Store</button>
          </div>
        </div>
      </div>`
    : '';
  box.innerHTML = `${heroHtml}
    <div class="section-label">Recently Played &amp; Added</div>
    ${recent.length === 0
      ? `<div class="empty-box">Your library is empty. Browse the Store or click <strong>+ Add a Game</strong> at the bottom left.</div>`
      : `<div class="poster-grid">${recent.map((g) => `<button class="poster-card" data-home-open="${esc(g.id)}">${coverMarkup(g)}<div class="poster-cap"><strong>${esc(g.title)}</strong><span>${g.installed ? fmtPlaytime(g.playtimeSeconds) + ' played' : 'Ready to install'}</span></div></button>`).join('')}</div>`}`;
  document.getElementById('home-feat-open')?.addEventListener('click', () => feat && addStoreGameToLibrary(feat.id));
  document.getElementById('home-open-store')?.addEventListener('click', () => navTo('store'));
  box.querySelectorAll('[data-home-open]').forEach((el) => el.addEventListener('click', () => navTo('library', el.dataset.homeOpen)));
}

function renderStore() {
  const hero = document.getElementById('store-hero');
  const feat = STORE_CATALOG[0];
  if (feat) {
    hero.classList.remove('hidden');
    hero.innerHTML = `
      ${coverMarkup(feat)}
      <div class="hero-scrim">
        <span class="micro lime">Featured · ${esc(feat.genre)}</span>
        <h1>${esc(feat.title)}</h1>
        <p>${esc(feat.summary)}</p>
        <div class="row-gap">
          <button class="btn-play install" id="st-feat-btn">INSTALL</button>
          ${feat.trailerUrl && getTrailerEmbed(feat.trailerUrl) ? `<button class="btn-ghost-sm" id="st-feat-trailer">▶ Trailer</button>` : ''}
          <span class="hint">${esc(feat.priceLabel || 'Free')}</span>
        </div>
      </div>`;
    document.getElementById('st-feat-btn')?.addEventListener('click', () => addStoreGameToLibrary(feat.id, true));
    document.getElementById('st-feat-trailer')?.addEventListener('click', () => openTrailerModal(feat.title, feat.trailerUrl));
  } else {
    hero.classList.add('hidden');
  }

  const q = storeSearch.trim().toLowerCase();
  const list = STORE_CATALOG.filter((g) => {
    if (storeFilter === 'african' && !g.isAfrican) return false;
    if (storeFilter === 'international' && g.isAfrican) return false;
    if (storeFilter === 'free' && !g.isFree) return false;
    if (storeFilter === 'paid' && g.isFree) return false;
    if (q && !`${g.title} ${g.developer} ${g.genre} ${g.origin}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const grid = document.getElementById('store-grid');
  grid.innerHTML = STORE_CATALOG.length === 0
    ? `<div class="empty-box" style="grid-column:1/-1;"><h3>No releases available yet</h3><p class="muted" style="margin-top:6px;">Approved games and PC apps appear here automatically.</p></div>`
    : list.length === 0
      ? `<div class="empty-box" style="grid-column:1/-1;">No games match your search.</div>`
      : list.map((g) => {
          const owned = state.library.some((l) => l.id === g.id);
          return `
            <article class="game-card">
              ${coverMarkup(g)}
              <div class="gc-body">
                <span class="micro lime">${esc(g.genre)} · ${esc(g.origin)}</span>
                <h3>${esc(g.title)}</h3>
                <p>${esc(g.summary)}</p>
                <div class="gc-foot">
                  <span class="hint">${esc(g.priceLabel)}</span>
                  <div class="row-gap">
                    ${g.trailerUrl && getTrailerEmbed(g.trailerUrl) ? `<button class="btn-ghost-sm" data-st-trailer="${esc(g.id)}">▶</button>` : ''}
                    <button class="${owned ? 'btn-ghost-sm' : 'btn-lime-sm'}" data-st-add="${esc(g.id)}">${owned ? 'In Library' : 'Install'}</button>
                  </div>
                </div>
              </div>
            </article>`;
        }).join('');
  grid.querySelectorAll('[data-st-add]').forEach((b) => b.addEventListener('click', () => addStoreGameToLibrary(b.dataset.stAdd, true)));
  grid.querySelectorAll('[data-st-trailer]').forEach((b) => b.addEventListener('click', () => {
    const g = STORE_CATALOG.find((c) => c.id === b.dataset.stTrailer);
    if (g?.trailerUrl) openTrailerModal(g.title, g.trailerUrl);
  }));
}

function addStoreGameToLibrary(id, startDownloadIfNew = false) {
  let game = state.library.find((l) => l.id === id);
  const isNew = !game;
  if (!game) {
    const g = STORE_CATALOG.find((c) => c.id === id);
    if (!g) return;
    game = {
      id: g.id, title: g.title, source: 'exalt', category: g.genre,
      cover: g.cover, logoUrl: g.logoUrl || '', trailerUrl: g.trailerUrl || '', description: g.summary,
      installDir: '', executablePath: '', launchArgs: '',
      downloadUrl: g.downloadUrl || '', sha256: g.sha256 || '',
      sizeBytes: g.sizeBytes, version: g.version,
      favorite: false, installed: false, playtimeSeconds: 0,
      lastPlayedAt: null, lastVerifiedAt: null, addedAt: new Date().toISOString(), missingExe: false,
    };
    state.library.unshift(game);
    saveLibrary();
    toast(`${g.title} added to your library.`);
  }
  if (startDownloadIfNew && isNew && game.downloadUrl && tauriCore) {
    void startInstall(game);
    return;
  }
  navTo('library', id);
}

function getFilteredLibrary() {
  const q = libSearch.trim().toLowerCase();
  return state.library.filter((g) => {
    if (libFilter === 'installed' && !g.installed) return false;
    if (libFilter === 'favorites' && !g.favorite) return false;
    if (libCategory !== 'all' && g.category !== libCategory) return false;
    if (q && !`${g.title} ${g.source} ${g.category} ${g.description}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderCategoriesDropdown() {
  const sel = document.getElementById('lib-category');
  const cats = Array.from(new Set(state.library.map((g) => g.category || 'Uncategorized'))).sort();
  sel.innerHTML = `<option value="all">All Collections (${state.library.length})</option>` + cats.map((c) => `<option value="${esc(c)}" ${c === libCategory ? 'selected' : ''}>${esc(c)}</option>`).join('');
}

function renderLibrary() {
  renderCategoriesDropdown();
  const listEl = document.getElementById('lib-list');
  const items = getFilteredLibrary();
  listEl.innerHTML = items.length === 0
    ? `<div style="padding:18px 12px;text-align:center;" class="hint">No games in this view.</div>`
    : items.map((g) => {
        const thumbSrc = logoOrCover(g);
        return `
          <button class="lib-row ${g.installed ? 'installed' : ''} ${selectedId === g.id ? 'active' : ''}" data-sel="${esc(g.id)}">
            ${thumbSrc ? `<img class="lib-thumb" src="${esc(thumbSrc)}" alt="" />` : `<span class="lib-thumb">${esc(g.title.charAt(0).toUpperCase())}</span>`}
            <span class="lib-name">${esc(g.title)}</span>
            <span class="dot ${g.missingExe ? 'warn' : g.installed ? 'on' : ''}"></span>
          </button>`;
      }).join('');
  listEl.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => navTo('library', b.dataset.sel || null)));

  const stage = document.getElementById('lib-stage');
  const game = selectedId ? state.library.find((g) => g.id === selectedId) : null;
  if (!game) {
    if (items.length === 0) {
      stage.innerHTML = `<div class="stage-pad"><div class="empty-box" style="padding:64px 24px;"><h2>Your Library is ready</h2><p class="muted" style="margin:8px auto 20px;max-width:440px;">${state.session ? `Signed in as ${esc(state.session.displayName)}. ` : 'Sign in with Google to sync your games. '}Browse the Store or add installed games from your PC.</p><div class="row-gap" style="justify-content:center;"><button class="btn-lime" id="lib-empty-store">Browse Store</button><button class="btn-ghost" id="lib-empty-add">+ Add a Game</button></div></div></div>`;
      document.getElementById('lib-empty-store')?.addEventListener('click', () => navTo('store'));
      document.getElementById('lib-empty-add')?.addEventListener('click', openAddModal);
      return;
    }
    if (libViewMode === 'list') {
      stage.innerHTML = `<div class="stage-pad"><table class="compact-table"><thead><tr><th>Game</th><th>Collection</th><th>Playtime</th><th>Status</th></tr></thead><tbody>${items.map((g) => `<tr data-open="${esc(g.id)}"><td><strong>${esc(g.title)}</strong></td><td>${esc(g.category)}</td><td class="mono">${fmtPlaytime(g.playtimeSeconds)}</td><td>${g.missingExe ? 'Missing .exe' : g.installed ? 'Ready' : 'Not installed'}</td></tr>`).join('')}</tbody></table></div>`;
    } else {
      stage.innerHTML = `<div class="stage-pad"><div class="section-label">All Games (${items.length})</div><div class="poster-grid">${items.map((g) => `<button class="poster-card" data-open="${esc(g.id)}">${coverMarkup(g)}<div class="poster-cap"><strong>${esc(g.title)}</strong><span>${g.installed ? fmtPlaytime(g.playtimeSeconds) + ' played' : 'Install'}</span></div></button>`).join('')}</div></div>`;
    }
    stage.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => navTo('library', b.dataset.open)));
    return;
  }

  const isRunning = runningMap.has(game.id);
  const logoSrc = safeUrl(game.logoUrl);
  const btnLabel = isRunning ? 'STOP' : game.executablePath ? 'PLAY' : 'INSTALL';
  const btnClass = isRunning ? 'btn-play stop' : game.executablePath ? 'btn-play' : 'btn-play install';
  const verifyLabel = game.verifyStatus === 'mismatch'
    ? `<span class="badge-warn">Verification mismatch</span>`
    : game.lastVerifiedAt
      ? `<span class="badge-verified">Verified</span>`
      : `<span class="hint">Not verified</span>`;

  const catEntry = STORE_CATALOG.find((c) => c.id === game.id);
  const trailerUrl = game.trailerUrl || catEntry?.trailerUrl || '';
  const hasTrailer = Boolean(trailerUrl && getTrailerEmbed(trailerUrl));

  stage.innerHTML = `
    <div class="stage-hero" id="stage-hero-box">
      ${coverMarkup(game)}
      <div class="stage-hero-scrim">
        ${logoSrc ? `<img src="${esc(logoSrc)}" alt="" class="stage-logo" referrerpolicy="no-referrer" />` : ''}
        <span class="micro lime">${esc(game.category || 'Game')}</span>
        <h1>${esc(game.title)}</h1>
      </div>
    </div>
    ${game.missingExe ? `<div class="warn-banner"><span>Game executable was moved or removed.</span><button class="btn-ghost-sm" id="btn-locate-missing">Locate File</button></div>` : ''}
    <div class="action-bar">
      <div class="action-left">
        <button id="btn-main-act" class="${btnClass}">${btnLabel}</button>
        ${hasTrailer ? `<button id="btn-watch-trailer" class="btn-ghost-sm">▶ Watch Trailer</button>` : ''}
        <div class="stats-inline">
          <div><label class="micro">Last Played</label><span>${game.lastPlayedAt ? new Date(game.lastPlayedAt).toLocaleDateString() : 'Never'}</span></div>
          <div><label class="micro">Play Time</label><span class="mono">${fmtPlaytime(game.playtimeSeconds)}</span></div>
          <div><label class="micro">Status</label><span>${isRunning ? 'Running' : game.installed ? 'Ready' : 'Not installed'}</span></div>
        </div>
      </div>
      <div class="action-right">
        <button id="btn-fav" class="btn-ghost-sm">${game.favorite ? '★ Favorited' : '☆ Favorite'}</button>
        <button id="btn-verify-files" class="btn-ghost-sm">Verify Files</button>
        <button id="btn-props" class="btn-ghost-sm">Properties</button>
        ${game.executablePath ? `<button id="btn-shortcut" class="btn-ghost-sm">Shortcut</button>` : ''}
        <button id="btn-remove" class="btn-danger">${game.source === 'exalt' && game.installed ? 'Uninstall' : 'Remove'}</button>
      </div>
    </div>
    <div class="detail-grid">
      <div class="card">
        <h3>About this game</h3>
        <p class="muted" style="line-height:1.65;">${esc(game.description || 'Added to your EXALT Library.')}</p>
        ${hasTrailer ? `<div class="inline-trailer-box" id="inline-trailer-slot"></div>` : ''}
      </div>
      <div class="card">
        <h3>Details</h3>
        <dl>
          <div class="spec-row"><dt>Version</dt><dd class="mono">${esc(game.version || '1.0.0')}</dd></div>
          ${game.sizeBytes > 0 ? `<div class="spec-row"><dt>Size</dt><dd class="mono">${fmtBytes(game.sizeBytes)}</dd></div>` : ''}
          <div class="spec-row"><dt>Files</dt><dd>${verifyLabel}</dd></div>
          <div class="spec-row"><dt>Folder</dt><dd class="mono" style="word-break:break-all;">${esc(game.installDir || 'Not installed')}</dd></div>
        </dl>
      </div>
    </div>
  `;

  document.getElementById('btn-locate-missing')?.addEventListener('click', () => locateExecutableForGame(game));
  document.getElementById('btn-main-act')?.addEventListener('click', () => {
    if (isRunning) stopGame(game);
    else if (game.executablePath) launchGame(game);
    else startInstall(game);
  });
  document.getElementById('btn-watch-trailer')?.addEventListener('click', () => {
    const slot = document.getElementById('inline-trailer-slot');
    const embed = getTrailerEmbed(trailerUrl);
    if (!embed) return;
    if (slot) {
      if (slot.dataset.open === '1') {
        slot.innerHTML = '';
        slot.dataset.open = '0';
      } else {
        slot.dataset.open = '1';
        slot.innerHTML = `<div class="trailer-frame">${
          embed.kind === 'iframe'
            ? `<iframe src="${esc(embed.src)}" title="${esc(game.title)} trailer" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
            : `<video src="${esc(embed.src)}" controls autoplay playsinline></video>`
        }</div>`;
        slot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } else {
      openTrailerModal(game.title, trailerUrl);
    }
  });
  document.getElementById('btn-verify-files')?.addEventListener('click', () => verifyGameFiles(game));
  document.getElementById('btn-fav')?.addEventListener('click', () => { game.favorite = !game.favorite; saveLibrary(); renderLibrary(); });
  document.getElementById('btn-props')?.addEventListener('click', () => openPropsModal(game));
  document.getElementById('btn-shortcut')?.addEventListener('click', () => createShortcut(game));
  document.getElementById('btn-remove')?.addEventListener('click', () => removeOrUninstallGame(game));
}

async function verifyGameFiles(game) {
  if (!tauriCore) { toast('File verification runs inside the desktop EXALT app.'); return; }
  if (!game.executablePath) { toast('Locate the executable first.'); return; }
  try {
    const res = await tauriCore.invoke('verify_file_sha256', { filePath: game.executablePath, expectedSha256: game.sha256 || '' });
    if (res.matches) {
      game.sha256 = game.sha256 || res.sha256;
      game.verifyStatus = 'verified';
      game.lastVerifiedAt = new Date().toISOString();
      toast('All files verified successfully.');
    } else {
      game.verifyStatus = 'mismatch';
      toast('File integrity mismatch detected.');
    }
    saveLibrary();
    renderLibrary();
  } catch (err) { toast(`Verification failed: ${err}`); }
}

async function locateExecutableForGame(game) {
  if (!tauriCore) { toast('Available in the desktop EXALT app.'); return; }
  const picked = await tauriCore.invoke('pick_executable_file').catch(() => null);
  if (picked) {
    game.executablePath = picked; game.installed = true; game.missingExe = false;
    saveLibrary(); renderLibrary(); toast('Executable updated.');
  }
}

async function launchGame(game) {
  if (!tauriCore) { toast('Install EXALT on Windows to launch games directly.'); return; }
  try {
    await tauriCore.invoke('launch_game_with_options', {
      gameId: game.id, executablePath: game.executablePath,
      launchArgs: game.launchArgs || null, workingDir: game.installDir || null,
    });
    game.lastPlayedAt = new Date().toISOString(); game.missingExe = false;
    runningMap.set(game.id, 0);
    saveLibrary(); renderLibrary();
    void updateDiscordPresence(`Playing ${game.title}`, 'In game via EXALT', Math.floor(Date.now() / 1000), game.title);
    toast(`Launching ${game.title}...`);
  } catch (err) {
    game.missingExe = true; saveLibrary(); renderLibrary(); toast(String(err));
  }
}

async function stopGame(game) {
  if (!tauriCore) return;
  await tauriCore.invoke('stop_game', { gameId: game.id }).catch(() => {});
  runningMap.delete(game.id);
  renderLibrary();
  refreshDiscordForCurrentView();
  toast(`Stopped ${game.title}.`);
}

async function createShortcut(game) {
  if (!tauriCore) { toast('Desktop shortcuts run inside the Windows launcher.'); return; }
  try {
    await tauriCore.invoke('create_desktop_shortcut', {
      gameName: game.title, executablePath: game.executablePath,
      workingDir: game.installDir || null, launchArgs: game.launchArgs || null,
    });
    toast(`Desktop shortcut created for ${game.title}.`);
  } catch (err) { toast(String(err)); }
}

async function removeOrUninstallGame(game) {
  if (game.source === 'exalt' && game.installed && game.installDir && tauriCore) {
    await tauriCore.invoke('uninstall_game', { installDir: game.installDir }).catch(() => {});
    game.installed = false; game.executablePath = '';
    saveLibrary(); renderLibrary(); toast(`${game.title} uninstalled.`); return;
  }
  state.library = state.library.filter((g) => g.id !== game.id);
  selectedId = state.library[0]?.id || null;
  saveLibrary(); renderLibrary(); toast(`${game.title} removed.`);
}

function extractUploadIdFromDownloadUrl(rawUrl) {
  const match = String(rawUrl || '').match(/\/api\/games\/([^/?#]+)\/download/i);
  return match ? decodeURIComponent(match[1]) : null;
}

async function startInstall(game) {
  const activeJob = downloads.find((d) => d.gameId === game.id && ['downloading', 'verifying', 'extracting'].includes(d.status));
  if (activeJob) { navTo('downloads'); toast(`${game.title} is already downloading.`); return; }

  let urlToUse = String(game.downloadUrl || '').trim();
  const hostedId = extractUploadIdFromDownloadUrl(urlToUse);
  const isExaltHosted = Boolean(hostedId) || urlToUse.startsWith('/api/games/');

  if (isExaltHosted || (!urlToUse && game.id)) {
    if (!state.session?.token) {
      openAuthModal();
      toast('Sign in with Google to download this game.');
      return;
    }
    const ticketTargetId = hostedId || game.id;
    const tr = await fetchLauncherJson(`/api/games/${encodeURIComponent(ticketTargetId)}/launcher-ticket`, {
      method: 'POST', headers: { Authorization: `Bearer ${state.session.token}` },
    });
    if (!tr.ok || !tr.data?.launcherDownloadUrl) {
      toast(tr.error || 'Could not start download.');
      return;
    }
    urlToUse = `${apiBase()}${tr.data.launcherDownloadUrl}`;
  }

  const isLocalHttp = urlToUse.startsWith('http://localhost:') || urlToUse.startsWith('http://127.0.0.1:');
  if (!tauriCore) {
    if (!urlToUse) { toast('No downloadable build attached to this release.'); return; }
    const job = {
      gameId: game.id, title: game.title, cover: game.cover || game.logoUrl || '',
      status: 'done', paused: false, downloaded: game.sizeBytes || 1, total: game.sizeBytes || 1,
      lastBytes: 0, lastAt: Date.now(), eta: '—',
      message: 'Ready in desktop launcher.',
    };
    downloads = [job, ...downloads.filter((d) => d.gameId !== game.id)];
    navTo('downloads'); renderDownloads();
    await openExternalUrl(urlToUse);
    toast(`Starting download for ${game.title}...`);
    return;
  }

  if (!urlToUse.startsWith('https://') && !isLocalHttp) {
    openPropsModal(game); toast('Attach a valid HTTPS build URL first.'); return;
  }

  const safeFolder = String(game.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  const destDir = `${state.settings.installDir}\\${safeFolder}`;
  const job = {
    gameId: game.id, title: game.title, cover: game.cover || game.logoUrl || '',
    status: 'downloading', paused: false, downloaded: 0, total: game.sizeBytes || 0,
    lastBytes: 0, lastAt: Date.now(), eta: 'Calculating...', message: 'Downloading files...',
  };
  downloads = [job, ...downloads.filter((d) => d.gameId !== game.id)];
  navTo('downloads'); renderDownloads();
  try {
    const sha = await tauriCore.invoke('install_game_package', {
      gameId: game.id, downloadUrl: urlToUse, installDir: destDir, expectedSha256: game.sha256 || null,
    });
    job.status = 'done'; job.downloaded = job.total || job.downloaded; job.eta = '—';
    job.message = 'Installed and ready to play.';
    game.installed = true; game.installDir = destDir; game.sha256 = sha;
    game.lastVerifiedAt = new Date().toISOString(); game.verifyStatus = 'verified'; game.missingExe = false;
    const inspected = await tauriCore.invoke('inspect_game_folder', { folderPath: destDir }).catch(() => null);
    if (inspected?.executables?.length) { game.executablePath = inspected.executables[0]; game.sizeBytes = inspected.size_bytes; }
    saveLibrary();
    if (activeTab === 'library') renderLibrary();
    toast(`${game.title} is installed and ready to play!`);
  } catch (err) {
    job.status = 'error'; job.eta = '—'; job.message = String(err); toast(String(err));
  }
  renderDownloads();
}

function renderDownloads() {
  const activeCount = downloads.filter((d) => ['downloading', 'verifying', 'extracting'].includes(d.status)).length;
  const badge = document.getElementById('nav-dl-badge');
  badge.textContent = String(downloads.length);
  badge.classList.toggle('hidden', downloads.length === 0);
  document.getElementById('dl-status').textContent = activeCount > 0 ? `Downloading (${activeCount})` : 'Idle';
  document.getElementById('bar-dl-text').textContent = activeCount > 0 ? `Downloading ${activeCount} game(s)...` : 'Manage Downloads';
  document.getElementById('bar-dot').className = `dot ${activeCount > 0 ? 'on' : ''}`;

  const max = Math.max(5, ...speedHistory);
  const pts = speedHistory.map((v, i) => `${((i / (speedHistory.length - 1)) * 360).toFixed(1)},${(60 - (v / max) * 52).toFixed(1)}`);
  document.getElementById('spark-line').setAttribute('points', pts.join(' '));
  document.getElementById('spark-fill').setAttribute('points', `0,66 ${pts.join(' ')} 360,66`);

  const el = document.getElementById('downloads-list');
  el.innerHTML = downloads.length === 0
    ? `<div class="empty-box">No downloads queued. Pick a game from the Store or Library to install.</div>`
    : downloads.map((d) => {
        const pct = d.total > 0 ? Math.min(100, Math.round((d.downloaded / d.total) * 100)) : d.status === 'done' ? 100 : 0;
        const label = d.paused ? 'PAUSED' : d.status === 'verifying' ? 'VERIFYING' : d.status === 'extracting' ? 'INSTALLING' : d.status === 'done' ? 'COMPLETE' : d.status.toUpperCase();
        const libGame = state.library.find((g) => g.id === d.gameId);
        let actions = '';
        if (d.status === 'downloading') actions = `<button class="btn-ghost-sm" data-pause="${esc(d.gameId)}">${d.paused ? 'Resume' : 'Pause'}</button><button class="btn-danger" data-cancel="${esc(d.gameId)}">Cancel</button>`;
        else if (d.status === 'done') actions = `${libGame?.executablePath ? `<button class="btn-lime-sm" data-play-dl="${esc(d.gameId)}">Play</button>` : `<button class="btn-ghost-sm" data-open-dl="${esc(d.gameId)}">Open</button>`}<button class="btn-ghost-sm" data-dismiss="${esc(d.gameId)}">Clear</button>`;
        else if (d.status === 'error') actions = `<button class="btn-lime-sm" data-retry-dl="${esc(d.gameId)}">Retry</button><button class="btn-ghost-sm" data-dismiss="${esc(d.gameId)}">Remove</button>`;
        return `
          <div class="dl-row">
            ${coverMarkup(d)}
            <div>
              <strong>${esc(d.title)}</strong>
              <div class="hint mono">${label} · ${fmtBytes(d.downloaded)} / ${fmtBytes(d.total)} (${pct}%) · ETA ${d.eta}</div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
              <div class="hint">${esc(d.message)}</div>
            </div>
            <div class="row-gap">${actions}</div>
          </div>`;
      }).join('');

  el.querySelectorAll('[data-pause]').forEach((b) => b.addEventListener('click', async () => {
    const job = downloads.find((x) => x.gameId === b.dataset.pause);
    if (!job || !tauriCore) return;
    job.paused = !job.paused;
    await tauriCore.invoke(job.paused ? 'pause_download' : 'resume_download', { gameId: job.gameId }).catch(() => {});
    renderDownloads();
  }));
  el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    if (tauriCore) await tauriCore.invoke('cancel_download', { gameId: b.dataset.cancel }).catch(() => {});
  }));
  el.querySelectorAll('[data-play-dl]').forEach((b) => b.addEventListener('click', () => {
    const game = state.library.find((x) => x.id === b.dataset.playDl);
    if (game) void launchGame(game);
  }));
  el.querySelectorAll('[data-open-dl]').forEach((b) => b.addEventListener('click', () => navTo('library', b.dataset.openDl)));
  el.querySelectorAll('[data-retry-dl]').forEach((b) => b.addEventListener('click', () => {
    const game = state.library.find((x) => x.id === b.dataset.retryDl);
    if (game) void startInstall(game);
  }));
  el.querySelectorAll('[data-dismiss]').forEach((b) => b.addEventListener('click', () => {
    downloads = downloads.filter((x) => x.gameId !== b.dataset.dismiss);
    renderDownloads();
  }));
}

function resolveLauncherNewsImg(item, idx) {
  const localPool = ['./news/esports.jpg', './news/indie_dev.jpg', './news/expo.jpg', './news/console_mobile.jpg'];
  if (item?.imageUrl && /^https?:\/\//i.test(item.imageUrl)) return item.imageUrl;
  if (item?.imageUrl && item.imageUrl.startsWith('/news/')) return `.${item.imageUrl}`;
  const hay = `${item?.title || ''} ${item?.category || ''}`;
  if (/esport|tournament|arena|league|cup/i.test(hay)) return './news/esports.jpg';
  if (/expo|event|summit|showcase/i.test(hay)) return './news/expo.jpg';
  if (/studio|indie|dev/i.test(hay)) return './news/indie_dev.jpg';
  return localPool[idx % localPool.length];
}

function renderCommunity() {
  const sliderEl = document.getElementById('africa-news-slider');
  const newsEl = document.getElementById('africa-news-list');
  const slides = AFRICA_NEWS.slice(0, 6);
  if (africaSlideIdx >= slides.length) africaSlideIdx = 0;

  if (sliderEl) {
    sliderEl.innerHTML = slides.length === 0 ? '' : `
      <div class="news-slide-stage">
        ${slides.map((item, idx) => {
          const img = resolveLauncherNewsImg(item, idx);
          const fallback = ['./news/esports.jpg', './news/indie_dev.jpg', './news/expo.jpg', './news/console_mobile.jpg'][idx % 4];
          return `<article class="news-slide ${idx === africaSlideIdx ? 'active' : ''}">
            <img src="${esc(img)}" alt="${esc(item.title)}" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${fallback}'" />
            <div class="news-slide-scrim"></div>
            <div class="news-slide-body">
              <span class="micro lime">${esc(item.source)} · ${esc(item.region || 'Africa')}</span>
              <h3>${esc(item.title)}</h3>
              <p>${esc(item.summary)}</p>
              <div class="news-slide-actions">
                <a class="btn-lime-sm" href="${esc(safeUrl(item.url))}" target="_blank" rel="noopener noreferrer">Read Story</a>
                <span class="hint">${String(idx + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}</span>
              </div>
            </div>
          </article>`;
        }).join('')}
        ${slides.length > 1 ? `<button type="button" class="news-nav-btn prev" id="news-prev">‹</button><button type="button" class="news-nav-btn next" id="news-next">›</button>` : ''}
      </div>
      ${slides.length > 1 ? `<div class="news-dots">${slides.map((_s, idx) => `<button type="button" class="news-dot ${idx === africaSlideIdx ? 'active' : ''}" data-ndot="${idx}"></button>`).join('')}</div>` : ''}`;
    const applySlide = (nextIdx) => {
      africaSlideIdx = (nextIdx + slides.length) % slides.length;
      sliderEl.querySelectorAll('.news-slide').forEach((n, i) => n.classList.toggle('active', i === africaSlideIdx));
      sliderEl.querySelectorAll('.news-dot').forEach((n, i) => n.classList.toggle('active', i === africaSlideIdx));
    };
    sliderEl.querySelector('#news-prev')?.addEventListener('click', () => applySlide(africaSlideIdx - 1));
    sliderEl.querySelector('#news-next')?.addEventListener('click', () => applySlide(africaSlideIdx + 1));
    sliderEl.querySelectorAll('[data-ndot]').forEach((d) => d.addEventListener('click', () => applySlide(Number(d.dataset.ndot) || 0)));
    if (africaSlideTimer) clearInterval(africaSlideTimer);
    if (slides.length > 1) africaSlideTimer = setInterval(() => { if (activeTab === 'community') applySlide(africaSlideIdx + 1); }, 6500);
  }

  if (newsEl) {
    newsEl.innerHTML = AFRICA_NEWS.slice(0, 6).map((item, idx) => {
      const img = resolveLauncherNewsImg(item, idx);
      const fallback = ['./news/esports.jpg', './news/indie_dev.jpg', './news/expo.jpg', './news/console_mobile.jpg'][idx % 4];
      return `<article class="game-card"><img class="news-card-img" src="${esc(img)}" alt="" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${fallback}'" /><div class="gc-body"><span class="micro lime">${esc(item.source)}</span><h3>${esc(item.title)}</h3><p>${esc(item.summary)}</p></div></article>`;
    }).join('');
  }
  const el = document.getElementById('community-feed');
  el.innerHTML = STORE_CATALOG.slice(0, 6).map((g) => `<article class="game-card">${coverMarkup(g)}<div class="gc-body"><span class="micro lime">${esc(g.developer)}</span><h3>${esc(g.title)}</h3><p>${esc(g.summary)}</p></div></article>`).join('');
}

function renderFriends() {
  const el = document.getElementById('friends-content');
  if (!state.session?.uid) {
    el.innerHTML = `
      <h2 class="view-heading">Friends &amp; Social</h2>
      <p class="muted" style="margin-bottom:18px;">Sign in with Google to view your friends, chat, browse wishlists, family sharing, and gifts.</p>
      <div class="empty-box" style="padding:48px 24px;">
        <button class="btn-lime" id="fr-signin-btn">Sign in with Google</button>
      </div>`;
    document.getElementById('fr-signin-btn')?.addEventListener('click', openAuthModal);
    return;
  }

  el.innerHTML = `
    <div class="toolbar">
      <div>
        <h2 class="view-heading">Friends (${FRIENDS.length})</h2>
        <p class="muted">Connected with your EXALT account.</p>
      </div>
      <div class="row-gap">
        <button class="btn-ghost-sm" id="fr-refresh-btn">Refresh</button>
        <button class="btn-lime-sm" id="fr-open-web">Open Chat, Family &amp; Gifts</button>
      </div>
    </div>
    ${FRIEND_REQUESTS.length > 0 ? `<div class="section-label">Pending Requests (${FRIEND_REQUESTS.length})</div><div class="friends-grid">${FRIEND_REQUESTS.map((r) => `<div class="friend-card"><div class="friend-left"><div class="friend-avatar">${esc(r.fromName.charAt(0).toUpperCase())}</div><strong>${esc(r.fromName)}</strong></div><span class="status-tag ok">Pending</span></div>`).join('')}</div>` : ''}
    <div class="section-label">Your Friends</div>
    ${FRIENDS.length === 0
      ? `<div class="empty-box">No accepted friends yet. Search usernames on EXALT Web to add your squad.</div>`
      : `<div class="friends-grid">${FRIENDS.map((f) => `<div class="friend-card"><div class="friend-left"><div class="friend-avatar">${esc(f.displayName.charAt(0).toUpperCase())}</div><div><strong>${esc(f.displayName)}</strong><div class="hint" style="font-size:11px;">Friend</div></div></div><button class="btn-ghost-sm" data-fr-web="${esc(f.uid)}">Chat</button></div>`).join('')}</div>`}`;
  document.getElementById('fr-refresh-btn')?.addEventListener('click', () => void loadFriendsFromServer());
  document.getElementById('fr-open-web')?.addEventListener('click', () => void openExternalUrl(apiBase()));
  el.querySelectorAll('[data-fr-web]').forEach((b) => b.addEventListener('click', () => void openExternalUrl(apiBase())));
}

function renderProfile() {
  const totalSec = state.library.reduce((sum, g) => sum + (g.playtimeSeconds || 0), 0);
  const installedCount = state.library.filter((g) => g.installed).length;
  const session = state.session;
  const profile = session?.profile;
  document.getElementById('profile-content').innerHTML = `
    <div class="toolbar">
      <div>
        <h2 class="view-heading">${esc(session?.displayName || 'Guest Player')}</h2>
        <p class="muted">${session ? esc(session.email) : 'Sign in with Google to sync your library across devices.'}</p>
      </div>
      ${session ? `<div class="row-gap"><button class="btn-ghost" id="prof-switch">Switch account</button><button class="btn-danger" id="prof-signout">Sign out</button></div>` : `<button class="btn-lime" id="prof-signin">Sign in with Google</button>`}
    </div>
    ${profile ? `<div class="card" style="margin-bottom:16px;"><h3>EXALT Player Profile</h3><p class="muted">Username: <strong>${esc(profile.username)}</strong> · Player ID: <span class="mono">${esc(profile.playerId)}</span></p><p class="micro">Member since ${esc(new Date(profile.createdAt).toLocaleDateString())}</p></div>` : ''}
    <div class="art-grid">
      <div class="card"><h3>Games in Library</h3><strong style="font-size:30px;" class="mono">${state.library.length}</strong></div>
      <div class="card"><h3>Installed on PC</h3><strong style="font-size:30px;" class="mono">${installedCount}</strong></div>
      <div class="card"><h3>Total Play Time</h3><strong style="font-size:30px;" class="mono">${fmtPlaytime(totalSec)}</strong></div>
      <div class="card"><h3>Friends</h3><strong style="font-size:30px;" class="mono">${FRIENDS.length}</strong></div>
    </div>`;
  document.getElementById('prof-signin')?.addEventListener('click', openAuthModal);
  document.getElementById('prof-switch')?.addEventListener('click', openAuthModal);
  document.getElementById('prof-signout')?.addEventListener('click', signOutAccount);
}

// ---- Modals & Google Sign-In ----
function openAddModal() { document.getElementById('add-modal').classList.remove('hidden'); }
function closeAddModal() { document.getElementById('add-modal').classList.add('hidden'); }
function openPropsModal(game) {
  editingId = game.id;
  document.getElementById('props-title').textContent = `${game.title} — Properties`;
  document.getElementById('pr-name').value = game.title || '';
  document.getElementById('pr-cat').value = game.category || '';
  document.getElementById('pr-cover').value = game.cover || '';
  document.getElementById('pr-exe').value = game.executablePath || '';
  document.getElementById('pr-args').value = game.launchArgs || '';
  document.getElementById('pr-url').value = game.downloadUrl || '';
  document.getElementById('pr-sha').value = game.sha256 || '';
  document.getElementById('pr-desc').value = game.description || '';
  document.getElementById('props-modal').classList.remove('hidden');
}

function openAuthModal() {
  document.getElementById('auth-msg').textContent = '';
  document.getElementById('pair-code-box').classList.add('hidden');
  document.getElementById('pair-start-box').classList.remove('hidden');
  document.getElementById('auth-modal').classList.remove('hidden');
}

function closeAuthModal() {
  if (pairPollTimer) { clearInterval(pairPollTimer); pairPollTimer = null; }
  document.getElementById('auth-modal').classList.add('hidden');
}

async function applySignedInSession(session, showWelcome = true) {
  const firebaseRefreshToken = typeof session.firebaseRefreshToken === 'string'
    ? session.firebaseRefreshToken
    : '';
  if (tauriCore && firebaseRefreshToken) {
    await tauriCore.invoke('store_firebase_refresh_token', { refreshToken: firebaseRefreshToken });
  }
  const safeSession = { ...session };
  delete safeSession.firebaseRefreshToken;
  const previousToken = state.session?.token;
  if (previousToken && previousToken !== safeSession.token) {
    await fetch(`${apiBase()}/api/launcher/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${previousToken}` },
    }).catch(() => {});
  }
  state.session = safeSession;
  saveSession();
  state.library = loadUserLibrary(safeSession.uid);
  selectedId = state.library[0]?.id || null;
  updateAccountUI();
  closeAuthModal();
  renderLibrary();
  if (activeTab === 'profile') renderProfile();
  if (activeTab === 'friends') renderFriends();
  await Promise.all([pullAccountLibraryFromServer(), loadNotifications(), loadFriendsFromServer()]);
  if (showWelcome) toast(`Welcome, ${safeSession.displayName}!`);
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createLauncherSession(firebaseSession) {
  const result = await fetchLauncherJson('/api/launcher/auth/direct', {
    method: 'POST',
    headers: { Authorization: `Bearer ${firebaseSession.idToken}` },
  });
  if (!result.ok || !result.data?.session) {
    document.getElementById('auth-msg').textContent =
      result.error || 'EXALT could not create your account session. Please try again.';
    return null;
  }
  return result.data.session;
}

async function startDevicePairing() {
  const button = document.getElementById('btn-start-google-pair');
  const msg = document.getElementById('auth-msg');
  button.disabled = true;
  try {
    await startGooglePairing();
  } catch (error) {
    msg.textContent = String(error || 'Could not start device sign-in. Please try again.');
  } finally {
    button.disabled = false;
  }
}

async function startGooglePairing() {
  const msg = document.getElementById('auth-msg');
  msg.textContent = 'Starting secure Google sign-in...';

  // If embedded inside EXALT Web, ask the parent page for instant handoff first
  if (window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: 'exalt:launcher-ready' }, window.location.origin); } catch { /* ignore */ }
  }

  const res = await fetchLauncherJson('/api/launcher/auth/start', { method: 'POST' });
  if (!res.ok || !res.data?.code || !res.data?.deviceCode) {
    msg.textContent = res.error || 'Could not reach EXALT sign-in server. Please try again.';
    return;
  }
  const data = res.data;
  const deviceCode = data.deviceCode;
  const webAppBase = IS_BROWSER_HTTP ? window.location.origin : EXALT_WEB_APP_URL;
  currentVerifyUrl = new URL(data.verifyPath || `/?launcherCode=${data.code}&autoGoogle=1`, webAppBase).toString();
  document.getElementById('pair-start-box').classList.add('hidden');
  document.getElementById('pair-code-box').classList.remove('hidden');
  document.getElementById('pair-code-value').textContent = data.code;
  document.getElementById('pair-verify-url').value = currentVerifyUrl;
  msg.textContent = 'Opening Google Sign-In in your browser... Waiting for confirmation.';

  // Automatically launch system browser in desktop EXALT.exe
  if (tauriCore) {
    await openExternalUrl(currentVerifyUrl);
  }

  if (pairPollTimer) clearInterval(pairPollTimer);
  pairPollTimer = setInterval(async () => {
    const pr = await fetchLauncherJson('/api/launcher/auth/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceCode, includeRefreshToken: Boolean(tauriCore) }),
    });
    if (!pr.ok || !pr.data) return;
    if (pr.data.status === 'approved' && pr.data.session?.token) {
      clearInterval(pairPollTimer);
      pairPollTimer = null;
      if (tauriCore && typeof pr.data.firebaseRefreshToken !== 'string') {
        msg.textContent = 'Device approval expired before the secure credential arrived. Start a new sign-in.';
        document.getElementById('pair-code-box').classList.add('hidden');
        document.getElementById('pair-start-box').classList.remove('hidden');
        return;
      }
      try {
        await applySignedInSession({
          ...pr.data.session,
          ...(typeof pr.data.firebaseRefreshToken === 'string'
            ? { firebaseRefreshToken: pr.data.firebaseRefreshToken }
            : {}),
        });
      } catch (error) {
        msg.textContent = `Could not securely save the device session: ${error}`;
        document.getElementById('pair-code-box').classList.add('hidden');
        document.getElementById('pair-start-box').classList.remove('hidden');
      }
    } else if (pr.data.status === 'expired') {
      clearInterval(pairPollTimer);
      pairPollTimer = null;
      msg.textContent = 'Code expired. Click Continue in your browser to start again.';
      document.getElementById('pair-code-box').classList.add('hidden');
      document.getElementById('pair-start-box').classList.remove('hidden');
    }
  }, 1500);
}

window.addEventListener('message', async (ev) => {
  if (ev.origin !== window.location.origin) return;
  const data = ev.data;
  if (data?.type === 'exalt:launcher-session' && data.session?.token && data.session?.uid) {
    if (state.session?.uid === data.session.uid && state.session?.token === data.session.token) return;
    await applySignedInSession(data.session);
  }
});

if (window.parent && window.parent !== window) {
  try { window.parent.postMessage({ type: 'exalt:launcher-ready' }, window.location.origin); } catch { /* ignore */ }
}

async function signOutAccount() {
  const token = state.session?.token;
  if (token) {
    await fetch(`${apiBase()}/api/launcher/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  }
  let credentialError = '';
  if (tauriCore) {
    try {
      await tauriCore.invoke('clear_firebase_session');
    } catch (error) {
      credentialError = ` Could not clear the saved Windows credential: ${error}`;
    }
  }
  state.session = null;
  saveSession();
  state.library = loadUserLibrary(null);
  selectedId = state.library[0]?.id || null;
  NOTIFICATIONS = [];
  FRIENDS = [];
  FRIEND_REQUESTS = [];
  updateAccountUI();
  void loadNotifications();
  renderLibrary();
  if (activeTab === 'profile') renderProfile();
  if (activeTab === 'friends') renderFriends();
  toast(credentialError ? `Signed out locally.${credentialError}` : 'Signed out.');
}

async function refreshDisk() {
  const b = document.getElementById('disk-badge');
  const d = document.getElementById('dl-disk');
  const info = document.getElementById('set-disk-info');
  if (!tauriCore) {
    b.textContent = 'Web Client';
    d.textContent = 'Desktop';
    info.textContent = 'Real drive storage shows inside the Windows launcher.';
    return;
  }
  try {
    const res = await tauriCore.invoke('get_available_disk_space', { targetDir: state.settings.installDir });
    b.textContent = `${fmtBytes(res.available_bytes)} free`;
    d.textContent = fmtBytes(res.available_bytes);
    info.textContent = `${fmtBytes(res.available_bytes)} available of ${fmtBytes(res.total_bytes)} on ${res.mount}`;
  } catch (err) { b.textContent = 'Storage ready'; info.textContent = String(err); }
}

function hydrateSettings() {
  document.getElementById('set-dir').value = state.settings.installDir;
  document.getElementById('set-limit').value = state.settings.speedLimit;
  document.getElementById('set-lang').value = state.settings.lang;
  document.getElementById('set-auto-update').checked = state.settings.autoUpdate;
  document.getElementById('set-startup').checked = state.settings.startup;
  document.getElementById('set-notifs').checked = state.settings.notifs;
  document.getElementById('set-discord-enabled').checked = state.settings.discordEnabled !== false;
  document.getElementById('set-discord-state').value = state.settings.discordState || 'Browsing EXALT';
}

// ---- Event Wiring ----
document.querySelectorAll('.ptab').forEach((b) => b.addEventListener('click', () => navTo(b.dataset.tab)));
document.getElementById('brand-home').addEventListener('click', () => navTo('home'));
document.getElementById('btn-lib-home').addEventListener('click', () => navTo('library', null));
document.getElementById('btn-open-settings').addEventListener('click', () => navTo('settings'));
document.getElementById('btn-footer-friends').addEventListener('click', () => navTo('friends'));
document.getElementById('btn-back').addEventListener('click', () => { if (historyIdx > 0) { historyIdx -= 1; applyTab(historyStack[historyIdx].tab, historyStack[historyIdx].id); } });
document.getElementById('btn-fwd').addEventListener('click', () => { if (historyIdx < historyStack.length - 1) { historyIdx += 1; applyTab(historyStack[historyIdx].tab, historyStack[historyIdx].id); } });
document.getElementById('bar-dl-btn').addEventListener('click', () => navTo('downloads'));
document.getElementById('btn-rail-add').addEventListener('click', openAddModal);
document.getElementById('btn-top-add').addEventListener('click', openAddModal);
document.getElementById('btn-account-chip').addEventListener('click', () => {
  if (!state.session?.uid) {
    openAuthModal();
    return;
  }
  const menu = document.getElementById('account-menu');
  menu.classList.toggle('hidden');
  document.getElementById('btn-account-chip').setAttribute('aria-expanded', String(!menu.classList.contains('hidden')));
});
document.getElementById('account-menu-signin').addEventListener('click', () => {
  closeAccountMenu();
  openAuthModal();
});
document.getElementById('account-menu-profile').addEventListener('click', () => {
  closeAccountMenu();
  navTo('profile');
});
document.getElementById('account-menu-switch').addEventListener('click', () => {
  closeAccountMenu();
  openAuthModal();
});
document.getElementById('account-menu-signout').addEventListener('click', () => {
  closeAccountMenu();
  void signOutAccount();
});
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && !event.target.closest('.account-wrap')) {
    closeAccountMenu();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeAccountMenu();
});

document.getElementById('btn-notifs').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = document.getElementById('notif-popover');
  pop.classList.toggle('hidden');
  if (!pop.classList.contains('hidden')) void loadNotifications();
});
document.getElementById('btn-refresh-notifs').addEventListener('click', () => void loadNotifications());
document.addEventListener('click', (e) => { if (!e.target.closest('.notif-wrap')) document.getElementById('notif-popover')?.classList.add('hidden'); });
document.getElementById('btn-refresh-news').addEventListener('click', () => void loadAfricaNews(true));

document.querySelectorAll('[data-lfilter]').forEach((b) => b.addEventListener('click', () => {
  libFilter = b.dataset.lfilter;
  document.querySelectorAll('[data-lfilter]').forEach((x) => x.classList.toggle('active', x === b));
  renderLibrary();
}));
document.getElementById('lib-category').addEventListener('change', (e) => { libCategory = e.target.value; renderLibrary(); });
document.getElementById('lib-search').addEventListener('input', (e) => { libSearch = e.target.value; renderLibrary(); });
document.getElementById('btn-view-mode').addEventListener('click', (e) => {
  libViewMode = libViewMode === 'grid' ? 'list' : 'grid';
  e.target.textContent = libViewMode === 'grid' ? 'List' : 'Grid';
  selectedId = null;
  renderLibrary();
});

document.querySelectorAll('[data-sfilter]').forEach((b) => b.addEventListener('click', () => {
  storeFilter = b.dataset.sfilter;
  document.querySelectorAll('[data-sfilter]').forEach((x) => x.classList.toggle('active', x === b));
  renderStore();
}));
document.getElementById('store-search').addEventListener('input', (e) => { storeSearch = e.target.value; renderStore(); });

// Add Game Modal
document.getElementById('btn-close-add').addEventListener('click', closeAddModal);
document.getElementById('btn-cancel-add').addEventListener('click', closeAddModal);
document.querySelectorAll('.mtab').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.mtab').forEach((x) => x.classList.toggle('active', x === b));
  document.getElementById('mtab-manual').classList.toggle('hidden', b.dataset.mtab !== 'manual');
  document.getElementById('mtab-scan').classList.toggle('hidden', b.dataset.mtab !== 'scan');
}));
document.getElementById('btn-browse-exe').addEventListener('click', async () => {
  if (!tauriCore) { toast('Run the Windows desktop launcher to browse files.'); return; }
  const picked = await tauriCore.invoke('pick_executable_file').catch(() => null);
  if (picked) {
    document.getElementById('ag-exe').value = picked;
    const parts = picked.split(/[\\/]/); parts.pop();
    if (!document.getElementById('ag-dir').value) document.getElementById('ag-dir').value = parts.join('\\');
    if (!document.getElementById('ag-title').value && parts.length) document.getElementById('ag-title').value = parts[parts.length - 1];
  }
});
document.getElementById('btn-browse-folder').addEventListener('click', async () => {
  if (!tauriCore) { toast('Run the Windows desktop launcher to scan folders.'); return; }
  const folder = await tauriCore.invoke('pick_game_folder').catch(() => null);
  if (!folder) return;
  const info = await tauriCore.invoke('inspect_game_folder', { folderPath: folder }).catch(() => null);
  if (!info) return;
  document.getElementById('ag-dir').value = info.folder_path;
  if (info.executables.length) document.getElementById('ag-exe').value = info.executables[0];
  if (!document.getElementById('ag-title').value) {
    const segs = info.folder_path.split(/[\\/]/).filter(Boolean);
    document.getElementById('ag-title').value = segs[segs.length - 1] || '';
  }
  toast(`Found ${info.executables.length} executable(s).`);
});
document.getElementById('btn-confirm-add').addEventListener('click', () => {
  const title = document.getElementById('ag-title').value.trim();
  const exe = document.getElementById('ag-exe').value.trim();
  if (!title || !exe) { toast('Game name and executable path are required.'); return; }
  const id = `local-${Date.now()}`;
  state.library.unshift({
    id, title, source: document.getElementById('ag-source').value,
    category: document.getElementById('ag-cat').value.trim() || 'Imported',
    cover: document.getElementById('ag-cover').value.trim(), logoUrl: '',
    description: document.getElementById('ag-desc').value.trim(),
    installDir: document.getElementById('ag-dir').value.trim(),
    executablePath: exe, launchArgs: document.getElementById('ag-args').value.trim(),
    downloadUrl: '', sha256: '', sizeBytes: 0, version: 'local',
    favorite: false, installed: true, playtimeSeconds: 0,
    lastPlayedAt: null, lastVerifiedAt: null, addedAt: new Date().toISOString(), missingExe: false,
  });
  saveLibrary(); closeAddModal(); navTo('library', id); toast(`${title} added.`);
});
document.getElementById('btn-run-scan').addEventListener('click', async () => {
  const out = document.getElementById('scan-results');
  if (!tauriCore) { out.innerHTML = `<div class="empty-box">Open EXALT on Windows to scan Steam, Epic, and GOG installs.</div>`; return; }
  out.innerHTML = `<div class="hint">Scanning installed games...</div>`;
  const found = await tauriCore.invoke('detect_installed_store_games').catch(() => []);
  if (!found.length) { out.innerHTML = `<div class="empty-box">No installed games detected automatically.</div>`; return; }
  out.innerHTML = found.map((g, i) => `<div class="scan-row"><div><strong>${esc(g.title)}</strong><div class="hint">${esc(g.source.toUpperCase())} · ${fmtBytes(g.size_bytes)}</div></div><button class="btn-lime-sm" data-imp="${i}">Import</button></div>`).join('');
  out.querySelectorAll('[data-imp]').forEach((b) => b.addEventListener('click', () => {
    const g = found[Number(b.dataset.imp)];
    const id = `${g.source}-${g.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (!state.library.some((l) => l.id === id)) {
      state.library.unshift({
        id, title: g.title, source: g.source, category: g.source.toUpperCase(), cover: '', logoUrl: '',
        description: `Imported from ${g.source}.`, installDir: g.install_dir, executablePath: g.executable_path,
        launchArgs: '', downloadUrl: '', sha256: '', sizeBytes: g.size_bytes, version: 'installed',
        favorite: false, installed: true, playtimeSeconds: 0, lastPlayedAt: null, lastVerifiedAt: null,
        addedAt: new Date().toISOString(), missingExe: false,
      });
      saveLibrary();
    }
    b.textContent = 'Imported'; b.disabled = true; renderLibrary();
  }));
});

// Properties Modal
document.getElementById('btn-close-props').addEventListener('click', () => document.getElementById('props-modal').classList.add('hidden'));
document.getElementById('btn-cancel-props').addEventListener('click', () => document.getElementById('props-modal').classList.add('hidden'));
document.getElementById('btn-prop-locate').addEventListener('click', async () => {
  if (!tauriCore) { toast('Run the Windows launcher to browse files.'); return; }
  const p = await tauriCore.invoke('pick_executable_file').catch(() => null);
  if (p) document.getElementById('pr-exe').value = p;
});
document.getElementById('btn-save-props').addEventListener('click', () => {
  const g = state.library.find((x) => x.id === editingId);
  if (!g) return;
  g.title = document.getElementById('pr-name').value.trim() || g.title;
  g.category = document.getElementById('pr-cat').value.trim() || 'Uncategorized';
  g.cover = document.getElementById('pr-cover').value.trim();
  g.executablePath = document.getElementById('pr-exe').value.trim();
  g.launchArgs = document.getElementById('pr-args').value.trim();
  g.downloadUrl = document.getElementById('pr-url').value.trim();
  g.sha256 = document.getElementById('pr-sha').value.trim().toLowerCase();
  g.description = document.getElementById('pr-desc').value.trim();
  g.missingExe = false;
  saveLibrary(); document.getElementById('props-modal').classList.add('hidden'); renderLibrary(); toast('Saved.');
});

// Auth & Settings
document.getElementById('btn-open-auth').addEventListener('click', openAuthModal);
document.getElementById('btn-close-auth').addEventListener('click', closeAuthModal);
document.getElementById('btn-cancel-auth').addEventListener('click', closeAuthModal);
document.getElementById('btn-start-google-pair').addEventListener('click', () => void startDevicePairing());
document.getElementById('btn-open-pair-url').addEventListener('click', () => void openExternalUrl(currentVerifyUrl));
document.getElementById('btn-copy-pair-url').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(currentVerifyUrl); toast('Sign-in link copied.'); } catch { toast('Select and copy the link above.'); }
});
document.getElementById('btn-sync-cloud').addEventListener('click', () => void syncLibraryToServer());
document.getElementById('btn-logout').addEventListener('click', () => void signOutAccount());
document.getElementById('btn-test-discord').addEventListener('click', () => {
  state.settings.discordEnabled = document.getElementById('set-discord-enabled').checked;
  state.settings.discordState = document.getElementById('set-discord-state').value.trim() || 'Browsing EXALT';
  saveSettings();
  refreshDiscordForCurrentView();
});
document.getElementById('btn-pick-default-dir').addEventListener('click', async () => {
  if (!tauriCore) { toast('Run the Windows launcher to browse folders.'); return; }
  const dir = await tauriCore.invoke('pick_game_folder').catch(() => null);
  if (dir) document.getElementById('set-dir').value = dir;
});
document.getElementById('btn-check-disk').addEventListener('click', () => void refreshDisk());
document.getElementById('btn-save-settings').addEventListener('click', () => {
  state.settings.installDir = document.getElementById('set-dir').value.trim() || 'C:\\EXALT\\Games';
  state.settings.speedLimit = document.getElementById('set-limit').value;
  state.settings.lang = document.getElementById('set-lang').value;
  state.settings.autoUpdate = document.getElementById('set-auto-update').checked;
  state.settings.startup = document.getElementById('set-startup').checked;
  state.settings.notifs = document.getElementById('set-notifs').checked;
  state.settings.discordEnabled = document.getElementById('set-discord-enabled').checked;
  state.settings.discordState = document.getElementById('set-discord-state').value.trim() || 'Browsing EXALT';
  saveSettings();
  document.getElementById('settings-msg').textContent = 'Settings saved.';
  void refreshDisk();
  refreshDiscordForCurrentView();
});

// Live download progress & running game tracking
if (tauriEvent) {
  tauriEvent.listen('download-progress', (ev) => {
    const p = ev.payload;
    const job = downloads.find((d) => d.gameId === p.game_id);
    if (!job) return;
    const now = Date.now();
    const dt = Math.max(0.15, (now - job.lastAt) / 1000);
    const speed = Math.max(0, (p.downloaded_bytes - job.lastBytes) / 1048576 / dt);
    job.lastBytes = p.downloaded_bytes; job.lastAt = now;
    job.downloaded = p.downloaded_bytes; job.total = p.total_bytes; job.status = p.status;
    job.eta = speed > 0 && job.total > job.downloaded ? `${Math.ceil((job.total - job.downloaded) / (speed * 1048576))}s` : '—';
    speedHistory.push(speed); if (speedHistory.length > 28) speedHistory.shift();
    document.getElementById('dl-speed').textContent = `${speed.toFixed(1)} MB/s`;
    renderDownloads();
  });
}

if (tauriCore) {
  setInterval(async () => {
    const statuses = await tauriCore.invoke('poll_running_games').catch(() => []);
    if (!Array.isArray(statuses) || statuses.length === 0) return;
    let changed = false;
    for (const s of statuses) {
      const game = state.library.find((g) => g.id === s.game_id);
      if (!game) continue;
      if (!s.alive) {
        const prev = runningMap.get(s.game_id) || 0;
        game.playtimeSeconds = (game.playtimeSeconds || 0) + Math.max(0, s.elapsed_seconds - prev);
        runningMap.delete(s.game_id);
        changed = true;
      } else {
        const prev = runningMap.get(s.game_id) || 0;
        game.playtimeSeconds = (game.playtimeSeconds || 0) + Math.max(0, s.elapsed_seconds - prev);
        runningMap.set(s.game_id, s.elapsed_seconds);
      }
    }
    if (changed) { saveLibrary(); renderLibrary(); refreshDiscordForCurrentView(); }
  }, 5000);
}

// Boot
updateAccountUI();
hydrateSettings();
renderLibrary();
renderDownloads();
void refreshDisk();
void loadLiveStoreCatalog();
void loadAfricaNews(false);
void verifySavedSession().then(() => {
  if (state.session?.token) {
    void pullAccountLibraryFromServer();
    void loadNotifications();
    void loadFriendsFromServer();
  }
});
if (tauriCore) {
  setInterval(() => {
    if (state.session?.token) void verifySavedSession();
  }, 45 * 60 * 1000);
}
refreshDiscordForCurrentView();
