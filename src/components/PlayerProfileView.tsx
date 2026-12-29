import { useEffect, useState } from 'react';
import { Camera, Check, Copy, ExternalLink, Gamepad2, Globe, Link2, Loader2, Shield, Trophy, UserPlus, Users } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  GameRecord,
  LibraryEntry,
  PlayerProfileRecord,
  PlayerProfileUpdate,
  RegionCode,
} from '../../shared/types.ts';
import { fetchPlayerProfile, sendFriendRequest, updatePlayerProfile } from '../lib/store.ts';
import { exaltApiUrl } from '../lib/api.ts';

interface PlayerProfileViewProps {
  uid: string;
  user: User | null;
  games: GameRecord[];
  library: LibraryEntry[];
  onRequireSignIn: () => Promise<void>;
  onNavigateCommunity: () => void;
  onNotify?: (message: string) => void;
}

const REGIONS: RegionCode[] = ['GLOBAL', 'KE', 'NG', 'ZA', 'GH', 'EU'];
const SOCIAL_FIELDS = [
  ['website', 'Website'],
  ['discord', 'Discord'],
  ['twitch', 'Twitch'],
  ['youtube', 'YouTube'],
] as const;
const SHOWCASE_FIELDS = [
  ['showOwnedGames', 'Owned games'],
  ['showWishlist', 'Wishlist'],
  ['showAchievements', 'Achievements'],
  ['showCurrentlyPlaying', 'Currently playing'],
  ['showSocialLinks', 'Social links'],
] as const;

function profileFormFrom(profile: PlayerProfileRecord): PlayerProfileUpdate {
  return {
    displayName: profile.displayName,
    handle: profile.handle,
    avatarUrl: profile.avatarUrl || '',
    bio: profile.bio || '',
    region: profile.region,
    visibility: profile.visibility,
    socialLinks: profile.socialLinks,
    currentlyPlayingGameId: profile.currentlyPlayingGameId || '',
    showOwnedGames: profile.showOwnedGames,
    showWishlist: profile.showWishlist,
    showAchievements: profile.showAchievements,
    showCurrentlyPlaying: profile.showCurrentlyPlaying,
    showSocialLinks: profile.showSocialLinks,
  };
}

function profileInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'P';
}

function ProfileGameCards({ games }: { games: PlayerProfileRecord['ownedGames'] }) {
  if (!games.length) return <p className="text-sm text-[#98A2B3]">Nothing to show here yet.</p>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {games.map((game) => (
        <article key={game.id} className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0E12]">
          <div className="relative aspect-video bg-white/[0.04]">
            {game.coverImage ? (
              <img src={game.coverImage} alt="" className="h-full w-full object-cover" loading="lazy" />
            ) : (
              <div className="flex h-full items-center justify-center text-[#667085]">
                <Gamepad2 className="h-7 w-7" aria-hidden="true" />
              </div>
            )}
            {game.logoUrl && (
              <div className="absolute inset-x-0 bottom-0 flex h-10 items-center bg-gradient-to-t from-black/80 to-transparent px-2 pb-1">
                <img src={game.logoUrl} alt="" className="max-h-7 max-w-full object-contain object-left-bottom" loading="lazy" />
              </div>
            )}
          </div>
          <p className="truncate px-3 py-2 text-sm font-medium text-[#F1F3F5]" title={game.title}>{game.title}</p>
        </article>
      ))}
    </div>
  );
}

