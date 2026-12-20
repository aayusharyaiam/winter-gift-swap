import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Gift,
  LockKeyhole,
  MessageCircle,
  Search,
  Send,
  Sparkles,
} from 'lucide-react';
import { spamLimits, type ChatMessage, type MeetupMessage, type MeetupState, type SpamStatus, type Spot, type ThreadMessage } from '../../backend/src/contracts';
import venueConfig from '../../backend/src/spots.json';
import { api, ApiError, configured } from './api';
import {
  appendLocalPartnerReply,
  getLocalMatches,
  getLocalMeetup,
  getLocalMessages,
  proposeLocalMeetup,
  sendLocalMessage,
  type MatchCard,
} from './local-store';
import { displayMeetupTime, earliestMeetupTime, meetupTimeInput, verifiedMeetupTime } from './meetup-time';
import { MeetupMap } from './meetup-map';
import { SafetyActions } from './safety';
import { UserBadge } from './presence';
import { ChatStarters } from './chat-starters';
import { RepeatMeetup } from './repeat-meetup';
import { SharedMeetup } from './shared-meetup';

const readError = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

const statusMeta: Record<MatchCard['status'], { label: string; tone: string }> = {
  CHATTING: { label: 'DM Unlocked', tone: 'unlocked' },
  LOCKED: { label: 'Meetup Locked', tone: 'locked' },
  COMPLETED: { label: 'Completed', tone: 'completed' },
  GHOSTED: { label: 'Meetup Missed', tone: 'missed' },
  UNMATCHED: { label: 'Unmatched', tone: 'missed' },
  BLOCKED: { label: 'Blocked', tone: 'missed' },
};

const localReplyEvent = 'giftfold:local-reply';



function formatMessageTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  return new Date(time).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function MatchCelebrationModal({
  matchId,
  partnerTitle,
  vibeTags,
  onClose,
}: {
  matchId: string;
  partnerTitle: string;
  vibeTags: string[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="match-modal-title">
      <div className="comic-modal">
        <div className="modal-badge">🎉 MUTUAL LIKE</div>
        <h2 id="match-modal-title">IT’S A MATCH!</h2>
        <p className="muted">
          You and <strong>{partnerTitle}</strong> liked each other’s wishlists. Your private DM is now unlocked!
        </p>
        {vibeTags.length > 0 && (
          <div className="tag-list" style={{ justifyContent: 'center' }}>
            {vibeTags.map(tag => (
              <span key={tag}>#{tag}</span>
            ))}
          </div>
        )}
        <div className="modal-actions">
          <button
            className="button primary"
            onClick={() => {
              onClose();
              navigate('/chat/' + matchId);
            }}
          >
            <MessageCircle size={18} /> Open DM Chat
          </button>
          <button className="button secondary" onClick={onClose}>
            Keep Swiping
          </button>
        </div>
      </div>
    </div>
  );
}

export function Matches() {
  const [matches, setMatches] = useState<MatchCard[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!configured) {
      setMatches(getLocalMatches());
      return;
    }
    const request = new AbortController();
    void api<MatchCard[]>('/matches', 'GET', undefined, request.signal)
      .then(setMatches)
      .catch(cause => {
        if (!request.signal.aborted) setError(readError(cause));
      });
    return () => request.abort();
  }, [attempt]);

  const filtered = useMemo(() => {
    if (!matches) return undefined;
    const q = query.trim().toLowerCase();
    if (!q) return matches;
    return matches.filter(
      m =>
        m.peer.wishlist.some(w => w.name.toLowerCase().includes(q)) ||
        m.peer.vibeTags.some(t => t.toLowerCase().includes(q)) ||
        m.icebreaker.toLowerCase().includes(q),
    );
  }, [matches, query]);

  return (
    <section className="frost-form form-stack matches-view">
      <div className="matches-head">
        <div>
          <h1>Matches & DMs</h1>
          <p className="muted">Mutual likes unlock private campus DMs and meetup planning.</p>
        </div>
        {matches && matches.length > 0 && <span className="budget-chip">{matches.length} unlocked</span>}
      </div>

      {matches && matches.length > 0 && (
        <div className="search-box">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search matches"
            placeholder="Search by gift or vibe tag…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
      )}

      {filtered?.map((match, idx) => {
        const meta = statusMeta[match.status] ?? statusMeta.CHATTING;
        return (
          <article key={match.matchId} className="match-row comic-card">
            <Link className="match-link" to={'/chat/' + match.matchId}>
              <span className="exchange-avatar">
                <Gift size={20} aria-hidden="true" />
              </span>
              <div className="match-info">
                <div className="match-title-row">
                  <h2>
                    Match #{idx + 1} · {match.peer.wishlist[0]?.name ?? 'Swap partner'}
                  </h2>
                  <span className={`status-pill tone-${meta.tone}`}>{meta.label}</span>
                  <UserBadge userId={match.peer.userId} isDemo={match.peer.isDemo} />
                </div>
                <p className="muted match-sub">{match.icebreaker}</p>
                {match.peer.vibeTags.length > 0 && (
                  <div className="tag-list" style={{ marginTop: '0.35rem' }}>
                    {match.peer.vibeTags.slice(0, 3).map(tag => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                )}
              </div>
              <span className="open-dm-pill">
                DM <ChevronRight size={16} aria-hidden="true" />
              </span>
            </Link>

            <div className="match-footer">
              {configured && match.status === 'COMPLETED' && match.activeLockId && <RepeatMeetup lockId={match.activeLockId} />}
              <Link className="button secondary compact-btn" to={'/chat/' + match.matchId + '/meetup'}>
                <CalendarClock size={17} aria-hidden="true" /> Meetup
              </Link>
              <details className="match-options">
                <summary>Match options</summary>
                <SafetyActions peer={match.peer.userId} matchId={match.matchId}
                  onRemove={() => setMatches(current => current?.filter(entry => entry.matchId !== match.matchId))} />
              </details>
            </div>
          </article>
        );
      })}

      {!matches && !error && (
        <p className="content-card" role="status">
          Loading matches…
        </p>
      )}
      {matches?.length === 0 && (
        <div className="content-card deck-empty">
          <Gift size={28} aria-hidden="true" />
          <h2>No DMs unlocked yet</h2>
          <p className="muted">Swipe right on wishlists in Discover — a mutual like unlocks private DM chat!</p>
          <Link className="button primary" to="/deck">
            Discover wishlists
          </Link>
        </div>
      )}
      {filtered?.length === 0 && matches && matches.length > 0 && (
        <p className="content-card muted">No matches match “{query}”.</p>
      )}
      {error && (
        <div className="content-card">
          <p className="error" role="alert">
            {error}
          </p>
          <button
            className="button secondary"
            onClick={() => {
              setError('');
              setAttempt(value => value + 1);
            }}
          >
            Retry matches
          </button>
        </div>
      )}
    </section>
  );
}

export function Chat({ actor }: { actor: string }) {
  const { matchId } = useParams();
  return <ChatThread key={matchId} actor={actor} matchId={matchId!} />;
}

function LocalMeetupBox({
  matchId,
  draft,
  onProposed,
}: {
  matchId: string;
  draft: MeetupState['draft'];
  onProposed: (next: MeetupState) => void;
}) {
  const spots: Spot[] = venueConfig;
  const [spotIndex, setSpotIndex] = useState(Math.max(0, spots.findIndex(spot => spot.spotName === draft.spotName)));
  const [meetupTime, setMeetupTime] = useState(draft.meetupTime ? meetupTimeInput(new Date(draft.meetupTime)) : '');
  const [error, setError] = useState('');
  const valid = verifiedMeetupTime(meetupTime);

  return (
    <form
      className="frost-proposal form-stack"
      onSubmit={e => {
        e.preventDefault();
        if (!valid) return;
        const spot = spots[spotIndex] ?? spots[0];
        try { onProposed(proposeLocalMeetup(matchId, spot, valid)); }
        catch (cause) { setError(readError(cause)); }
      }}
    >
      <MeetupMap spot={spots[spotIndex] ?? spots[0]} />
      <h2>{draft.meetupTime ? 'Suggest a different venue or time' : 'Propose a campus meetup'}</h2>
      <label>
        Public campus spot
        <select value={spotIndex} onChange={e => setSpotIndex(Number(e.target.value))}>
          {spots.map((s, idx) => (
            <option key={s.spotName} value={idx}>
              {s.spotName}
            </option>
          ))}
        </select>
      </label>
      <label>
        Date and time (IST)
        <input type="datetime-local" required value={meetupTime} min={earliestMeetupTime()} onChange={e => setMeetupTime(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" disabled={!valid}>
        Send meetup proposal
      </button>
    </form>
  );
}

export function ChatMeetup({ actor }: { actor: string }) {
  const { matchId } = useParams();
  return <MeetupPage key={matchId} actor={actor} matchId={matchId!} />;
}

function MeetupPage({ actor, matchId }: { actor: string; matchId: string }) {
  const [match, setMatch] = useState<MatchCard>();
  const [meetup, setMeetup] = useState<MeetupState>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [localEditing, setLocalEditing] = useState(false);
  const navigate = useNavigate();
  const chatPath = '/chat/' + matchId;
  const lockId = meetup?.lockId ?? match?.activeLockId;

  function applyMeetup(next: MeetupState) {
    setMeetup(current => {
      if (!current || next.lockId || next.draft.revision > current.draft.revision) return next;
      if (current.lockId || next.draft.revision < current.draft.revision) return current;
      return {
        draft: {
          ...next.draft,
          userAConfirmed: current.draft.userAConfirmed || next.draft.userAConfirmed,
          userBConfirmed: current.draft.userBConfirmed || next.draft.userBConfirmed,
        },
      };
    });
  }


  useEffect(() => {
    if (!configured) {
      setMatch(getLocalMatches().find(item => item.matchId === matchId));
      setMeetup(getLocalMeetup(matchId));
      setLoaded(true);
      return;
    }
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (document.hidden) return;
        const [matches, state] = await Promise.all([
          api<MatchCard[]>('/matches', 'GET', undefined, request.signal),
          api<MeetupState>(`/matches/${matchId}/meetup`, 'GET', undefined, request.signal),
        ]);
        if (request.signal.aborted) return;
        setMatch(matches.find(item => item.matchId === matchId));
        applyMeetup(state);
        setLoaded(true);
        setError('');
      } catch (cause) {
        if (!request.signal.aborted) setError(readError(cause));
      } finally {
        if (!request.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { request.abort(); clearTimeout(timer); };
  }, [matchId, attempt]);

  return <section className="comic-card thread-shell meetup-page">
    <header className="thread-header">
      <Link className="button secondary compact-btn" to={chatPath}><ArrowLeft size={17} aria-hidden="true" /> Back to chat</Link>
      <h1>Meetup</h1>
    </header>
    <Link className="text-button" to="/wishlist/meetups">Past meetups and private photos</Link>
    {error && <p className="error" role="status">{error} Retrying meetup details…</p>}
    {!error && !loaded && <p role="status">Loading meetup…</p>}
    {loaded && !match && <p>This exchange is unavailable.</p>}
    {match && meetup && (lockId ? <>
      <h2>{match.status === 'COMPLETED' ? 'Meetup completed' : 'Meetup confirmed'}</h2>
      {configured && match.status === 'COMPLETED' && <RepeatMeetup lockId={lockId} onStarted={() => {
        setMeetup(undefined);
        setMatch(undefined);
        setLoaded(false);
        setAttempt(value => value + 1);
      }} />}
      <MeetupMap spot={meetup.draft} />
      <p>{meetup.draft.spotName}</p>
      {meetup.draft.meetupTime && <p>{displayMeetupTime(meetup.draft.meetupTime)}</p>}
      <Link className="button primary" to={'/lock/' + lockId} state={{ meetupPath: chatPath + '/meetup' }}>{match.status === 'COMPLETED' ? 'View completed meetup' : 'View check-in'}</Link>
    </> : configured ? (
      <SharedMeetup actor={actor} match={match} state={meetup} apply={applyMeetup} onLater={() => navigate(chatPath)} />
    ) : <>
      {meetup.draft.meetupTime && !localEditing && <div className="form-stack">
        <MeetupMap spot={meetup.draft} />
        <h2>Proposal sent</h2><p>{meetup.draft.spotName}</p>
        <p>{displayMeetupTime(meetup.draft.meetupTime)}</p>
        {!localEditing && <button className="button secondary" onClick={() => setLocalEditing(true)}>Suggest a change</button>}
      </div>}
      {(!meetup.draft.meetupTime || localEditing) && <LocalMeetupBox matchId={matchId} draft={meetup.draft}
        onProposed={next => { applyMeetup(next); setLocalEditing(false); }} />}
    </>)}
  </section>;
}

async function loadSpam(matchId: string, signal?: AbortSignal) {
  try { return await api<SpamStatus>(`/matches/${matchId}/warnings`, 'GET', undefined, signal); }
  catch { return undefined; } // Warnings are informational and must not interrupt the chat.
}

const meetupNoticeText = {
  UPDATED: ['You proposed a meetup.', 'Your partner proposed a meetup.', 'A meetup was proposed.'],
  CONFIRMED: ['You accepted. The meetup is set!', 'Your partner accepted. The meetup is set!', 'The meetup is set!'],
  REJECTED: ['You rejected the meetup.', 'Your partner rejected the meetup.', 'The meetup was rejected.'],
  CANCELLED: ['You cancelled your proposal.', 'Your partner cancelled their proposal.', 'The proposal was cancelled.'],
} as const;

function MeetupNotice({ message, actor, match, meetup, busy, path, onAction }: {
  message: MeetupMessage; actor: string; match?: MatchCard; meetup?: MeetupState; busy: boolean; path: string;
  onAction: (action: 'confirm' | 'reject', revision: number) => Promise<void>;
}) {
  const { event, actorId, meetupPayload: { spotName, meetupTime, revision } } = message;
  const draft = meetup?.draft;
  const open = event === 'UPDATED' && match?.status === 'CHATTING' && !match.activeLockId && !meetup?.lockId && draft?.revision === revision && Boolean(draft.meetupTime);
  const accepted = actor === match?.userA ? draft?.userAConfirmed : draft?.userBConfirmed;
  const expired = Boolean(meetupTime && Date.parse(meetupTime) <= Date.now());
  return <>
    <p>{meetupNoticeText[event][!actorId ? 2 : actorId === actor ? 0 : 1]}</p>
    {(event === 'UPDATED' || event === 'CONFIRMED') && <p><strong>{spotName}</strong> · {meetupTime ? displayMeetupTime(meetupTime) : 'Time not selected'}</p>}
    {open && (expired ? <p className="muted">This time has passed. Open the meetup to suggest a new one.</p>
      : accepted && <p className="muted">Waiting for your partner to accept.</p>)}
    {event === 'UPDATED' && draft && draft.revision > revision && <p className="muted">This proposal is no longer current.</p>}
    <div className="actions">
      {open && !accepted && !expired && <button type="button" className="button primary compact-btn" disabled={busy} onClick={() => void onAction('confirm', revision)}>Accept</button>}
      {open && <button type="button" className="button secondary compact-btn" disabled={busy} onClick={() => void onAction('reject', revision)}>{accepted ? 'Cancel proposal' : 'Reject'}</button>}
      <Link className="button secondary compact-btn" to={path}>View details</Link>
    </div>
  </>;
}

function ChatThread({ actor, matchId }: { actor: string; matchId: string }) {
  const [match, setMatch] = useState<MatchCard>();
  const [meetup, setMeetup] = useState<MeetupState>();
  const [actionBusy, setActionBusy] = useState(false);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [messageStatus, setMessageStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [showWishlist, setShowWishlist] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const navigate = useNavigate();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingText, setPendingText] = useState('');
  const [error, setError] = useState('');
  const [spam, setSpam] = useState<SpamStatus>({ warningCount: 0, banned: false });
  const chatLog = useRef<HTMLDivElement>(null);
  const followMessages = useRef(true);
  const composer = useRef<HTMLInputElement>(null);


  useEffect(() => {
    if (!configured) {
      const localMatch = getLocalMatches().find(m => m.matchId === matchId);
      if (!localMatch) { navigate('/matches', { replace: true }); return; }
      setMatch(localMatch);
      function refreshLocalMessages() {
        setMessages(getLocalMessages(matchId));
      }
      refreshLocalMessages();
      setMessageStatus('ready');
      window.addEventListener(localReplyEvent, refreshLocalMessages);
      return () => window.removeEventListener(localReplyEvent, refreshLocalMessages);
    }

    const request = new AbortController();
    let messageTimer: ReturnType<typeof setTimeout>;
    let detailsTimer: ReturnType<typeof setTimeout>;
    let cursor: string | undefined;
    let conversationCreatedAt: string | undefined;
    let conversationVersion = 0;

    async function pollMessages() {
      try {
        if (!document.hidden) {
          const path = `/matches/${matchId}/messages${cursor ? '?after=' + encodeURIComponent(cursor) : ''}`;
          const version = conversationVersion;
          const page = await api<ThreadMessage[]>(path, 'GET', undefined, request.signal);
          if (request.signal.aborted || version !== conversationVersion) return;
          setMessageStatus('ready');
          if (!page.length) return;
          cursor = page.at(-1)?.id;
          setMessages(current => [...new Map([...current, ...page].map(item => [item.id, item])).values()]);
        }
      } catch (cause) {
        if (request.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 403) {
          const status = await loadSpam(matchId, request.signal);
          if (request.signal.aborted) return;
          request.abort();
          clearTimeout(detailsTimer);
          if (status?.banned) setSpam(status);
          else navigate('/matches', { replace: true });
          return;
        }
        setMessageStatus('error');
      } finally {
        if (!request.signal.aborted) messageTimer = setTimeout(pollMessages, 2000);
      }
    }

    async function pollDetails() {
      try {
        if (!document.hidden) {
          const [matches, state] = await Promise.all([api<MatchCard[]>('/matches', 'GET', undefined, request.signal), api<MeetupState>(`/matches/${matchId}/meetup`, 'GET', undefined, request.signal)]);
          if (request.signal.aborted) return;
          const current = matches.find(item => item.matchId === matchId);
          if (current && conversationCreatedAt && current.createdAt !== conversationCreatedAt) {
            conversationVersion++;
            cursor = undefined;
            setMessages([]);
            setDraft('');
            setPendingText('');
          }
          if (current) conversationCreatedAt = current.createdAt;
          setMeetup(state);
          setMatch(current);
        }
      } catch {
        // Message polling continues independently when partner details are unavailable.
      } finally {
        if (!request.signal.aborted) detailsTimer = setTimeout(pollDetails, 5000);
      }
    }

    void pollMessages();
    void pollDetails();
    void loadSpam(matchId, request.signal).then(status => { if (status && !request.signal.aborted) setSpam(status); });
    return () => {
      request.abort();
      clearTimeout(messageTimer);
      clearTimeout(detailsTimer);
    };
  }, [matchId, navigate]);

  useEffect(() => {
    const log = chatLog.current;
    if (log && followMessages.current) log.scrollTop = log.scrollHeight;
  }, [busy, messages.length, partnerTyping, spam]);

  async function meetupAction(action: 'confirm' | 'reject', revision: number) {
    if (actionBusy) return;
    setActionBusy(true); setError('');
    try { setMeetup(await api<MeetupState>(`/matches/${matchId}/meetup/${action}`, 'POST', { revision })); }
    catch (cause) {
      setError(readError(cause));
      try { setMeetup(await api<MeetupState>(`/matches/${matchId}/meetup`)); } catch { /* Poll retries. */ }
    } finally { setActionBusy(false); }
  }

  async function sendText(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    followMessages.current = true;
    setPendingText(clean);
    setBusy(true);
    setError('');
    try {
      if (!configured) {
        const message = sendLocalMessage(matchId, clean);
        setMessages(current => [...current, message]);
        setDraft('');
        setPartnerTyping(true);
        setTimeout(() => {
          if (appendLocalPartnerReply(matchId, clean)) window.dispatchEvent(new Event(localReplyEvent));
          setPartnerTyping(false);
        }, 850);
      } else {
        const message = await api<ChatMessage>(`/matches/${matchId}/messages`, 'POST', { type: 'TEXT', body: clean });
        setMessages(current => (current.some(item => item.id === message.id) ? current : [...current, message]));
        setDraft('');
        const status = await loadSpam(matchId);
        if (status) setSpam(status);
      }
    } catch (cause) {
      setDraft(text);
      setError(readError(cause));
    } finally {
      setBusy(false);
      composer.current?.focus();
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    void sendText(draft);
  }

  const meetupPath = '/chat/' + matchId + '/meetup';
  const sortedMessages = messages.filter(message => !match?.createdAt || message.createdAt >= match.createdAt)
    .sort((a, b) => a.id.localeCompare(b.id));

  return (
    <section className="comic-card thread-shell">
      <header className="thread-header">
        <Link className="icon-button" to="/matches" aria-label="Back to matches" title="Back to matches">
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
        <span className="exchange-avatar">
          <Gift size={20} aria-hidden="true" />
        </span>
        <div className="thread-title">
          <h1>{match?.peer.wishlist[0]?.name ?? 'Swap partner'}</h1>
          {match && <UserBadge userId={match.peer.userId} isDemo={match.peer.isDemo} />}
          <p className="privacy-label">
            <LockKeyhole size={12} aria-hidden="true" /> Photo-free campus DM
            {match?.peer.verifiedSwapper && (
              <span className="verified-inline">
                <BadgeCheck size={13} /> Verified
              </span>
            )}
          </p>
        </div>
        <Link className="button secondary compact-btn thread-meetup-link" to={meetupPath}>
          <CalendarClock size={17} aria-hidden="true" /> Meetup
        </Link>
      </header>
      {match && <div className="thread-tools">
        {configured && match.status === 'COMPLETED' && match.activeLockId && <RepeatMeetup lockId={match.activeLockId} />}
          <button
            type="button"
            className="button secondary compact-btn"
            onClick={() => setShowWishlist(v => !v)}
            aria-expanded={showWishlist}
          >
            Wishlist {showWishlist ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        <details className="match-options">
          <summary>Chat options</summary>
          <SafetyActions peer={match.peer.userId} matchId={match.matchId} onRemove={() => navigate('/matches')} />
        </details>
      </div>}

      {showWishlist && match && (
        <div className="wishlist-drawer">
          <strong>Partner’s wishlist</strong>
          <ul>
            {match.peer.wishlist.map((item, idx) => (
              <li key={idx}>
                {item.name} <span className="cat-chip">{item.category.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {match?.icebreaker && messageStatus === 'ready' && !messages.length && (
        <div className="icebreaker-bar">
          <Sparkles size={15} aria-hidden="true" />
          <span>{match.icebreaker}</span>
        </div>
      )}

      <div className="chat-log" ref={chatLog} role="log" aria-label="Messages" onScroll={event => {
        const log = event.currentTarget;
        followMessages.current = log.scrollHeight - log.clientHeight - log.scrollTop < 80;
      }}>
        {messageStatus === 'loading' && (
          <p className="muted" role="status">
            Loading messages…
          </p>
        )}
        {messageStatus === 'error' && (
          <p className="error" role="status">
            Messages couldn’t refresh. Retrying…
          </p>
        )}
        {messageStatus === 'ready' && !sortedMessages.length && !busy && (
          <p className="muted" style={{ textAlign: 'center', margin: '1rem 0' }}>
            Say hello and talk about your gift exchange!
          </p>
        )}
        {sortedMessages.map(message => {
          const own = message.senderId === actor;
          const system = 'meetupPayload' in message || 'proposalPayload' in message;
          return (
            <div className={system ? 'bubble system-bubble' : own ? 'bubble own' : 'bubble'} key={message.id}>
              <div className="bubble-head">
                <strong>{system ? 'System' : own ? 'You' : 'Swap partner'}</strong>
                <span className="bubble-time">{formatMessageTime(message.createdAt)}</span>
              </div>
              {'meetupPayload' in message ? <MeetupNotice message={message} actor={actor} match={match} meetup={meetup}
                busy={actionBusy} path={meetupPath} onAction={meetupAction} /> : 'proposalPayload' in message ? (
                <p><Link to={meetupPath}>Meetup proposal</Link> · {message.proposalPayload.spotName}</p>
              ) : (
                <p>{message.body}</p>
              )}
            </div>
          );
        })}
        {partnerTyping && (
          <div className="bubble typing-bubble">
            <strong>Swap partner</strong>
            <p className="muted">Typing…</p>
          </div>
        )}
        {busy && (
          <div className="bubble own">
            <strong>You</strong>
            <p>{pendingText}</p>
            <small>Sending…</small>
          </div>
        )}
      </div>

      {match && messageStatus === 'ready' && !sortedMessages.some(message => message.senderId === actor && !('meetupPayload' in message) && !('proposalPayload' in message)) &&
        <ChatStarters matchId={matchId} peer={match.peer} disabled={busy} onSelect={text => {
          setDraft(text);
          composer.current?.focus();
        }} />}


      <form className="composer" onSubmit={send}>
        <input
          ref={composer}
          aria-label="Message"
          placeholder="Write a message…"
          maxLength={1000}
          readOnly={busy || spam.banned}
          value={draft}
          onChange={event => setDraft(event.target.value)}
        />
        <button className="button primary" disabled={!draft.trim() || busy || spam.banned} aria-label={error ? 'Retry send' : 'Send message'}>
          <Send size={18} aria-hidden="true" />
        </button>
      </form>

      {spam.banned ? (
        <div className="spam-notice" role="alert">
          <strong>This chat has been closed</strong>
          <p>You sent too many messages without a reply.</p>
          <Link className="button secondary compact-btn" to="/matches">Back to matches</Link>
        </div>
      ) : spam.warningCount > 0 && (
        <div className="spam-notice" role="status">
          <strong>Spam warning {Math.min(spam.warningCount, spamLimits.warnings)} of {spamLimits.warnings}</strong>
          <p>You’ve sent several messages in a row. Please wait for your partner to reply. The chat can close at {spamLimits.warnings} warnings.</p>
        </div>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
