import { useEffect, useState } from 'react';
import {
  ExternalLink,
  Gamepad2,
  Gift,
  Heart,
  Home,
  Library,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKsh } from '../../shared/types.ts';
import { exaltApiUrl, exaltNewsApiUrl } from '../lib/api.ts';
import type {
  AfricaNewsItem,
  AnnouncementRecord,
  CommunityPostRecord,
  FriendRequestRecord,
  GameGiftRecord,
  GameInviteRecord,
  GameRecord,
  LibraryEntry,
  PublicPlayerSummary,
} from '../../shared/types.ts';
import {
  fetchAnnouncements,
  fetchCommunityPosts,
  fetchFriendRequests,
  fetchFriendWishlist,
  fetchGameGifts,
  fetchGameInvites,
  getAcceptedFriends,
  getEffectivePriceUsd,
  removeFriendRelation,
  respondToFriendRequest,
  respondToGameInvite,
  searchPlayersByUsername,
  sendFriendRequest,
  sendGameInvite,
  submitCommunityPost,
} from '../lib/store.ts';
import { formatShortDate, getVideoEmbedUrl, isSafeHttpUrl } from '../lib/media.ts';
import { AfricaNewsSlider } from './AfricaNewsSlider.tsx';
import { SocialChatPanel } from './SocialChatPanel.tsx';
import { FamilySharingPanel } from './FamilySharingPanel.tsx';
import { GiftsPanel } from './GiftsPanel.tsx';
import { GameCover } from './GameCover.tsx';

type CommunityTab = 'feed' | 'friends' | 'chat' | 'wishlist' | 'family' | 'gifts';

interface CommunityViewProps {
  games: GameRecord[];
  user: User | null;
  library: LibraryEntry[];
  onDownloadLauncher: () => void;
  onRequireSignIn: () => void;
  onSelectGame?: (game: GameRecord) => void;
  onToggleWishlist?: (game: GameRecord) => void;
  onLibraryChanged?: () => Promise<void>;
  onNotify?: (msg: string) => void;
  onOpenProfile?: (uid: string) => void;
}