export function PlayerProfileView({
  uid,
  user,
  games,
  library,
  onRequireSignIn,
  onNavigateCommunity,
  onNotify,
}: PlayerProfileViewProps) {
  const [profile, setProfile] = useState<PlayerProfileRecord | null>(null);
  const [form, setForm] = useState<PlayerProfileUpdate | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const isOwner = user?.uid === uid;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchPlayerProfile(uid, user).then((result) => {
      if (!active) return;
      setProfile(result);
      setForm(profileFormFrom(result));
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load this profile.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [uid, user?.uid]);

  function updateForm(changes: Partial<PlayerProfileUpdate>) {
    setForm((current) => current ? { ...current, ...changes } : current);
  }

  async function handleSaveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !form || !profile) return;
    if (!user.emailVerified) {
      setError('Verify your email address before editing your profile.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await updatePlayerProfile(user, form);
      setProfile((current) => current ? {
        ...current,
        ...form,
        displayName: form.displayName.trim(),
        handle: form.handle.trim(),
        bio: form.bio.trim(),
      } : current);
      setMessage('Profile saved.');
      onNotify?.('Profile saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    if (!user || !form) return;
    if (!user.emailVerified) {
      setError('Verify your email address before uploading a profile picture.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Profile pictures must be 10 MB or smaller (PNG, JPG, WEBP, or GIF).');
      return;
    }

    setUploading(true);
    setError('');
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(exaltApiUrl('/api/uploads/image'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-File-Name': file.name,
          'Content-Type': file.type || 'image/png',
        },
        body: file,
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok || !data || typeof data !== 'object' || !('url' in data) || typeof data.url !== 'string') {
        const apiError = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Upload failed (HTTP ${response.status}).`;
        throw new Error(apiError);
      }
      updateForm({ avatarUrl: data.url });
      setMessage('Profile picture uploaded. Save your profile to publish it.');
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Could not upload your profile picture.');
    } finally {
      setUploading(false);
    }
  }

  async function handleShareProfile() {
    const url = `${window.location.origin}/profile/${encodeURIComponent(uid)}`;
    try {
      await navigator.clipboard.writeText(url);
      setMessage('Profile link copied.');
    } catch {
      setError('Could not copy the link. Copy it from the address bar instead.');
    }
  }

  async function handleAddFriend() {
    if (!profile) return;
    if (!user) {
      await onRequireSignIn();
      return;
    }
    if (profile.friendStatus === 'pending_received') {
      onNavigateCommunity();
      return;
    }
    if (profile.friendStatus !== 'none') return;

    setSendingRequest(true);
    setError('');
    try {
      await sendFriendRequest(user, profile.uid, profile.displayName);
      setProfile((current) => current ? { ...current, friendStatus: 'pending_sent' } : current);
      setMessage(`Friend request sent to @${profile.handle}.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not send a friend request.');
    } finally {
      setSendingRequest(false);
    }
  }

  const currentGameOptions = library.filter((item) => item.ownershipStatus === 'owned');
  const selectedGame = games.find((game) => game.id === profile?.currentlyPlayingGameId);
  const currentlyPlaying = profile?.currentlyPlaying || (selectedGame
    ? { id: selectedGame.id, title: selectedGame.title, coverImage: selectedGame.coverImage }
    : undefined);

  if (loading) {
    return <div className="flex min-h-64 items-center justify-center text-sm text-[#98A2B3]"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading player profile...</div>;
  }
  if (!profile || !form) {
    return (
      <section className="mx-auto max-w-3xl rounded-2xl border border-white/[0.08] bg-[#111419] p-8 text-center">
        <Shield className="mx-auto h-8 w-8 text-[#667085]" aria-hidden="true" />
        <h1 className="mt-3 text-xl font-bold">Profile unavailable</h1>
        <p className="mt-2 text-sm text-[#98A2B3]">{error || 'This player profile is not available.'}</p>
        <button onClick={() => window.history.back()} className="mt-5 rounded-lg border border-white/10 px-4 py-2 text-sm text-[#D0D5DD]">Go back</button>
      </section>
    );
  }

  const friendLabel = profile.friendStatus === 'accepted'
    ? 'Friends'
    : profile.friendStatus === 'pending_sent'
      ? 'Request sent'
      : profile.friendStatus === 'pending_received'
        ? 'Review request'
        : 'Add Friend';

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-10">
      <section className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#171D24] to-[#101318] p-5 sm:p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0B0E12]">
            {form.avatarUrl ? (
              <img src={form.avatarUrl} alt={`${profile.displayName}'s profile`} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-3xl font-bold text-[#B8FF2C]">{profileInitials(profile.displayName)}</div>
            )}
            {isOwner && (
              <label className="absolute inset-x-0 bottom-0 flex cursor-pointer items-center justify-center gap-1 bg-black/75 py-1.5 text-[10px] font-semibold text-white">
                <Camera className="h-3 w-3" aria-hidden="true" /> {uploading ? 'Uploading' : 'Change'}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" disabled={uploading} onChange={(event) => void handleAvatarUpload(event)} />
              </label>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold text-[#F1F3F5]">{profile.displayName}</h1>
              <span className="rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#98A2B3]">{profile.region}</span>
            </div>
            <p className="mt-1 text-sm text-[#B8FF2C]">@{profile.handle}</p>
            <p className="mt-3 max-w-2xl whitespace-pre-wrap text-sm leading-relaxed text-[#98A2B3]">{profile.bio || 'This player has not added a bio yet.'}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {!isOwner && (
                <button
                  onClick={() => void handleAddFriend()}
                  disabled={sendingRequest || profile.friendStatus === 'accepted' || profile.friendStatus === 'pending_sent'}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#B8FF2C] px-3.5 py-2 text-xs font-bold text-[#090B0E] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sendingRequest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : profile.friendStatus === 'accepted' ? <Users className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                  {friendLabel}
                </button>
              )}
              <button onClick={() => void handleShareProfile()} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3.5 py-2 text-xs font-semibold text-[#D0D5DD] hover:border-white/25">
                <Copy className="h-3.5 w-3.5" /> Copy profile link
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-[#B8FF2C]/20 bg-[#B8FF2C]/[0.06] px-4 py-3 text-sm text-[#B8FF2C]">{message}</p>}

      {isOwner && (
        <form onSubmit={(event) => void handleSaveProfile(event)} className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-7">
          <div>
            <h2 className="text-lg font-bold">Edit your profile</h2>
            <p className="mt-1 text-sm text-[#98A2B3]">Choose what other EXALT players can see.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium text-[#98A2B3]">
              Nickname
              <input value={form.displayName} maxLength={60} onChange={(event) => updateForm({ displayName: event.target.value })} className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]" />
            </label>
            <label className="text-xs font-medium text-[#98A2B3]">
              Username
              <input value={form.handle} maxLength={32} onChange={(event) => updateForm({ handle: event.target.value })} className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]" />
              <span className="mt-1 block text-[10px] text-[#667085]">2–32 letters, numbers, underscores, or hyphens.</span>
            </label>
            <label className="text-xs font-medium text-[#98A2B3]">
              Region
              <select value={form.region} onChange={(event) => updateForm({ region: event.target.value as RegionCode })} className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]">
                {REGIONS.map((region) => <option key={region} value={region}>{region}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-[#98A2B3]">
              Profile visibility
              <select value={form.visibility} onChange={(event) => updateForm({ visibility: event.target.value as PlayerProfileUpdate['visibility'] })} className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]">
                <option value="public">Public</option>
                <option value="friends">Friends only</option>
                <option value="private">Private</option>
              </select>
            </label>
          </div>
          <label className="block text-xs font-medium text-[#98A2B3]">
            Bio
            <textarea value={form.bio} maxLength={400} rows={4} onChange={(event) => updateForm({ bio: event.target.value })} className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]" placeholder="Tell other players a little about yourself." />
            <span className="mt-1 block text-right text-[10px] text-[#667085]">{form.bio.length}/400</span>
          </label>
          <label className="block max-w-lg text-xs font-medium text-[#98A2B3]">
            Currently playing
            <select value={form.currentlyPlayingGameId} onChange={(event) => updateForm({ currentlyPlayingGameId: event.target.value })} className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]">
              <option value="">Not playing a game</option>
              {currentGameOptions.map((entry) => <option key={entry.gameId} value={entry.gameId}>{entry.gameTitle}</option>)}
            </select>
          </label>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {SHOWCASE_FIELDS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0B0E12] px-3 py-2.5 text-xs text-[#D0D5DD]">
                <input type="checkbox" checked={form[key]} onChange={(event) => updateForm({ [key]: event.target.checked })} className="accent-[#B8FF2C]" />
                Show {label.toLowerCase()} on my profile
              </label>
            ))}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-[#D0D5DD]">Social links (HTTPS URLs)</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {SOCIAL_FIELDS.map(([key, label]) => (
                <label key={key} className="text-xs font-medium text-[#98A2B3]">
                  {label}
                  <input type="url" value={form.socialLinks[key] || ''} onChange={(event) => updateForm({ socialLinks: { ...form.socialLinks, [key]: event.target.value } })} placeholder="https://" className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#0B0E12] px-3 py-2.5 text-sm text-[#F1F3F5]" />
                </label>
              ))}
            </div>
          </div>
          <button type="submit" disabled={saving || uploading} className="inline-flex items-center gap-2 rounded-lg bg-[#B8FF2C] px-4 py-2.5 text-sm font-bold text-[#090B0E] disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {saving ? 'Saving...' : 'Save profile'}
          </button>
        </form>
      )}

      {profile.showCurrentlyPlaying && currentlyPlaying && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold"><Gamepad2 className="h-4 w-4 text-[#B8FF2C]" /> Currently playing</h2>
          <ProfileGameCards games={[currentlyPlaying]} />
        </section>
      )}

      {profile.showOwnedGames && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold"><Gamepad2 className="h-4 w-4 text-[#B8FF2C]" /> Owned games</h2>
          <ProfileGameCards games={profile.ownedGames} />
        </section>
      )}

      {profile.showWishlist && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold"><Gamepad2 className="h-4 w-4 text-[#B8FF2C]" /> Wishlist</h2>
          <ProfileGameCards games={profile.wishlist} />
        </section>
      )}

      {profile.showAchievements && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold"><Trophy className="h-4 w-4 text-[#B8FF2C]" /> Achievements</h2>
          {profile.achievements.length ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {profile.achievements.map((achievement) => (
                <div key={achievement.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0B0E12] px-3 py-3">
                  <span className="text-sm text-[#D0D5DD]">{achievement.title}</span>
                  <span className="shrink-0 text-xs font-semibold text-[#B8FF2C]">{achievement.pointsReward} pts</span>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-[#98A2B3]">No achievements yet.</p>}
        </section>
      )}

      {profile.showSocialLinks && Object.values(profile.socialLinks).some(Boolean) && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#111419] p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold"><Link2 className="h-4 w-4 text-[#B8FF2C]" /> Social links</h2>
          <div className="flex flex-wrap gap-2">
            {SOCIAL_FIELDS.map(([key, label]) => {
              const href = profile.socialLinks[key];
              if (!href) return null;
              return <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-[#D0D5DD] hover:border-[#B8FF2C]/40 hover:text-[#B8FF2C]">{label}<ExternalLink className="h-3 w-3" /></a>;
            })}
          </div>
        </section>
      )}

      <div className="flex items-center gap-2 text-xs text-[#667085]"><Shield className="h-3.5 w-3.5" /> {profile.visibility === 'public' ? 'Public profile' : profile.visibility === 'friends' ? 'Visible to accepted friends only' : 'Private profile'} <span aria-hidden="true">·</span><Globe className="h-3.5 w-3.5" /> Share link respects this privacy setting.</div>
    </div>
  );
}
