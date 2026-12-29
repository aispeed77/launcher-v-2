import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, Users } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AcceptedFriendSummary,
  ChatMessageRecord,
  ChatThreadRecord,
} from '../../shared/types.ts';
import {
  fetchChatThreads,
  getChatThreadId,
  sendChatMessage,
  subscribeToChatMessages,
} from '../lib/store.ts';

interface SocialChatPanelProps {
  user: User;
  friends: AcceptedFriendSummary[];
  initialPeer?: { uid: string; displayName: string } | null;
  onNotify?: (msg: string) => void;
}

export function SocialChatPanel({ user, friends, initialPeer, onNotify }: SocialChatPanelProps) {
  const [threads, setThreads] = useState<ChatThreadRecord[]>([]);
  const [activePeer, setActivePeer] = useState<{ uid: string; displayName: string } | null>(
    initialPeer || friends[0] || null
  );
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void fetchChatThreads(user.uid)
      .then(setThreads)
      .catch(() => setThreads([]));
  }, [user.uid]);

  useEffect(() => {
    if (initialPeer) {
      setActivePeer(initialPeer);
    } else if (!activePeer && friends.length > 0) {
      setActivePeer({ uid: friends[0].uid, displayName: friends[0].displayName });
    }
  }, [initialPeer, friends, activePeer]);

  useEffect(() => {
    if (!activePeer) {
      setMessages([]);
      return;
    }
    const threadId = getChatThreadId(user.uid, activePeer.uid);
    setLoadingMessages(true);
    setChatError('');
    const unsub = subscribeToChatMessages(
      threadId,
      (msgs) => {
        setMessages(msgs);
        setLoadingMessages(false);
      },
      () => {
        setLoadingMessages(false);
        setMessages([]);
      }
    );
    return () => unsub();
  }, [user.uid, activePeer?.uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Combine accepted friends and existing threads into a clean contact list
  const contacts = new Map<string, { uid: string; displayName: string; lastMessage?: string; updatedAt?: string }>();
  for (const f of friends) {
    contacts.set(f.uid, { uid: f.uid, displayName: f.displayName });
  }
  for (const t of threads) {
    const peerUid = t.participants.find((p) => p !== user.uid);
    if (!peerUid) continue;
    const existing = contacts.get(peerUid);
    contacts.set(peerUid, {
      uid: peerUid,
      displayName: existing?.displayName || t.participantNames[peerUid] || 'Player',
      lastMessage: t.lastMessage,
      updatedAt: t.updatedAt,
    });
  }
  if (activePeer && !contacts.has(activePeer.uid)) {
    contacts.set(activePeer.uid, { uid: activePeer.uid, displayName: activePeer.displayName });
  }
  const contactList = Array.from(contacts.values()).sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.displayName.localeCompare(b.displayName)
  );

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activePeer || !draft.trim()) return;
    setSending(true);
    setChatError('');
    const text = draft.trim();
    setDraft('');
    try {
      await sendChatMessage(user, activePeer.uid, activePeer.displayName, text);
      void fetchChatThreads(user.uid).then(setThreads).catch(() => undefined);
    } catch (err) {
      setDraft(text);
      const msg = err instanceof Error ? err.message : 'Unable to send message.';
      setChatError(msg);
      onNotify?.(msg);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <aside className="rounded-xl border border-white/[0.08] bg-[#111419] lg:col-span-4">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F1F3F5]">
            <Users className="h-4 w-4 text-[#B8FF2C]" />
            <span>Direct chats</span>
          </div>
          <span className="font-mono text-[11px] text-[#667085]">{contactList.length}</span>
        </div>

        <div className="max-h-[460px] divide-y divide-white/[0.06] overflow-y-auto">
          {contactList.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#98A2B3]">
              Accept a friend request in the Friends tab to start chatting.
            </div>
          ) : (
            contactList.map((c) => {
              const selected = activePeer?.uid === c.uid;
              return (
                <button
                  key={c.uid}
                  type="button"
                  onClick={() => setActivePeer({ uid: c.uid, displayName: c.displayName })}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                    selected
                      ? 'border-l-2 border-[#B8FF2C] bg-[#B8FF2C]/[0.07]'
                      : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] font-display text-sm font-bold text-[#F1F3F5]">
                    {c.displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#F1F3F5]">{c.displayName}</p>
                    <p className="truncate text-xs text-[#667085]">
                      {c.lastMessage || 'Start a conversation'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex min-h-[420px] flex-col rounded-xl border border-white/[0.08] bg-[#111419] lg:col-span-8">
        {!activePeer ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <MessageCircle className="h-8 w-8 text-[#667085]" />
            <p className="text-sm font-medium text-[#F1F3F5]">Select a friend to message</p>
            <p className="max-w-xs text-xs text-[#98A2B3]">
              Chat about games, coordinate co-op sessions, or share links in real time.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-3.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#B8FF2C]/15 font-display text-sm font-bold text-[#B8FF2C]">
                {activePeer.displayName.slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#F1F3F5]">{activePeer.displayName}</p>
                <p className="text-[11px] text-[#667085]">Direct message</p>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 max-h-[380px]">
              {loadingMessages && messages.length === 0 ? (
                <p className="text-center text-xs text-[#667085]">Loading conversation...</p>
              ) : messages.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 bg-[#090B0E] px-4 py-8 text-center text-xs text-[#98A2B3]">
                  Say hello to <strong className="text-[#F1F3F5]">{activePeer.displayName}</strong>!
                </div>
              ) : (
                messages.map((m) => {
                  const mine = m.senderUid === user.uid;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                          mine
                            ? 'bg-[#B8FF2C] text-[#090B0E]'
                            : 'border border-white/[0.08] bg-[#090B0E] text-[#E4E7EC]'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            mine ? 'text-[#090B0E]/70' : 'text-[#667085]'
                          }`}
                        >
                          {m.createdAt
                            ? new Date(m.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Sending...'}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {chatError && (
              <p className="mx-5 mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
                {chatError}
              </p>
            )}

            <form
              onSubmit={handleSend}
              className="flex items-center gap-2 border-t border-white/[0.08] p-3.5"
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`Message ${activePeer.displayName}...`}
                maxLength={1000}
                className="flex-1 rounded-lg border border-white/10 bg-[#090B0E] px-3.5 py-2 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#B8FF2C] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#B8FF2C] px-4 py-2 text-xs font-semibold text-[#090B0E] hover:bg-[#CAFF5C] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
