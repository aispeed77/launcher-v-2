import { useEffect, useState } from 'react';
import { Download, Home, LogOut, Plus, Share2, Trash2, UserPlus, Users } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AcceptedFriendSummary,
  FamilyGroupRecord,
  FamilyShareRecord,
  GameRecord,
  LibraryEntry,
} from '../../shared/types.ts';
import {
  addFamilyMember,
  createFamilyGroup,
  deleteFamilyGroup,
  fetchFamilyShares,
  fetchMyFamilyGroups,
  removeFamilyMember,
  shareGameWithFamily,
  unshareGameFromFamily,
} from '../lib/store.ts';
import { GameCover } from './GameCover.tsx';

interface FamilySharingPanelProps {
  user: User;
  friends: AcceptedFriendSummary[];
  games: GameRecord[];
  ownedLibrary: LibraryEntry[];
  onSelectGame?: (game: GameRecord) => void;
  onDownloadLauncher: () => void;
  onNotify?: (msg: string) => void;
}

export function FamilySharingPanel({
  user,
  friends,
  games,
  ownedLibrary,
  onSelectGame,
  onDownloadLauncher,
  onNotify,
}: FamilySharingPanelProps) {
  const [groups, setGroups] = useState<FamilyGroupRecord[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [shares, setShares] = useState<FamilyShareRecord[]>([]);
  const [groupName, setGroupName] = useState('');
  const [friendToAdd, setFriendToAdd] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const activeGroup = groups.find((g) => g.id === selectedGroupId) || groups[0] || null;
  const isOwner = activeGroup?.ownerUid === user.uid;

  async function loadGroups(preferId?: string) {
    setLoading(true);
    try {
      const list = await fetchMyFamilyGroups(user.uid);
      setGroups(list);
      const nextId = preferId && list.some((g) => g.id === preferId) ? preferId : list[0]?.id || '';
      setSelectedGroupId(nextId);
    } catch {
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }

  async function loadShares(groupId: string) {
    if (!groupId) {
      setShares([]);
      return;
    }
    try {
      const list = await fetchFamilyShares(groupId);
      setShares(list);
    } catch {
      setShares([]);
    }
  }

  useEffect(() => {
    void loadGroups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid]);

  useEffect(() => {
    if (activeGroup?.id) {
      void loadShares(activeGroup.id);
    } else {
      setShares([]);
    }
  }, [activeGroup?.id]);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    if (groupName.trim().length < 2) {
      setError('Enter a name for your family group.');
      return;
    }
    setBusy(true);
    try {
      const created = await createFamilyGroup(user, groupName);
      setGroupName('');
      setNotice(`Created "${created.name}". Add up to 4 friends to start sharing games.`);
      onNotify?.(`Family group "${created.name}" created.`);
      await loadGroups(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create family group.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddFriend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup || !friendToAdd) return;
    const friend = friends.find((f) => f.uid === friendToAdd);
    if (!friend) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await addFamilyMember(user, activeGroup, friend.uid, friend.displayName);
      setFriendToAdd('');
      setNotice(`Added ${friend.displayName} to ${activeGroup.name}.`);
      await loadGroups(activeGroup.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add member.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveOrLeave(memberUid: string) {
    if (!activeGroup) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await removeFamilyMember(activeGroup, memberUid);
      setNotice(memberUid === user.uid ? `You left ${activeGroup.name}.` : 'Member removed from family group.');
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update group members.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGroup(groupId: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteFamilyGroup(groupId);
      setConfirmDeleteId(null);
      setNotice('Family group deleted.');
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete family group.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleShare(entry: LibraryEntry) {
    if (!activeGroup) return;
    setBusy(true);
    setError('');
    setNotice('');
    const alreadyShared = shares.some((s) => s.gameId === entry.gameId && s.ownerUid === user.uid);
    try {
      if (alreadyShared) {
        await unshareGameFromFamily(activeGroup.id, entry.gameId);
        setNotice(`Stopped sharing ${entry.gameTitle}.`);
      } else {
        await shareGameWithFamily(user, activeGroup.id, {
          gameId: entry.gameId,
          gameTitle: entry.gameTitle,
          coverImage: entry.coverImage,
          version: entry.version,
        });
        setNotice(`Shared ${entry.gameTitle} with ${activeGroup.name}.`);
      }
      await loadShares(activeGroup.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update shared games.');
    } finally {
      setBusy(false);
    }
  }

  const eligibleFriends = activeGroup
    ? friends.filter((f) => !activeGroup.memberUids.includes(f.uid))
    : [];
  const sharedByGameId = new Map<string, FamilyShareRecord>();
  shares.forEach((s) => sharedByGameId.set(s.gameId, s));

  return (
    <div className="space-y-6">
      {notice && (
        <p className="rounded-lg border border-[#B8FF2C]/30 bg-[#B8FF2C]/[0.06] px-4 py-2.5 text-xs text-[#E4E7EC]">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <form onSubmit={handleCreateGroup} className="space-y-3 rounded-xl border border-white/[0.08] bg-[#111419] p-5">
            <div className="flex items-center gap-2">
              <Home className="h-4 w-4 text-[#B8FF2C]" />
              <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">Create a Family Group</h3>
            </div>
            <p className="text-xs text-[#98A2B3]">
              Share games from your library with up to 5 trusted friends or household members.
            </p>
            <div className="flex gap-2">
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="e.g. Squad Household"
                maxLength={60}
                className="flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#B8FF2C] px-3.5 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create</span>
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#B8FF2C]" />
                <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">Your Groups</h3>
              </div>
              <span className="font-mono text-[11px] text-[#667085]">{groups.length}</span>
            </div>

            {loading ? (
              <p className="mt-3 text-xs text-[#667085]">Loading family groups...</p>
            ) : groups.length === 0 ? (
              <p className="mt-3 text-xs text-[#98A2B3]">
                You are not part of a family group yet. Create one above or ask a friend to add you.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroupId(g.id)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition ${
                      activeGroup?.id === g.id
                        ? 'border-[#B8FF2C]/50 bg-[#B8FF2C]/[0.07]'
                        : 'border-white/[0.06] bg-[#090B0E] hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#F1F3F5]">{g.name}</p>
                      <p className="text-[11px] text-[#667085]">
                        {g.memberUids.length}/5 members · Owner: {g.ownerName}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {activeGroup && (
              <div className="mt-5 space-y-3 border-t border-white/[0.08] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#667085]">
                    Members ({activeGroup.memberUids.length}/5)
                  </p>
                  {isOwner ? (
                    confirmDeleteId === activeGroup.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteGroup(activeGroup.id)}
                          className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          Confirm?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[10px] text-[#98A2B3] hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activeGroup.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete group
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemoveOrLeave(user.uid)}
                      className="inline-flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200"
                    >
                      <LogOut className="h-3 w-3" />
                      Leave group
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  {activeGroup.memberUids.map((uid) => {
                    const name = activeGroup.memberNames[uid] || 'Player';
                    return (
                      <div
                        key={uid}
                        className="flex items-center justify-between rounded-lg bg-[#090B0E] px-3 py-2 text-xs"
                      >
                        <span className="truncate text-[#F1F3F5]">
                          {name}
                          {uid === activeGroup.ownerUid && (
                            <span className="ml-1.5 text-[10px] text-[#B8FF2C]">Owner</span>
                          )}
                        </span>
                        {isOwner && uid !== user.uid && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRemoveOrLeave(uid)}
                            className="text-[11px] text-[#98A2B3] hover:text-red-300"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {isOwner && activeGroup.memberUids.length < 5 && (
                  <form onSubmit={handleAddFriend} className="flex gap-2 pt-1">
                    <select
                      value={friendToAdd}
                      onChange={(e) => setFriendToAdd(e.target.value)}
                      className="flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-2.5 py-1.5 text-xs text-[#F1F3F5]"
                    >
                      <option value="">
                        {eligibleFriends.length === 0 ? 'No more friends to add' : 'Select a friend...'}
                      </option>
                      {eligibleFriends.map((f) => (
                        <option key={f.uid} value={f.uid}>
                          {f.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={busy || !friendToAdd}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#B8FF2C] px-3 py-1.5 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6 lg:col-span-7">
          {!activeGroup ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-10 text-center">
              <Share2 className="mx-auto h-8 w-8 text-[#667085]" />
              <p className="mt-3 text-sm font-medium text-[#F1F3F5]">No active family library</p>
              <p className="mt-1 text-xs text-[#98A2B3]">
                Create a family group to share your owned PC games and browse titles shared by others.
              </p>
            </div>
          ) : (
            <>
              <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl font-semibold text-[#F1F3F5]">
                      {activeGroup.name} Shared Library
                    </h3>
                    <p className="text-xs text-[#98A2B3]">
                      Games shared by everyone in this family circle.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadLauncher}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#B8FF2C] hover:border-[#B8FF2C]/50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Launcher</span>
                  </button>
                </div>

                {shares.length === 0 ? (
                  <p className="mt-4 rounded-lg border border-dashed border-white/10 bg-[#090B0E] p-6 text-center text-xs text-[#98A2B3]">
                    No games shared yet. Toggle any game you own below to share it with the group.
                  </p>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {shares.map((s) => {
                      const catalogGame = games.find((g) => g.id === s.gameId);
                      return (
                        <div
                          key={s.id}
                          className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#090B0E] p-3"
                        >
                          <div className="h-14 w-12 shrink-0 overflow-hidden rounded bg-[#14171D]">
                            {catalogGame ? (
                              <GameCover game={catalogGame} className="h-full w-full object-cover" />
                            ) : s.coverImage ? (
                              <img src={s.coverImage} alt={s.gameTitle} className="h-full w-full object-cover" />
                            ) : null}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#F1F3F5]">{s.gameTitle}</p>
                            <p className="truncate text-[11px] text-[#667085]">Shared by {s.ownerName}</p>
                            <div className="mt-1.5 flex items-center gap-2">
                              {catalogGame && onSelectGame && (
                                <button
                                  type="button"
                                  onClick={() => onSelectGame(catalogGame)}
                                  className="text-[11px] font-medium text-[#B8FF2C] hover:underline"
                                >
                                  Open page
                                </button>
                              )}
                              {(s.ownerUid === user.uid || isOwner) && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await unshareGameFromFamily(activeGroup.id, s.gameId);
                                      await loadShares(activeGroup.id);
                                      setNotice(`Removed ${s.gameTitle} from shared library.`);
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="text-[11px] text-[#98A2B3] hover:text-red-300"
                                >
                                  Unshare
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                <h3 className="font-display text-lg font-semibold text-[#F1F3F5]">Share your owned games</h3>
                <p className="mt-0.5 text-xs text-[#98A2B3]">
                  Pick titles from your library to make them available to {activeGroup.name}.
                </p>

                {ownedLibrary.length === 0 ? (
                  <p className="mt-4 text-xs text-[#667085]">
                    You don&apos;t own any games yet. Claim or purchase a game to share it with your family.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-white/[0.06]">
                    {ownedLibrary.map((entry) => {
                      const share = sharedByGameId.get(entry.gameId);
                      const sharedByMe = share?.ownerUid === user.uid;
                      return (
                        <div key={entry.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                          <span className="truncate font-medium text-[#F1F3F5]">{entry.gameTitle}</span>
                          <button
                            type="button"
                            disabled={busy || (Boolean(share) && !sharedByMe)}
                            onClick={() => void handleToggleShare(entry)}
                            className={`shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                              sharedByMe
                                ? 'border border-[#B8FF2C]/40 bg-[#B8FF2C]/10 text-[#B8FF2C]'
                                : 'border border-white/15 bg-[#090B0E] text-[#F1F3F5] hover:border-[#B8FF2C]/40'
                            }`}
                          >
                            {sharedByMe ? 'Shared · Remove' : share ? `Shared by ${share.ownerName}` : 'Share'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