export function CommunityView({
  games,
  user,
  library,
  onDownloadLauncher,
  onRequireSignIn,
  onSelectGame,
  onToggleWishlist,
  onLibraryChanged,
  onNotify,
  onOpenProfile,
}: CommunityViewProps) {
  const [activeTab, setActiveTab] = useState<CommunityTab>('feed');
  const [selectedGameId, setSelectedGameId] = useState(games[0]?.id || 'exalt');
  const [posts, setPosts] = useState<CommunityPostRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [africaNews, setAfricaNews] = useState<AfricaNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState(false);

  const [friendRequests, setFriendRequests] = useState<FriendRequestRecord[]>([]);
  const [invites, setInvites] = useState<GameInviteRecord[]>([]);
  const [gifts, setGifts] = useState<GameGiftRecord[]>([]);

  const [playerQuery, setPlayerQuery] = useState('');
  const [playerResults, setPlayerResults] = useState<PublicPlayerSummary[]>([]);
  const [searchingPlayers, setSearchingPlayers] = useState(false);
  const [inviteTarget, setInviteTarget] = useState<{ uid: string; displayName: string; handle?: string } | null>(null);
  const [inviteGameId, setInviteGameId] = useState(games[0]?.id || '');
  const [inviteMessage, setInviteMessage] = useState('');
  const [confirmRemoveFriendId, setConfirmRemoveFriendId] = useState<string | null>(null);

  const [chatPeer, setChatPeer] = useState<{ uid: string; displayName: string } | null>(null);
  const [giftPrefill, setGiftPrefill] = useState<{ recipientUid?: string; gameId?: string }>({});

  const [selectedWishlistFriendUid, setSelectedWishlistFriendUid] = useState<string>('');
  const [friendWishlist, setFriendWishlist] = useState<LibraryEntry[]>([]);
  const [loadingFriendWishlist, setLoadingFriendWishlist] = useState(false);

  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [postCategory, setPostCategory] = useState<CommunityPostRecord['category']>('discussion');
  const [notice, setNotice] = useState('');

  async function loadAfricaNews(refresh = false) {
    setNewsLoading(true);
    try {
      const resp = await fetch(exaltNewsApiUrl(`/api/news/africa${refresh ? '?refresh=1' : ''}`));
      const data = (await resp.json()) as { items?: AfricaNewsItem[] };
      setAfricaNews(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Keep empty state gracefully
    } finally {
      setNewsLoading(false);
    }
  }

  async function refreshGifts() {
    if (!user) return;
    setGifts(await fetchGameGifts(user.uid).catch(() => []));
  }

  useEffect(() => {
    void fetchAnnouncements().then(setAnnouncements);
    void loadAfricaNews(false);
  }, []);

  useEffect(() => {
    void fetchCommunityPosts(selectedGameId).then(setPosts).catch(() => setPosts([]));
  }, [selectedGameId]);

  useEffect(() => {
    if (!user) {
      setFriendRequests([]);
      setInvites([]);
      setGifts([]);
      return;
    }
    void fetchFriendRequests(user.uid).then(setFriendRequests).catch(() => setFriendRequests([]));
    void fetchGameInvites(user.uid).then(setInvites).catch(() => setInvites([]));
    void fetchGameGifts(user.uid).then(setGifts).catch(() => setGifts([]));
  }, [user?.uid]);

  useEffect(() => {
    if (!inviteGameId && games[0]?.id) setInviteGameId(games[0].id);
  }, [games, inviteGameId]);

  const acceptedFriends = user ? getAcceptedFriends(friendRequests, user.uid) : [];

  useEffect(() => {
    if (!user || !selectedWishlistFriendUid) {
      setFriendWishlist([]);
      return;
    }
    let active = true;
    setLoadingFriendWishlist(true);
    fetchFriendWishlist(selectedWishlistFriendUid)
      .then((items) => {
        if (active) setFriendWishlist(items);
      })
      .catch(() => {
        if (active) setFriendWishlist([]);
      })
      .finally(() => {
        if (active) setLoadingFriendWishlist(false);
      });
    return () => {
      active = false;
    };
  }, [user?.uid, selectedWishlistFriendUid]);

  async function handlePost(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    if (!user) return onRequireSignIn();
    if (postTitle.trim().length < 3 || postBody.trim().length < 5) {
      setNotice('Enter a thread title and message body.');
      return;
    }
    await submitCommunityPost(user, selectedGameId, postCategory, postTitle, postBody);
    setPostTitle('');
    setPostBody('');
    setNotice('Published to community hub.');
    setPosts(await fetchCommunityPosts(selectedGameId));
  }

  async function handleSearchPlayers(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    if (!user) return onRequireSignIn();
    setSearchingPlayers(true);
    try {
      const results = await searchPlayersByUsername(playerQuery);
      setPlayerResults(results.filter((p) => p.uid !== user.uid));
    } catch {
      setNotice('Could not search players right now.');
    } finally {
      setSearchingPlayers(false);
    }
  }

  async function handleAddFriend(player: PublicPlayerSummary) {
    if (!user) return onRequireSignIn();
    try {
      await sendFriendRequest(user, player.uid, player.displayName);
      setNotice(`Friend request sent to @${player.handle}.`);
      setFriendRequests(await fetchFriendRequests(user.uid));
    } catch {
      setNotice('Could not send friend request.');
    }
  }

  async function handleRespondFriend(reqId: string, status: 'accepted' | 'declined') {
    if (!user) return;
    await respondToFriendRequest(user, reqId, status);
    setFriendRequests(await fetchFriendRequests(user.uid));
    setNotice(`Friend request ${status}.`);
  }

  async function handleRemoveFriend(reqId: string) {
    if (!user) return;
    await removeFriendRelation(reqId);
    setConfirmRemoveFriendId(null);
    setFriendRequests(await fetchFriendRequests(user.uid));
    setNotice('Friend removed.');
  }

  async function handleSendGameInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !inviteTarget) return;
    const game = games.find((g) => g.id === inviteGameId);
    if (!game) {
      setNotice('Select a game to invite this player to.');
      return;
    }
    await sendGameInvite(user, inviteTarget, game, inviteMessage);
    setNotice(`Invited ${inviteTarget.displayName} to play ${game.title}!`);
    setInviteTarget(null);
    setInviteMessage('');
    setInvites(await fetchGameInvites(user.uid));
  }

  async function handleRespondInvite(inviteId: string, status: 'accepted' | 'declined') {
    await respondToGameInvite(inviteId, status);
    if (user) setInvites(await fetchGameInvites(user.uid));
    setNotice(`Game invite ${status}.`);
  }

  const ownedEntries = library.filter((l) => l.ownershipStatus === 'owned');
  const myWishlist = library.filter((l) => l.ownershipStatus === 'wishlist');

  const pendingFriendRequests = user
    ? friendRequests.filter((r) => r.status === 'pending' && r.toUid === user.uid)
    : [];
  const outgoingFriendRequests = user
    ? friendRequests.filter((r) => r.status === 'pending' && r.fromUid === user.uid)
    : [];
  const pendingInvitesCount = user
    ? invites.filter((i) => i.status === 'pending' && i.toUid === user.uid).length
    : 0;
  const pendingGiftsCount = user
    ? gifts.filter((g) => g.status === 'pending' && g.toUid === user.uid).length
    : 0;

  const tabs: Array<{ id: CommunityTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'feed', label: 'Feed & News', icon: <Megaphone className="h-3.5 w-3.5" /> },
    {
      id: 'friends',
      label: 'Friends',
      icon: <Users className="h-3.5 w-3.5" />,
      badge: pendingFriendRequests.length + pendingInvitesCount,
    },
    { id: 'chat', label: 'Chat', icon: <MessageCircle className="h-3.5 w-3.5" /> },
    { id: 'wishlist', label: 'Wishlist', icon: <Heart className="h-3.5 w-3.5" />, badge: myWishlist.length },
    { id: 'family', label: 'Family Sharing', icon: <Home className="h-3.5 w-3.5" /> },
    { id: 'gifts', label: 'Gifts', icon: <Gift className="h-3.5 w-3.5" />, badge: pendingGiftsCount },
  ];

  function openChatWith(peer: { uid: string; displayName: string }) {
    setChatPeer(peer);
    setActiveTab('chat');
  }

  function openGiftFor(recipientUid: string, gameId?: string) {
    setGiftPrefill({ recipientUid, gameId });
    setActiveTab('gifts');
  }

  function openFriendWishlist(friendUid: string) {
    setSelectedWishlistFriendUid(friendUid);
    setActiveTab('wishlist');
  }

  function renderSignInPrompt(title: string, desc: string) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-10 text-center">
        <p className="font-display text-xl font-semibold text-[#F1F3F5]">{title}</p>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-[#98A2B3]">{desc}</p>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="mt-5 rounded-lg bg-[#B8FF2C] px-5 py-2.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      <div className="border-b border-white/[0.08] pb-5">
        <p className="text-xs font-medium text-[#B8FF2C]">Social &amp; Hub</p>
        <h1 className="font-display mt-1 text-4xl font-bold tracking-tight text-[#F1F3F5]">
          Community, Friends &amp; Sharing
        </h1>
        <p className="mt-1 text-sm text-[#98A2B3]">
          Add friends, chat in real time, browse wishlists, share your library with family, and send game gifts.
        </p>

        <div className="mt-5 flex flex-wrap gap-2">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#B8FF2C] text-[#090B0E]'
                    : 'border border-white/10 bg-[#111419] text-[#D0D5DD] hover:border-white/25 hover:text-white'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge && tab.badge > 0 ? (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                      active ? 'bg-[#090B0E]/20 text-[#090B0E]' : 'bg-[#B8FF2C] text-[#090B0E]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <p className="rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-4 py-2.5 text-xs text-[#E4E7EC]">
          {notice}
        </p>
      )}

      {activeTab === 'feed' && (
        <div className="space-y-10">
          {announcements.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-medium text-[#F1F3F5]">
                <Megaphone className="h-4 w-4 text-[#B8FF2C]" />
                <span>News, media &amp; sale announcements</span>
              </div>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                {announcements.map((a) => {
                  const video = a.mediaType === 'video' ? getVideoEmbedUrl(a.mediaUrl) : null;
                  return (
                    <article
                      key={a.id}
                      className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#111419]"
                    >
                      {a.mediaType === 'image' && isSafeHttpUrl(a.mediaUrl) && (
                        <img
                          src={a.mediaUrl}
                          alt={a.title}
                          referrerPolicy="no-referrer"
                          className="aspect-video w-full bg-[#090B0E] object-cover"
                        />
                      )}
                      {video &&
                        (video.kind === 'iframe' ? (
                          <iframe
                            src={video.src}
                            title={a.title}
                            className="aspect-video w-full bg-black"
                            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        ) : (
                          <video src={video.src} controls className="aspect-video w-full bg-black" />
                        ))}
                      <div className="flex flex-1 flex-col p-5">
                        <p className="text-xs text-[#98A2B3]">
                          <span className="capitalize text-[#B8FF2C]">{a.category || 'news'}</span>
                          {a.pinned && <span> · Pinned</span>}
                          {a.authorName && <span> · {a.authorName}</span>}
                          {a.createdAt && <span> · {formatShortDate(a.createdAt)}</span>}
                        </p>
                        <h3 className="font-display mt-1 text-2xl font-semibold text-[#F1F3F5]">{a.title}</h3>
                        <p className="mt-2 flex-1 whitespace-pre-line text-sm leading-relaxed text-[#98A2B3]">
                          {a.body}
                        </p>
                        {a.ctaLabel && isSafeHttpUrl(a.ctaUrl) && (
                          <a
                            href={a.ctaUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-4 inline-flex items-center gap-1.5 self-start rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#B8FF2C] hover:border-[#B8FF2C]/50"
                          >
                            <span>{a.ctaLabel}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-[#B8FF2C]" />
                <h2 className="font-display text-2xl font-semibold text-[#F1F3F5]">Game discussions</h2>
              </div>
              <select
                value={selectedGameId}
                onChange={(e) => setSelectedGameId(e.target.value)}
                className="rounded-lg border border-white/10 bg-[#111419] px-3 py-1.5 text-xs text-[#F1F3F5]"
              >
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handlePost} className="space-y-3 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
              <div className="flex flex-wrap gap-2">
                {(['discussion', 'guide', 'bug_report'] as const).map((cat) => (
                  <button
                    type="button"
                    key={cat}
                    onClick={() => setPostCategory(cat)}
                    className={`rounded-lg px-3 py-1 text-xs font-medium ${
                      postCategory === cat
                        ? 'bg-[#B8FF2C] text-[#090B0E]'
                        : 'border border-white/10 bg-[#090B0E] text-[#98A2B3]'
                    }`}
                  >
                    {cat.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <input
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                placeholder="Thread title"
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
              <textarea
                value={postBody}
                onChange={(e) => setPostBody(e.target.value)}
                rows={2}
                placeholder="Share a strategy guide, report a bug, or start a discussion..."
                className="w-full rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
              >
                {user ? 'Publish thread' : 'Sign in to post'}
              </button>
            </form>

            <div className="space-y-3">
              {posts.length === 0 ? (
                <p className="rounded-xl border border-white/[0.08] bg-[#111419] p-6 text-sm text-[#98A2B3]">
                  No threads posted yet for this game.
                </p>
              ) : (
                posts.map((p) => (
                  <div key={p.id} className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                    <p className="text-xs text-[#98A2B3]">
                      {p.category.replace('_', ' ')} · {p.authorName}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold text-[#F1F3F5]">{p.title}</h3>
                    <p className="mt-1.5 text-sm text-[#D0D5DD]">{p.body}</p>
                  </div>
                ))
              )}
            </div>
          </section>

          <div className="border-t border-white/[0.08] pt-8">
            <AfricaNewsSlider
              items={africaNews}
              loading={newsLoading}
              onRefresh={() => void loadAfricaNews(true)}
              title="Africa Gaming Wire"
              showGrid
            />
          </div>
        </div>
      )}

      {activeTab === 'friends' &&
        (!user ? (
          renderSignInPrompt(
            'Sign in to manage friends',
            'Find players by username, accept requests, invite squads to games, chat, and gift titles.'
          )
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="space-y-6 lg:col-span-7">
              <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#B8FF2C]" />
                    <h2 className="font-display text-xl font-semibold text-[#F1F3F5]">
                      Friends ({acceptedFriends.length})
                    </h2>
                  </div>
                </div>

                {acceptedFriends.length === 0 ? (
                  <p className="mt-3 text-xs text-[#98A2B3]">
                    No accepted friends yet. Search by username to send a friend request.
                  </p>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {acceptedFriends.map((friend) => (
                      <div
                        key={friend.uid}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#090B0E] p-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#B8FF2C]/15 font-display text-sm font-bold text-[#B8FF2C]">
                            {friend.displayName.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#F1F3F5]">{friend.displayName}</p>
                            <p className="text-[11px] text-[#667085]">Friend</p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openChatWith({ uid: friend.uid, displayName: friend.displayName })}
                            className="inline-flex items-center gap-1 rounded-md bg-[#B8FF2C] px-2.5 py-1.5 text-[11px] font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                          >
                            <MessageCircle className="h-3 w-3" />
                            Chat
                          </button>
                          <button
                            type="button"
                            onClick={() => openFriendWishlist(friend.uid)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-[#F1F3F5] hover:border-white/30"
                          >
                            <Heart className="h-3 w-3" />
                            Wishlist
                          </button>
                          <button
                            type="button"
                            onClick={() => openGiftFor(friend.uid)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-[#F1F3F5] hover:border-[#B8FF2C]/50 hover:text-[#B8FF2C]"
                          >
                            <Gift className="h-3 w-3" />
                            Gift
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setInviteTarget({ uid: friend.uid, displayName: friend.displayName })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-[#F1F3F5] hover:border-white/30"
                          >
                            <Gamepad2 className="h-3 w-3" />
                            Invite
                          </button>
                          {confirmRemoveFriendId === friend.requestId ? (
                            <button
                              type="button"
                              onClick={() => void handleRemoveFriend(friend.requestId)}
                              className="rounded-md bg-red-500 px-2 py-1.5 text-[11px] font-semibold text-white"
                            >
                              Confirm?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveFriendId(friend.requestId)}
                              title="Remove friend"
                              className="rounded-md border border-white/10 p-1.5 text-[#667085] hover:border-red-500/40 hover:text-red-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {(pendingFriendRequests.length > 0 || outgoingFriendRequests.length > 0) && (
                <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5 space-y-3">
                  <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">Friend Requests</h3>
                  {pendingFriendRequests.map((fr) => (
                    <div
                      key={fr.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#090B0E] px-3 py-2.5 text-xs"
                    >
                      <span className="truncate font-medium text-[#F1F3F5]">{fr.fromName}</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRespondFriend(fr.id, 'accepted')}
                          className="rounded bg-[#B8FF2C] px-2.5 py-1 text-[11px] font-bold text-[#090B0E]"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRespondFriend(fr.id, 'declined')}
                          className="rounded border border-white/15 px-2.5 py-1 text-[11px] text-[#98A2B3]"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                  {outgoingFriendRequests.map((fr) => (
                    <div
                      key={fr.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#090B0E] px-3 py-2.5 text-xs"
                    >
                      <span className="truncate text-[#D0D5DD]">{fr.toName}</span>
                      <span className="text-[11px] text-[#667085]">Pending</span>
                    </div>
                  ))}
                </div>
              )}

              {invites.length > 0 && (
                <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5 space-y-2.5">
                  <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">Game Invites</h3>
                  {invites.slice(0, 8).map((inv) => {
                    const incoming = inv.toUid === user.uid && inv.status === 'pending';
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#090B0E] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#F1F3F5]">{inv.gameTitle}</p>
                          <p className="truncate text-[11px] text-[#98A2B3]">
                            {inv.fromUid === user.uid ? `To ${inv.toName}` : `From ${inv.fromName}`}
                            {inv.message ? ` · "${inv.message}"` : ''}
                          </p>
                        </div>
                        {incoming ? (
                          <div className="flex shrink-0 gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleRespondInvite(inv.id, 'accepted')}
                              className="rounded bg-[#B8FF2C] px-2.5 py-1 text-[11px] font-bold text-[#090B0E]"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRespondInvite(inv.id, 'declined')}
                              className="rounded border border-white/15 px-2.5 py-1 text-[11px] text-[#98A2B3]"
                            >
                              Decline
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] capitalize text-[#98A2B3]">{inv.status}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <aside className="space-y-6 lg:col-span-5">
              <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <div className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-[#B8FF2C]" />
                  <h2 className="font-display text-xl font-semibold text-[#F1F3F5]">Find players</h2>
                </div>
                <p className="mt-1 text-xs text-[#98A2B3]">
                  Search by username (@handle) to add friends or invite them to play.
                </p>
                <form onSubmit={handleSearchPlayers} className="mt-3 flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
                    <input
                      value={playerQuery}
                      onChange={(e) => setPlayerQuery(e.target.value)}
                      placeholder="Search username..."
                      className="w-full rounded-lg border border-white/10 bg-[#090B0E] py-1.5 pl-8 pr-2.5 text-xs text-[#F1F3F5]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searchingPlayers}
                    className="rounded-lg bg-[#B8FF2C] px-3 py-1.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-60"
                  >
                    {searchingPlayers ? '...' : 'Search'}
                  </button>
                </form>

                {playerResults.length > 0 && (
                  <div className="mt-3 space-y-2 rounded-lg border border-white/[0.08] bg-[#090B0E] p-2.5">
                    {playerResults.map((p) => (
                      <div key={p.uid} className="flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#F1F3F5]">{p.displayName}</p>
                          <p className="truncate font-mono text-[10px] text-[#667085]">
                            @{p.handle} · {p.region}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProfile?.(p.uid)}
                            className="rounded border border-white/15 px-2 py-1 text-[10px] font-medium text-[#F1F3F5] hover:bg-white/10"
                          >
                            Profile
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAddFriend(p)}
                            className="rounded border border-white/15 px-2 py-1 text-[10px] font-medium text-[#F1F3F5] hover:bg-white/10"
                          >
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setInviteTarget({ uid: p.uid, displayName: p.displayName, handle: p.handle })
                            }
                            className="rounded bg-[#B8FF2C] px-2 py-1 text-[10px] font-bold text-[#090B0E] hover:bg-[#CAFF5C]"
                          >
                            Invite
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {inviteTarget && (
                  <form
                    onSubmit={handleSendGameInvite}
                    className="mt-3 space-y-2 rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.04] p-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#B8FF2C]">
                        Invite {inviteTarget.handle ? `@${inviteTarget.handle}` : inviteTarget.displayName}
                      </span>
                      <button
                        type="button"
                        onClick={() => setInviteTarget(null)}
                        className="text-[11px] text-[#98A2B3] hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                    <select
                      value={inviteGameId}
                      onChange={(e) => setInviteGameId(e.target.value)}
                      className="w-full rounded border border-white/10 bg-[#090B0E] px-2.5 py-1.5 text-xs text-[#F1F3F5]"
                    >
                      {games.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title}
                        </option>
                      ))}
                    </select>
                    <input
                      value={inviteMessage}
                      onChange={(e) => setInviteMessage(e.target.value)}
                      placeholder="Optional note (e.g. Squad up now!)"
                      maxLength={200}
                      className="w-full rounded border border-white/10 bg-[#090B0E] px-2.5 py-1.5 text-xs text-[#F1F3F5]"
                    />
                    <button
                      type="submit"
                      className="w-full rounded bg-[#B8FF2C] py-1.5 text-xs font-bold text-[#090B0E]"
                    >
                      Send Game Invite
                    </button>
                  </form>
                )}
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Library className="h-4 w-4 text-[#B8FF2C]" />
                    <h2 className="font-display text-lg font-semibold text-[#F1F3F5]">Your Library</h2>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadLauncher}
                    className="text-xs font-medium text-[#B8FF2C] hover:underline"
                  >
                    Download Launcher
                  </button>
                </div>
                {ownedEntries.length === 0 ? (
                  <p className="mt-2 text-xs text-[#667085]">You haven&apos;t claimed or purchased any games yet.</p>
                ) : (
                  <div className="mt-3 space-y-2 text-xs">
                    {ownedEntries.map((item) => (
                      <div key={item.id} className="flex items-center justify-between border-t border-white/[0.06] pt-2">
                        <span className="truncate text-[#F1F3F5]">{item.gameTitle}</span>
                        <span className="text-[#98A2B3]">{item.installed ? 'Installed' : 'Ready'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        ))}

      {activeTab === 'chat' &&
        (!user ? (
          renderSignInPrompt(
            'Sign in to chat with friends',
            'Message accepted friends in real time inside EXALT.'
          )
        ) : (
          <SocialChatPanel
            user={user}
            friends={acceptedFriends}
            initialPeer={chatPeer}
            onNotify={onNotify}
          />
        ))}

      {activeTab === 'wishlist' &&
        (!user ? (
          renderSignInPrompt(
            'Sign in to view wishlists',
            'Track games you want and browse your friends’ wishlists to send them gifts.'
          )
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5 lg:col-span-6">
              <div className="flex items-center gap-2">
                <Heart className="h-4 w-4 text-[#B8FF2C]" />
                <h2 className="font-display text-xl font-semibold text-[#F1F3F5]">
                  My Wishlist ({myWishlist.length})
                </h2>
              </div>
              {myWishlist.length === 0 ? (
                <p className="mt-4 text-xs text-[#667085]">
                  Your wishlist is empty. Click the heart button on any game page to save it here.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {myWishlist.map((entry) => {
                    const catalogGame = games.find((g) => g.id === entry.gameId);
                    const priceUsd = catalogGame ? getEffectivePriceUsd(catalogGame, 0) : 0;
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#090B0E] p-3"
                      >
                        <div className="h-14 w-12 shrink-0 overflow-hidden rounded bg-[#14171D]">
                          {catalogGame ? (
                            <GameCover game={catalogGame} className="h-full w-full object-cover" />
                          ) : entry.coverImage ? (
                            <img src={entry.coverImage} alt={entry.gameTitle} className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#F1F3F5]">{entry.gameTitle}</p>
                          <p className="text-xs text-[#B8FF2C]">{priceUsd > 0 ? formatKsh(priceUsd) : 'Free'}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {catalogGame && onSelectGame && (
                            <button
                              type="button"
                              onClick={() => onSelectGame(catalogGame)}
                              className="rounded-md bg-[#B8FF2C] px-2.5 py-1.5 text-[11px] font-semibold text-[#090B0E]"
                            >
                              View
                            </button>
                          )}
                          {catalogGame && onToggleWishlist && (
                            <button
                              type="button"
                              onClick={() => onToggleWishlist(catalogGame)}
                              className="rounded-md border border-white/15 px-2.5 py-1.5 text-[11px] text-[#98A2B3] hover:text-white"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Gift className="h-4 w-4 text-[#B8FF2C]" />
                  <h2 className="font-display text-xl font-semibold text-[#F1F3F5]">Friends&apos; Wishlists</h2>
                </div>
                <select
                  value={selectedWishlistFriendUid}
                  onChange={(e) => setSelectedWishlistFriendUid(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#090B0E] px-3 py-1.5 text-xs text-[#F1F3F5]"
                >
                  <option value="">
                    {acceptedFriends.length === 0 ? 'Add friends first...' : 'Select a friend...'}
                  </option>
                  {acceptedFriends.map((f) => (
                    <option key={f.uid} value={f.uid}>
                      {f.displayName}
                    </option>
                  ))}
                </select>
              </div>

              {!selectedWishlistFriendUid ? (
                <p className="mt-4 text-xs text-[#98A2B3]">
                  Pick a friend above to see what games they want and send one as a gift.
                </p>
              ) : loadingFriendWishlist ? (
                <p className="mt-4 text-xs text-[#667085]">Loading wishlist...</p>
              ) : friendWishlist.length === 0 ? (
                <p className="mt-4 text-xs text-[#667085]">
                  This friend hasn&apos;t added any games to their wishlist yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {friendWishlist.map((entry) => {
                    const catalogGame = games.find((g) => g.id === entry.gameId);
                    const priceUsd = catalogGame ? getEffectivePriceUsd(catalogGame, 0) : 0;
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#090B0E] p-3"
                      >
                        <div className="h-14 w-12 shrink-0 overflow-hidden rounded bg-[#14171D]">
                          {catalogGame ? (
                            <GameCover game={catalogGame} className="h-full w-full object-cover" />
                          ) : entry.coverImage ? (
                            <img src={entry.coverImage} alt={entry.gameTitle} className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#F1F3F5]">{entry.gameTitle}</p>
                          <p className="text-xs text-[#B8FF2C]">{priceUsd > 0 ? formatKsh(priceUsd) : 'Free'}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openGiftFor(selectedWishlistFriendUid, entry.gameId)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#B8FF2C] px-3 py-1.5 text-[11px] font-semibold text-[#090B0E] hover:bg-[#CAFF5C]"
                        >
                          <Gift className="h-3 w-3" />
                          Gift this game
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ))}

      {activeTab === 'family' &&
        (!user ? (
          renderSignInPrompt(
            'Sign in for Family Sharing',
            'Create a household group of up to 5 members and share games from your library.'
          )
        ) : (
          <FamilySharingPanel
            user={user}
            friends={acceptedFriends}
            games={games}
            ownedLibrary={ownedEntries}
            onSelectGame={onSelectGame}
            onDownloadLauncher={onDownloadLauncher}
            onNotify={onNotify}
          />
        ))}

      {activeTab === 'gifts' &&
        (!user ? (
          renderSignInPrompt(
            'Sign in to send or claim gifts',
            'Gift games directly to your friends or accept gifts waiting in your inbox.'
          )
        ) : (
          <GiftsPanel
            user={user}
            friends={acceptedFriends}
            games={games}
            gifts={gifts}
            initialRecipientUid={giftPrefill.recipientUid}
            initialGameId={giftPrefill.gameId}
            onRefreshGifts={refreshGifts}
            onLibraryChanged={onLibraryChanged}
            onNotify={onNotify}
          />
        ))}
    </div>
  );
}
